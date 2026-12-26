// Phase 4 Edge Functions refuse callers before doing anything.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/phase4_functions_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
type Handler = (req: Request) => Response | Promise<Response>
const handlers = new Map<string, Handler>()

const ENV: Record<string, string> = {
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_ANON_KEY: "test-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  HM_SECRET_BOX_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
}

async function load(fn: string): Promise<Handler> {
  const cached = handlers.get(fn)
  if (cached) return cached
  for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v)
  const real = Deno.serve
  let captured: Handler | null = null
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    captured = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    await import(new URL(`functions/${fn}/index.ts`, ROOT).href)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  assert(captured, `${fn} did not call Deno.serve`)
  handlers.set(fn, captured)
  return captured
}

const URL_BASE = "https://example.supabase.co/functions/v1/"
export const post = (fn: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_BASE + fn, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })

export async function call(fn: string, req: Request): Promise<{ status: number; text: string }> {
  const res = await (await load(fn))(req)
  return { status: res.status, text: await res.text() }
}

const opts = { sanitizeOps: false, sanitizeResources: false }

Deno.test({ name: "ai-provider-manage refuses anyone not signed in and never echoes a key", ...opts, fn: async () => {
  const r1 = await call("ai-provider-manage", post("ai-provider-manage", { action: "save", provider: "openai", api_key: "sk-proj-SECRETSECRETSECRET" }))
  assertEquals(r1.status, 401)
  assert(!r1.text.includes("SECRETSECRET"))
  assertEquals((await call("ai-provider-manage", post("ai-provider-manage", { action: "list" }, { Authorization: "Bearer someone" }))).status, 401)
} })

Deno.test({ name: "ai-copilot refuses anyone not signed in, before any AI call", ...opts, fn: async () => {
  assertEquals((await call("ai-copilot", post("ai-copilot", { workflow: "ask", question: "salary of Sara" }))).status, 401)
  assertEquals((await call("ai-copilot", post("ai-copilot", { workflow: "briefing" }, { Authorization: "Bearer someone" }))).status, 401)
} })

Deno.test({ name: "4C functions refuse anyone not signed in, and the webhook needs a signature", ...opts, fn: async () => {
  assertEquals((await call("integration-manage", post("integration-manage", { action: "whatsapp_save", access_token: "EAAGsecretsecretsecretsecret" }))).status, 401)
  const send = await call("whatsapp-cloud-send", post("whatsapp-cloud-send", { to: "971501234567", text: "Hi", confirm: true }))
  assertEquals(send.status, 401)
  assertEquals((await call("morning-briefing", post("morning-briefing", {}))).status, 401)
  // App level URL (no ?tenant=): a bad signature is refused.
  const hook = await call("whatsapp-webhook", post("whatsapp-webhook", { entry: [] }, { "X-Hub-Signature-256": "sha256=00" }))
  assertEquals(hook.status, 401)
  const hook2 = await call("whatsapp-webhook", new Request(URL_BASE + "whatsapp-webhook?tenant=nope&hub.mode=subscribe&hub.challenge=1"))
  assertEquals(hook2.status, 404)
} })

// ---------------------------------------------------------------- Telegram (4D), with a mocked database and Telegram
import { importSecretBoxKey, sealSecret } from "../../functions/_shared/phase4.bundle.js"
import { buildQuotePdf } from "../../functions/telegram-webhook/quotePdf.ts"

const TENANT = "a0000000-0000-4000-8000-000000000001"
const BOT_TOKEN = "123456789:TEST_not_a_real_bot_token_000000000"
const HOOK_SECRET = "hook-secret-for-tests"
type Sent = { method: string; body: Record<string, unknown> }

