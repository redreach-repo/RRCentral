// lead-intake: Turnstile (mocked Cloudflare answers), per-sender limit and the
// global breaker, end to end through the real handler with fetch stubbed.
// Nothing leaves the machine: Cloudflare siteverify and the Supabase REST
// calls are answered by the stub below.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
import { assert, assertEquals } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
const SECRET = "lead-secret-for-abuse-tests"
const URL_BASE = "https://example.supabase.co/functions/v1/lead-intake"
const TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const opts = { sanitizeOps: false, sanitizeResources: false }

type Handler = (req: Request) => Response | Promise<Response>
type Call = { url: string; body: string }

const bundle = await import(new URL("functions/lead-intake/leadIntake.bundle.js", ROOT).href)

let handler: Handler | null = null
async function load(): Promise<Handler> {
  if (handler) return handler
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9")
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
  Deno.env.set("LEAD_INTAKE_SECRET", SECRET)
  const real = Deno.serve
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    handler = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    // A query string gives this file its own module instance (public_functions_test loads the same file).
    await import(new URL("functions/lead-intake/index.ts?abuse-test", ROOT).href)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  assert(handler, "lead-intake did not call Deno.serve")
  return handler
}

/**
 * Stub fetch. `turnstile` is Cloudflare's answer (or "throw"); `bucket` says
 * whether rr_rate_limit_hit allows a key (or "error").
 */
function stubFetch(o: { turnstile?: unknown; bucket?: (key: string) => boolean | "error" }) {
  const calls: Call[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const body = init?.body instanceof URLSearchParams ? init.body.toString() : typeof init?.body === "string" ? init.body : ""
    calls.push({ url, body })
    if (url === TURNSTILE) {
      if (o.turnstile === "throw") throw new Error("offline")
      return new Response(JSON.stringify(o.turnstile ?? { success: false }), { status: 200 })
    }
    if (url.includes("/rest/v1/rpc/rr_rate_limit_hit")) {
      const key = JSON.parse(body).p_key as string
      const verdict = o.bucket ? o.bucket(key) : true
      if (verdict === "error") return new Response(JSON.stringify({ message: "function missing" }), { status: 404 })
      return new Response(JSON.stringify(verdict), { status: 200, headers: { "Content-Type": "application/json" } })
    }
    // Anything else (the lead itself) is refused, so a test never gets past the limiter by accident.
    return new Response(JSON.stringify({ message: "not stubbed" }), { status: 500 })
  }) as typeof fetch
  return { calls, restore: () => (globalThis.fetch = real) }
}

function captchaEnv(provider?: string) {
  for (const k of ["LEAD_CAPTCHA_PROVIDER", "LEAD_CAPTCHA_SITE_KEY", "LEAD_CAPTCHA_SECRET"]) Deno.env.delete(k)
  if (provider) Deno.env.set("LEAD_CAPTCHA_PROVIDER", provider)
  if (provider === "turnstile") {
    Deno.env.set("LEAD_CAPTCHA_SITE_KEY", "0x4AAAAAAAtestsitekey")
    Deno.env.set("LEAD_CAPTCHA_SECRET", "0x4AAAAAAAtestsecret")
  }
}

const lead = { name: "Visitor", email: "visitor@example.com", message: "Hello", channel: "website_form" }
async function aged(): Promise<string> {
  return await bundle.makeFormToken(SECRET, new Date(Date.now() - 10_000))
}
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.9", ...headers }, body: JSON.stringify(body) })

async function status(req: Request): Promise<number> {
  const res = await (await load())(req)
  await res.body?.cancel()
  return res.status
}

Deno.test({ name: "lead-intake: without a CAPTCHA choice browser posts are refused (no silent bypass)", ...opts, fn: async () => {
  captchaEnv()
  const f = stubFetch({})
  try {
    assertEquals(await status(post({ ...lead, form_token: await aged() })), 503)
    // Only the function health log (app_errors) is written, so the misconfiguration shows on System check.
    assertEquals(f.calls.map((c) => c.url).filter((u) => !u.endsWith("/rest/v1/app_errors")), [], "nothing stored, no buckets touched")
    // Servers with the shared secret (the landing page) are not affected: they reach lead validation.
    assertEquals(await status(post({ message: "no name" }, { "x-lead-secret": SECRET })), 400)
  } finally {
    f.restore()
  }
} })

Deno.test({ name: "lead-intake: the form token answer carries only the Turnstile site key", ...opts, fn: async () => {
  captchaEnv("turnstile")
  let res = await (await load())(new Request(URL_BASE + "?form_token=1"))
  let body = await res.json()
  assert(typeof body.form_token === "string" && body.form_token.length > 20)
  assertEquals(body.captcha, { provider: "turnstile", site_key: "0x4AAAAAAAtestsitekey" })
  assert(!JSON.stringify(body).includes("testsecret"), "the secret never reaches the browser")
  captchaEnv("none")
  res = await (await load())(new Request(URL_BASE + "?form_token=1"))
  body = await res.json()
  assertEquals(body.captcha, null)
} })

