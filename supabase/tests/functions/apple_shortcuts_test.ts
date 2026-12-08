// Apple Shortcuts API (supabase/functions/apple-shortcuts).
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/apple_shortcuts_test.ts
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
const read = (path: string) => Deno.readTextFile(new URL(path, ROOT))
const FN = "functions/apple-shortcuts/"

Deno.test("apple-shortcuts never uses the service role and never deletes", async () => {
  for (const file of ["index.ts", "data.ts", "filters.ts"]) {
    const src = await read(FN + file)
    assertFalse(/SERVICE_ROLE|serviceRoleKey/.test(src), `${file} references service role`)
    assertFalse(/\.delete\(/.test(src), `${file} calls .delete(`)
    assertFalse(/\.insert\(|\.update\(|\.upsert\(/.test(src), `${file} mutates tables`)
  }
})

Deno.test("apple-shortcuts never queries CTRM deal tables or HR/secrets", async () => {
  for (const file of ["index.ts", "data.ts"]) {
    const src = await read(FN + file)
    for (const table of [
      "ctrm_deals",
      "ctrm_deal_stage_changes",
      "hr_employees",
      "payroll_runs",
      "app_settings",
      "mcp_keys",
      "api_keys",
      "worship_church_profiles",
    ]) {
      assertFalse(new RegExp(`from\\("${table}"`).test(src), `${file} queries ${table}`)
    }
  }
})

Deno.test("filters exclude CTRM and WorshipHub and gate gross profit", async () => {
  const { isAllowedAccountType, canSeeGrossProfit, isRrBusinessDocument, SHORTCUT_PIPELINES } = await import(
    "../../functions/apple-shortcuts/filters.ts"
  )
  assertEquals(isAllowedAccountType("rr_threads_client"), true)
  assertEquals(isAllowedAccountType("ai_crm_client"), true)
  assertEquals(isAllowedAccountType("ctrm_prospect"), false)
  assertEquals(isAllowedAccountType("worship_church"), false)
  assertEquals(canSeeGrossProfit("sales"), false)
  assertEquals(canSeeGrossProfit("viewer"), false)
  assertEquals(canSeeGrossProfit("admin"), true)
  assertEquals(canSeeGrossProfit("manager"), true)
  assertEquals(isRrBusinessDocument({ reference_number: "RR-03-26102", division_code: "" }), true)
  assertEquals(isRrBusinessDocument({ reference_number: "WH-08-26001", division_code: "08" }), false)
  assertEquals([...SHORTCUT_PIPELINES].includes("ctrm_next" as never), false)
})

// ---- Behaviour with faked resolveKey ---------------------------------------

const KEY = "hmk_" + "A".repeat(43)
const ENV: Record<string, string> = {
  SUPABASE_URL: "http://db.test",
  SUPABASE_ANON_KEY: "public-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-must-not-be-used",
  MCP_JWT_SECRET: "jwt-secret-for-tests-0123456789abcdef",
}

type Call = { url: URL; method: string; headers: Headers; body: string }
const calls: Call[] = []
let resolveRows: unknown[] = []

const MEMBER = {
  key_id: "11111111-1111-4111-8111-111111111111",
  key_name: "Apple Shortcuts",
  role: "sales",
  member_id: "22222222-2222-4222-8222-222222222222",
  member_name: "Shortcuts Bot",
  member_email: "shortcuts@redreach.ae",
  auth_user_id: "33333333-3333-4333-8333-333333333333",
  allowed: true,
  retry_after_seconds: 30,
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

async function fakeFetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init)
  const url = new URL(req.url)
  calls.push({ url, method: req.method, headers: req.headers, body: req.method === "GET" ? "" : await req.text() })
  if (url.pathname === "/rest/v1/rpc/rr_mcp_resolve_key") return json(resolveRows)
  if (url.pathname === "/rest/v1/rpc/rr_mcp_log_call") return new Response(null, { status: 204 })
  if (url.pathname.startsWith("/rest/v1/")) return json([])
  return json({ error: "unexpected" }, 500)
}

type Handler = (req: Request) => Response | Promise<Response>
let handler: Handler | null = null

async function load(): Promise<Handler> {
  if (handler) return handler
  for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v)
  const real = Deno.serve
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    handler = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    await import(new URL(FN + "index.ts", ROOT).href)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  assert(handler, "apple-shortcuts did not call Deno.serve")
  return handler!
}

const URL_FN = "https://example.supabase.co/functions/v1/apple-shortcuts"
const get = (path: string, key: string | null = KEY, method = "GET") =>
  new Request(URL_FN + path, {
    method,
    headers: {
      Accept: "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
  })

const opts = { sanitizeOps: false, sanitizeResources: false }
const realFetch = globalThis.fetch

async function withFakeDb<T>(fn: () => Promise<T>): Promise<T> {
  globalThis.fetch = fakeFetch as typeof fetch
  calls.length = 0
  try {
    return await fn()
  } finally {
    globalThis.fetch = realFetch
  }
}

Deno.test({
  name: "health is public; bad key / POST refused; briefing needs a live key",
  ...opts,
  fn: () =>
    withFakeDb(async () => {
      const h = await load()

      const health = await h(get("/", null))
      assertEquals(health.status, 200)
      const healthBody = await health.json()
      assertEquals(healthBody.read_only, true)

      resolveRows = []
      assertEquals((await h(get("/briefing", null))).status, 401)
      assertEquals((await h(get("/briefing", "Bearer-not-a-key"))).status, 401)
      assertEquals((await h(get("/briefing", "hm_partner_api_key"))).status, 401)

      resolveRows = []
      assertEquals((await h(get("/briefing"))).status, 401)

      resolveRows = [{ ...MEMBER, allowed: false }]
      assertEquals((await h(get("/briefing"))).status, 429)

      resolveRows = [MEMBER]
      assertEquals((await h(get("/briefing", KEY, "POST"))).status, 405)

      resolveRows = [MEMBER]
      const ok = await h(get("/briefing"))
      assertEquals(ok.status, 200)
      const body = await ok.json()
      assertEquals(body.exclusions?.ctrm_next, true)
      assert(String(body.open_opportunities?.note || "").includes("CTRM"))

      const resolveCall = calls.find((c) => c.url.pathname.includes("rr_mcp_resolve_key"))
      assert(resolveCall)
      assertEquals(resolveCall.headers.get("apikey"), "public-anon-key")
      assertFalse((resolveCall.headers.get("Authorization") || "").includes("service-role"))
    }),
})

Deno.test({
  name: "performance omits gross profit for sales role",
  ...opts,
  fn: () =>
    withFakeDb(async () => {
      const h = await load()
      resolveRows = [MEMBER]
      const res = await h(get("/performance"))
      assertEquals(res.status, 200)
      const body = await res.json()
      assertEquals(body.gross_profit_visible ?? body.divisions?.[0]?.gross_profit_visible, false)
      assertEquals(body.divisions?.[0]?.gross_profit, null)
    }),
})