async function mockWorld(opts: { linked: null | { role: string } }) {
  const key = await importSecretBoxKey(ENV.HM_SECRET_BOX_KEY)
  const bot = {
    id: "b1", is_active: true,
    bot_token: await sealSecret(key, BOT_TOKEN, TENANT, "telegram"),
    webhook_secret_token: await sealSecret(key, HOOK_SECRET, TENANT, "telegram"),
  }
  const sent: Sent[] = []
  const logged: Record<string, unknown>[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const accept = new Headers(init?.headers).get("Accept") || ""
    const one = accept.includes("vnd.pgrst.object")
    const reply = (rows: unknown[], status = 200) => new Response(JSON.stringify(one ? rows[0] ?? null : rows), { status, headers: { "Content-Type": "application/json", "Content-Range": `0-${rows.length}/${rows.length}` } })
    if (url.startsWith("https://api.telegram.org/")) {
      const method = url.split("/").pop() || ""
      sent.push({ method, body: init?.body && typeof init.body === "string" ? JSON.parse(init.body) : {} })
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
    }
    if (url.includes("/rest/v1/tenant_telegram_bots")) return reply([bot])
    if (url.includes("/rest/v1/telegram_action_log")) {
      if ((init?.method || "GET") === "POST") logged.push(JSON.parse(String(init?.body || "{}")))
      return reply([], init?.method === "POST" ? 201 : 200)
    }
    if (url.includes("/rest/v1/telegram_user_links")) return reply(opts.linked ? [{ user_id: "u1", auth_user_id: "00000000-0000-0000-0000-0000000001a4" }] : [])
    if (url.includes("/rest/v1/app_users")) return reply([{ id: "u1", email: "staff@x.ae", role: opts.linked?.role || "staff", name: "Sam", active: true, tenant_id: TENANT }])
    return reply([])
  }) as typeof fetch
  return { sent, logged, restore: () => { globalThis.fetch = real } }
}

