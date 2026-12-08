// Apple Shortcuts API (supabase/functions/apple-shortcuts).
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/apple_shortcuts_test.ts
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
const read = (path: string) => Deno.readTextFile(new URL(path, ROOT))
const FN = "functions/apple-shortcuts/"

Deno.test("apple-shortcuts never uses the service role and never deletes", async () => {
  for (const file of ["index.ts", "data.ts", "filters.ts", "actions.ts", "confirm.ts", "catalog.ts", "pdfs.ts"]) {
    const src = await read(FN + file)
    assertFalse(/SERVICE_ROLE|serviceRoleKey/.test(src), `${file} references service role`)
    assertFalse(/\.delete\(/.test(src), `${file} calls .delete(`)
  }
})

Deno.test("data.ts read loaders stay non-mutating", async () => {
  const src = await read(FN + "data.ts")
  assertFalse(/\.insert\(|\.update\(|\.upsert\(/.test(src), "data.ts mutates tables")
})

Deno.test("writes only go through propose/confirm actions", async () => {
  const index = await read(FN + "index.ts")
  assert(index.includes("/actions/propose"), "index must expose propose")
  assert(index.includes("/actions/confirm"), "index must expose confirm")
  assert(index.includes("confirmation_required"), "health must advertise confirmation")
  const actions = await read(FN + "actions.ts")
  assert(actions.includes("needs_confirmation"), "actions must require confirmation")
  assert(actions.includes("rr_mcp_record_payment"), "payment goes through MCP RPC")
  assertFalse(/ctrm_next/.test(actions) && actions.includes('pipeline === "ctrm_next"\n      const'), "should reject ctrm")
  assert(actions.includes('pipeline === "ctrm_next"'), "must explicitly exclude ctrm_next")
})

Deno.test("apple-shortcuts never queries CTRM deal tables or HR/secrets", async () => {
  for (const file of ["index.ts", "data.ts", "actions.ts", "catalog.ts", "pdfs.ts"]) {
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

Deno.test("confirmation tokens verify key binding and expiry", async () => {
  const { issueConfirmation, verifyConfirmation } = await import("../../functions/apple-shortcuts/confirm.ts")
  const secret = "jwt-secret-for-tests-0123456789abcdef"
  const issued = await issueConfirmation(
    {
      action: "create_lead",
      params: { company: "Acme" },
      keyId: "key-1",
      summary: "Create lead for Acme",
      irreversible: false,
    },
    secret,
    1_700_000_000,
  )
  const ok = await verifyConfirmation(issued.confirmation_id, "key-1", secret, 1_700_000_010)
  assertEquals(ok.ok, true)
  if (ok.ok) {
    assertEquals(ok.claims.action, "create_lead")
    assertEquals((ok.claims.params as { company: string }).company, "Acme")
  }
  const wrongKey = await verifyConfirmation(issued.confirmation_id, "other-key", secret, 1_700_000_010)
  assertEquals(wrongKey.ok, false)
  const expired = await verifyConfirmation(issued.confirmation_id, "key-1", secret, 1_700_000_000 + 500)
  assertEquals(expired.ok, false)
  if (!expired.ok) assertEquals(expired.status, 410)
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
const rpcResults: Record<string, unknown> = {}

const MEMBER = {
  key_id: "11111111-1111-4111-8111-111111111111",
  key_name: "Apple Shortcuts",
  role: "sales",
  scope: "standard",
  departments: [] as string[],
  member_id: "22222222-2222-4222-8222-222222222222",
  member_name: "Shortcuts Bot",
  member_email: "shortcuts@redreach.ae",
  auth_user_id: "33333333-3333-4333-8333-333333333333",
  allowed: true,
  retry_after_seconds: 30,
}

const ADMIN_MEMBER = {
  ...MEMBER,
  role: "admin",
  scope: "admin",
  departments: ["sales", "finance"],
  key_name: "Apple Shortcuts Write",
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

async function fakeFetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const body = req.method === "GET" ? "" : await req.text()
  calls.push({ url, method: req.method, headers: req.headers, body })
  if (url.pathname === "/rest/v1/rpc/rr_mcp_resolve_key") return json(resolveRows)
  if (url.pathname === "/rest/v1/rpc/rr_mcp_log_call") return new Response(null, { status: 204 })
  if (url.pathname === "/rest/v1/rpc/rr_shortcuts_claim_confirmation") {
    return json(rpcResults.claim ?? { ok: true, replay: false })
  }
  if (url.pathname === "/rest/v1/rpc/rr_shortcuts_complete_confirmation") {
    return json(null)
  }
  if (url.pathname === "/rest/v1/rpc/rr_mcp_quote_save") {
    return json({
      quote: { id: "q1", quote_id: "Q-1", status: "Draft", reference_number: null },
      totals: { total: 1050 },
    })
  }
  if (url.pathname.startsWith("/rest/v1/crm") && req.method === "POST") {
    return json({ id: "crm-1" })
  }
  if (url.pathname.startsWith("/rest/v1/account_activities") && req.method === "POST") {
    return json({ id: "note-1" })
  }
  if (url.pathname.startsWith("/rest/v1/accounts") && req.method === "GET") {
    return json([])
  }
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
    await import(new URL(FN + "index.ts", ROOT).href + `?t=${Date.now()}`)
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

const post = (path: string, body: unknown, key: string | null = KEY) =>
  new Request(URL_FN + path, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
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
  name: "health is public; bad key refused; reads work; raw POST to briefing refused",
  ...opts,
  fn: () =>
    withFakeDb(async () => {
      const h = await load()

      const health = await h(get("/", null))
      assertEquals(health.status, 200)
      const healthBody = await health.json()
      assertEquals(healthBody.confirmation_required, true)
      assertEquals(healthBody.read_only, false)

      resolveRows = []
      assertEquals((await h(get("/briefing", null))).status, 401)
      assertEquals((await h(get("/briefing", "Bearer-not-a-key"))).status, 401)

      resolveRows = [{ ...MEMBER, allowed: false }]
      assertEquals((await h(get("/briefing"))).status, 429)

      resolveRows = [MEMBER]
      assertEquals((await h(get("/briefing", KEY, "POST"))).status, 405)

      resolveRows = [MEMBER]
      const ok = await h(get("/briefing"))
      assertEquals(ok.status, 200)
      const body = await ok.json()
      assertEquals(body.exclusions?.ctrm_next, true)

      const resolveCall = calls.find((c) => c.url.pathname.includes("rr_mcp_resolve_key"))
      assert(resolveCall)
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

Deno.test({
  name: "propose asks for missing fields; create_quote forbidden on standard key; admin propose+confirm works",
  ...opts,
  fn: () =>
    withFakeDb(async () => {
      const h = await load()

      resolveRows = [MEMBER]
      const missing = await h(post("/actions/propose", { action: "create_lead" }))
      assertEquals(missing.status, 200)
      const missingBody = await missing.json()
      assertEquals(missingBody.needs_input, true)
      assert(Array.isArray(missingBody.questions) && missingBody.questions.length > 0)

      const forbidden = await h(post("/actions/propose", {
        action: "create_quote",
        client: "Acme",
        lines: [{ description: "Hats", quantity: 1, unit_price: 10 }],
      }))
      assertEquals(forbidden.status, 403)

      resolveRows = [ADMIN_MEMBER]
      const propose = await h(post("/actions/propose", {
        action: "create_quote",
        client: "Acme",
        division_code: "01",
        lines: [{ description: "Hats", quantity: 2, unit_price: 50 }],
      }))
      assertEquals(propose.status, 200)
      const proposed = await propose.json()
      assertEquals(proposed.needs_confirmation, true)
      assert(typeof proposed.confirmation_id === "string" && proposed.confirmation_id.includes("."))
      assertEquals(proposed.irreversible, false)

      const declined = await h(post("/actions/confirm", {
        confirmation_id: proposed.confirmation_id,
        confirm: false,
      }))
      assertEquals(declined.status, 200)
      assertEquals((await declined.json()).cancelled, true)

      rpcResults.claim = { ok: true, replay: false }
      const confirmed = await h(post("/actions/confirm", {
        confirmation_id: proposed.confirmation_id,
        confirm: true,
      }))
      assertEquals(confirmed.status, 200)
      const done = await confirmed.json()
      assertEquals(done.confirmed, true)
      assertEquals(done.result?.created, true)
      assertEquals(done.result?.quote_id, "q1")
    }),
})

Deno.test({
  name: "record_payment propose is irreversible and needs finance admin key",
  ...opts,
  fn: () =>
    withFakeDb(async () => {
      const h = await load()
      resolveRows = [ADMIN_MEMBER]
      const propose = await h(post("/actions/propose", {
        action: "record_payment",
        invoice_id: "44444444-4444-4444-8444-444444444444",
        amount: 100,
        method: "Bank transfer",
      }))
      assertEquals(propose.status, 200)
      const body = await propose.json()
      assertEquals(body.needs_confirmation, true)
      assertEquals(body.irreversible, true)
      assert(String(body.speak).toLowerCase().includes("cannot be undone") || String(body.speak).includes("RECORD PAYMENT"))
    }),
})