Deno.test({ name: "lead-intake: Turnstile missing, rejected or unreachable is refused before any bucket", ...opts, fn: async () => {
  captchaEnv("turnstile")
  for (const [turnstile, token, label] of [
    [{ success: true }, "", "missing token"],
    [{ success: false, "error-codes": ["invalid-input-response"] }, "bad-token", "rejected token"],
    ["throw", "some-token", "Cloudflare unreachable"],
    [{ success: "yes" }, "some-token", "odd answer"],
  ] as const) {
    const f = stubFetch({ turnstile })
    try {
      assertEquals(await status(post({ ...lead, form_token: await aged(), captcha_token: token })), 403, label)
      assert(!f.calls.some((c) => c.url.includes("/rest/v1/")), `${label}: no database call`)
      if (token) {
        const v = f.calls.find((c) => c.url === TURNSTILE)
        assert(v, `${label}: siteverify was asked`)
        const p = new URLSearchParams(v.body)
        assertEquals(p.get("secret"), "0x4AAAAAAAtestsecret")
        assertEquals(p.get("response"), token)
        assertEquals(p.get("remoteip"), "203.0.113.9")
      }
    } finally {
      f.restore()
    }
  }
} })

Deno.test({ name: "lead-intake: a passed check meets the per-sender limit, keyed by the real sender", ...opts, fn: async () => {
  captchaEnv("turnstile")
  const keys: string[] = []
  const f = stubFetch({ turnstile: { success: true }, bucket: (k) => (keys.push(k), !k.includes(":sender:")) })
  try {
    // A spoofed first X-Forwarded-For entry does not change who the sender is.
    const one = post({ ...lead, form_token: await aged(), captcha_token: "ok" }, { "cf-connecting-ip": "", "x-forwarded-for": "1.2.3.4, 198.51.100.7" })
    const two = post({ ...lead, form_token: await aged(), captcha_token: "ok" }, { "cf-connecting-ip": "", "x-forwarded-for": "5.6.7.8, 198.51.100.7" })
    assertEquals(await status(one), 429)
    assertEquals(await status(two), 429)
    const expected = `lead-intake:lead:sender:${await bundle.senderHash("198.51.100.7", SECRET)}`
    assertEquals(keys, [expected, expected], "same sender both times; global bucket untouched once the sender is over")
  } finally {
    f.restore()
  }
} })

Deno.test({ name: "lead-intake: the global breaker refuses once the sender is inside its own limit", ...opts, fn: async () => {
  captchaEnv("turnstile")
  const keys: string[] = []
  const f = stubFetch({ turnstile: { success: true }, bucket: (k) => (keys.push(k), k !== "lead-intake:lead:all") })
  try {
    assertEquals(await status(post({ ...lead, form_token: await aged(), captcha_token: "ok" })), 429)
    assertEquals(keys.length, 2)
    assert(keys[0].startsWith("lead-intake:lead:sender:"))
    assertEquals(keys[1], "lead-intake:lead:all")
  } finally {
    f.restore()
  }
} })

Deno.test({ name: "lead-intake: a broken rate limit check fails closed", ...opts, fn: async () => {
  captchaEnv("none")
  const f = stubFetch({ bucket: () => "error" })
  try {
    assertEquals(await status(post({ ...lead, form_token: await aged() })), 429)
    assert(!f.calls.some((c) => c.url.includes("/rest/v1/website_inquiries")), "nothing stored")
  } finally {
    f.restore()
  }
} })

Deno.test({ name: "lead-intake: within limits the lead goes on to be stored (no client created_at)", ...opts, fn: async () => {
  captchaEnv("turnstile")
  const f = stubFetch({ turnstile: { success: true } })
  try {
    // The stub refuses the CRM writes, so the handler errors after the limiter; what matters is it got there.
    const res = await (await load())(post({ ...lead, form_token: await aged(), captcha_token: "ok", created_at: "2020-01-01T00:00:00Z" }))
    await res.body?.cancel()
    assert(f.calls.some((c) => c.url.includes("/rest/v1/rpc/rr_rate_limit_hit")))
    assert(f.calls.some((c) => c.url.includes("/rest/v1/") && !c.url.includes("rr_rate_limit_hit")), "went on past the limiter")
    for (const c of f.calls.filter((c) => c.url.includes("/rest/v1/website_inquiries"))) {
      assert(!c.body.includes("2020-01-01"), "a submitted created_at is never sent to the database")
    }
  } finally {
    f.restore()
  }
} })