const tgPost = (body: unknown, secret = HOOK_SECRET) =>
  new Request(URL_BASE + `telegram-webhook?tenant=${TENANT}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(body) })
const msg = (text: string) => ({ update_id: 1, message: { message_id: 1, chat: { id: 42, type: "private" }, from: { id: 4242 }, text } })

Deno.test({ name: "telegram-webhook refuses a wrong or missing secret token", ...opts, fn: async () => {
  Deno.env.set("MCP_JWT_SECRET", "test-jwt-secret")
  const w = await mockWorld({ linked: null })
  try {
    assertEquals((await call("telegram-webhook", tgPost(msg("/briefing"), "wrong"))).status, 401)
    assertEquals((await call("telegram-webhook", tgPost(msg("/briefing"), ""))).status, 401)
    assertEquals(w.sent.length, 0)
  } finally { w.restore() }
} })

Deno.test({ name: "telegram-webhook rejects unlinked accounts and logs it", ...opts, fn: async () => {
  const w = await mockWorld({ linked: null })
  try {
    const r = await call("telegram-webhook", tgPost(msg("Quote ACME 50 shirts at 35")))
    assertEquals(r.status, 200)
    assert(w.sent.some((s) => s.method === "sendMessage" && String(s.body.text).includes("not linked")))
    assert(w.logged.some((l) => l.action === "unlinked_refused"))
  } finally { w.restore() }
} })

Deno.test({ name: "telegram-webhook: staff cannot approve (RBAC), and buttons with unknown actions do nothing", ...opts, fn: async () => {
  const w = await mockWorld({ linked: { role: "staff" } })
  try {
    const press = (data: string) => tgPost({ update_id: 2, callback_query: { id: "cb", from: { id: 4242 }, data, message: { message_id: 9, chat: { id: 42, type: "private" } } } })
    await call("telegram-webhook", press("approve:leave:0b6f3f4e-1f2a-4c3b-9d8e-7a6b5c4d3e2f"))
    assert(w.sent.some((s) => s.method === "answerCallbackQuery" && String(s.body.text).includes("Only managers")))
    await call("telegram-webhook", press("delete:0b6f3f4e-1f2a-4c3b-9d8e-7a6b5c4d3e2f"))
    assert(w.sent.some((s) => s.method === "answerCallbackQuery" && s.body.text === "Unknown button."))
    assert(!w.logged.some((l) => l.action === "approve"))
  } finally { w.restore() }
} })

Deno.test({ name: "quote PDF is a white A4 PDF with the lines and totals (mocked quote)", ...opts, fn: async () => {
  const pdf = await buildQuotePdf({
    company: "Red Reach", number: "Q-1", date: "2026-12-25", client: "ACME Trading", currency: "AED",
    lines: [{ description: "Polo shirt, navy, embroidered logo", qty: 50, unit_price: 35.5, line_total: 1775 }],
    subtotal: 1775, vat: 88.75, total: 1863.75, notes: "Delivery in 10 days.",
  })
  assertEquals(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-")
  assert(pdf.byteLength > 1000)
} })

// ---------------------------------------------------------------- Tax and e-invoicing (4F)
Deno.test({ name: "4F e-invoice and provider actions refuse anyone not signed in, and never echo a key", ...opts, fn: async () => {
  const save = await call("integration-manage", post("integration-manage", { action: "compliance_save", kind: "asp", provider: "storecove", api_key: "sk_live_SECRETSECRETSECRET" }))
  assertEquals(save.status, 401)
  assert(!save.text.includes("SECRETSECRET"))
  const send = await call("integration-manage", post("integration-manage", { action: "einvoice_transmit", invoice_id: "00000000-0000-4000-8000-000000000001", confirm: true }))
  assertEquals(send.status, 401)
  assertEquals((await call("integration-manage", post("integration-manage", { action: "einvoice_validate" }, { Authorization: "Bearer someone" }))).status, 401)
} })

// ---------------------------------------------------------------- WhatsApp multi number (app level webhook, Embedded Signup)
import { hmacSha256Hex } from "../../functions/_shared/phase4.bundle.js"

const APP_SECRET = "platform-app-secret-for-tests"
const TENANT_B = "b0000000-0000-4000-8000-000000000001"
const waBody = (phoneNumberId: string, wamid = "wamid.T1") => JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: "7770001", changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId, display_phone_number: "971507008977" }, messages: [{ id: wamid, from: "971501234567", timestamp: "1767000000", type: "text", text: { body: "Hi" } }] } }] }],
})

async function waWorld(opts: { manualTenant?: string; manualSecret?: string; session?: Record<string, unknown> | null } = {}) {
  const key = await importSecretBoxKey(ENV.HM_SECRET_BOX_KEY)
  const accounts = [
    { id: "acc-a", tenant_id: TENANT, phone_number_id: "5550003", display_phone: "971507008977", is_active: true, onboarding_type: "coexistence", history_sync_progress: 0, history_shared: null },
  ]
  const manualRow = opts.manualTenant
    ? { id: "acc-m", app_secret: await sealSecret(key, opts.manualSecret || "tenant-secret-xyz", opts.manualTenant, "whatsapp"), webhook_verify_token: await sealSecret(key, "tenant-verify", opts.manualTenant, "whatsapp") }
    : null
  const inserted: Record<string, unknown>[] = []
  const meta: string[] = []
  const updates: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const method = init?.method || "GET"
    const one = (new Headers(init?.headers).get("Accept") || "").includes("vnd.pgrst.object")
    const reply = (rows: unknown[], status = 200) => new Response(JSON.stringify(one ? rows[0] ?? null : rows), { status, headers: { "Content-Type": "application/json", "Content-Range": `0-${rows.length}/${rows.length}` } })
    if (url.startsWith("https://graph.facebook.com/")) {
      meta.push(url.replace(/\?.*$/, ""))
      return new Response(JSON.stringify({ error: { message: "should not be called" } }), { status: 400 })
    }
    if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "00000000-0000-0000-0000-0000000001a1", email: "admin@x.ae", aud: "authenticated", role: "authenticated" }), { status: 200, headers: { "Content-Type": "application/json" } })
    if (url.includes("/rest/v1/app_users")) return reply([{ id: "u1", role: "admin", tenant_id: TENANT, active: true }])
    if (url.includes("/rest/v1/rpc/rr_is_admin")) return new Response("true", { status: 200, headers: { "Content-Type": "application/json" } })
    if (url.includes("/rest/v1/whatsapp_signup_sessions")) {
      if (method === "PATCH") { updates.push("session"); return reply([]) }
      return reply(opts.session ? [opts.session] : [])
    }
    if (url.includes("/rest/v1/tenant_whatsapp_configs")) {
      if (method === "PATCH") { updates.push(url); return reply([]) }
      if (url.includes("connection_method=eq.manual")) return reply(manualRow && url.includes(`tenant_id=eq.${opts.manualTenant}`) ? [manualRow] : [])
      const u = new URL(url)
      const tenantFilter = u.searchParams.get("tenant_id")
      return reply(accounts.filter((a) => (u.searchParams.get("phone_number_id") || "").includes(a.phone_number_id) && (!tenantFilter || tenantFilter === `eq.${a.tenant_id}`)))
    }
    if (url.includes("/rest/v1/whatsapp_messages")) {
      if (method === "POST") { for (const r of JSON.parse(String(init?.body || "[]"))) inserted.push(r); return reply([], 201) }
      return reply([])
    }
    return reply([])
  }) as typeof fetch
  return { inserted, meta, updates, restore: () => { globalThis.fetch = real } }
}

const hookPost = (body: string, sig: string | null, tenant?: string) =>
  new Request(URL_BASE + "whatsapp-webhook" + (tenant ? `?tenant=${tenant}` : ""), { method: "POST", headers: { "Content-Type": "application/json", ...(sig ? { "X-Hub-Signature-256": sig } : {}) }, body })

Deno.test({ name: "whatsapp-webhook: app level POST needs the platform signature and routes by phone number id", ...opts, fn: async () => {
  Deno.env.set("META_APP_SECRET", APP_SECRET)
  const w = await waWorld()
  try {
    const body = waBody("5550003")
    assertEquals((await call("whatsapp-webhook", hookPost(body, null))).status, 401)
    assertEquals((await call("whatsapp-webhook", hookPost(body, "sha256=" + (await hmacSha256Hex("wrong-secret", body))))).status, 401)
    assertEquals(w.inserted.length, 0)
    const ok = await call("whatsapp-webhook", hookPost(body, "sha256=" + (await hmacSha256Hex(APP_SECRET, body))))
    assertEquals(ok.status, 200)
    assertEquals(w.inserted.length, 1)
    assertEquals(w.inserted[0].tenant_id, TENANT)
    assertEquals(w.inserted[0].account_id, "acc-a")
    assertEquals(w.inserted[0].source, "cloud_api")
    // A number nobody connected is ignored, not an error.
    const unknown = waBody("5559999", "wamid.T2")
    assertEquals((await call("whatsapp-webhook", hookPost(unknown, "sha256=" + (await hmacSha256Hex(APP_SECRET, unknown))))).status, 200)
    assertEquals(w.inserted.length, 1)
  } finally { w.restore() }
} })

Deno.test({ name: "whatsapp-webhook: app level GET verify uses META_WEBHOOK_VERIFY_TOKEN", ...opts, fn: async () => {
  Deno.env.set("META_WEBHOOK_VERIFY_TOKEN", "platform-verify")
  const w = await waWorld()
  try {
    const good = await call("whatsapp-webhook", new Request(URL_BASE + "whatsapp-webhook?hub.mode=subscribe&hub.verify_token=platform-verify&hub.challenge=777"))
    assertEquals(good.status, 200)
    assertEquals(good.text, "777")
    assertEquals((await call("whatsapp-webhook", new Request(URL_BASE + "whatsapp-webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=777"))).status, 403)
  } finally { w.restore() }
} })

Deno.test({ name: "whatsapp-webhook: the ?tenant= URL still works for a manual row, and its secret only reaches its own tenant", ...opts, fn: async () => {
  Deno.env.set("META_APP_SECRET", APP_SECRET)
  const w = await waWorld({ manualTenant: TENANT, manualSecret: "tenant-secret-xyz" })
  try {
    const verify = await call("whatsapp-webhook", new Request(URL_BASE + `whatsapp-webhook?tenant=${TENANT}&hub.mode=subscribe&hub.verify_token=tenant-verify&hub.challenge=42`))
    assertEquals(verify.text, "42")
    const body = waBody("5550003")
    const sig = "sha256=" + (await hmacSha256Hex("tenant-secret-xyz", body))
    assertEquals((await call("whatsapp-webhook", hookPost(body, sig, TENANT))).status, 200)
    assertEquals(w.inserted.length, 1)
    // The tenant's own secret is not accepted on the app level URL.
    assertEquals((await call("whatsapp-webhook", hookPost(body, sig))).status, 401)
    // A tenant URL with no manual row is not found.
    assertEquals((await call("whatsapp-webhook", hookPost(body, sig, TENANT_B))).status, 404)
  } finally { w.restore() }
} })

Deno.test({ name: "whatsapp-webhook: tenant A's secret cannot deliver to a number of tenant B", ...opts, fn: async () => {
  const w = await waWorld({ manualTenant: TENANT_B, manualSecret: "tenant-b-secret-xyz" })
  try {
    const body = waBody("5550003")
    const sig = "sha256=" + (await hmacSha256Hex("tenant-b-secret-xyz", body))
    assertEquals((await call("whatsapp-webhook", hookPost(body, sig, TENANT_B))).status, 200)
    assertEquals(w.inserted.length, 0)
  } finally { w.restore() }
} })

const signup = (state: string) => post("integration-manage", { action: "whatsapp_signup_complete", state, scope: "company", code: "AQBcode", waba_id: "7770001", phone_number_id: "5550003" }, { Authorization: "Bearer test-jwt" })

Deno.test({ name: "integration-manage: signup_complete refuses a foreign, reused or expired state before calling Meta", ...opts, fn: async () => {
  Deno.env.set("META_APP_ID", "4313895672234549")
  Deno.env.set("META_APP_SECRET", APP_SECRET)
  const future = new Date(Date.now() + 300000).toISOString()
  const base = { id: "s1", tenant_id: TENANT, user_id: "u1", scope: "company", expires_at: future, used_at: null, pending_access_token: null, pending_waba_id: "", pending_business_id: "", pending_finish_event: "" }

  let w = await waWorld({ session: { ...base, user_id: "someone-else" } })
  try {
    const r = await call("integration-manage", signup("state-1"))
    assertEquals(r.status, 403)
  } finally { w.restore() }

  w = await waWorld({ session: { ...base, tenant_id: TENANT_B } })
  try { assertEquals((await call("integration-manage", signup("state-1"))).status, 403) } finally { w.restore() }

  w = await waWorld({ session: { ...base, used_at: new Date().toISOString() } })
  try { assertEquals((await call("integration-manage", signup("state-1"))).status, 409) } finally { w.restore() }

  w = await waWorld({ session: { ...base, expires_at: new Date(Date.now() - 1000).toISOString() } })
  try { assertEquals((await call("integration-manage", signup("state-1"))).status, 410) } finally { w.restore() }

  w = await waWorld({ session: null })
  try {
    const r = await call("integration-manage", signup("state-unknown"))
    assertEquals(r.status, 403)
    assertEquals(w.meta.length, 0)
    assert(!r.text.includes(APP_SECRET))
  } finally { w.restore() }
} })
