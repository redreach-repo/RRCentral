// Shortcut quote API (customer propose + lookup, simple quotes, PDF, cost scrub, test mode).
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/apple_shortcuts_quote_api_test.ts
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1"
import {
  emailKey,
  parseQuoteItems,
  parseVatExcluded,
  phoneKey,
  quoteTotals,
  scrubCost,
  stripCostFields,
  testQuoteNumber,
} from "../../functions/apple-shortcuts/quoteApi.ts"
import { buildSandboxPdf } from "../../functions/apple-shortcuts/sandboxPdf.ts"

const ROOT = new URL("../../", import.meta.url)
const FN = "functions/apple-shortcuts/"

// ---- Pure helpers ------------------------------------------------------------

Deno.test("phone and email keys normalise the usual UAE forms", () => {
  const k = phoneKey("+971 50 123 4567")
  assertEquals(k, "501234567")
  assertEquals(phoneKey("050-123-4567"), k)
  assertEquals(phoneKey("00971501234567"), k)
  assertEquals(phoneKey("971501234567"), k)
  assertEquals(phoneKey("12345"), "")
  assertEquals(emailKey("  Ali@Acme.AE "), "ali@acme.ae")
  assertEquals(emailKey("not-an-email"), "")
})

Deno.test("cost fields are stripped from requests and scrubbed from responses", () => {
  const { clean, dropped } = stripCostFields({
    action: "create_quote",
    cost_price: 40,
    items: [{ description: "Caps", unit_rate: 50, unit_cost: 30, supplier_cost: 1 }],
    params: { margin_percent: 20, quantity: 2 },
  })
  assertEquals(dropped, ["cost_price", "margin_percent", "supplier_cost", "unit_cost"])
  assertFalse(JSON.stringify(clean).includes("cost"))
  assertFalse(JSON.stringify(clean).includes("margin"))
  assertEquals((clean.params as Record<string, unknown>).quantity, 2)

  const out = scrubCost({ items: [{ name: "Cap", unit_price: 10, unit_cost: 4 }], quote: { supplier_cost_base: 9, estimated_gross_profit_base: 3, amount: 12 } })
  assertEquals(JSON.stringify(out), JSON.stringify({ items: [{ name: "Cap", unit_price: 10 }], quote: { amount: 12 } }))
})

Deno.test("vat_excluded: default true adds VAT; false takes VAT out of the rate", () => {
  assertEquals(parseVatExcluded(undefined), true)
  assertEquals(parseVatExcluded(true), true)
  assertEquals(parseVatExcluded("false"), false)
  assertEquals(parseVatExcluded("No"), false)

  const ex = parseQuoteItems({ item_description: "Polo shirts", quantity: 2, unit_rate: 50 }, true, 0.05)
  assert(ex.ok)
  if (ex.ok) {
    const t = quoteTotals(ex.lines, 0.05)
    assertEquals([t.subtotal, t.vat, t.total], [100, 5, 105])
  }

  const inc = parseQuoteItems({ item_description: "Polo shirts", quantity: 2, unit_rate: 105 }, false, 0.05)
  assert(inc.ok)
  if (inc.ok) {
    const t = quoteTotals(inc.lines, 0.05)
    assertEquals([t.subtotal, t.vat, t.total], [200, 10, 210])
  }

  const many = parseQuoteItems({ items: [{ description: "A", quantity: 3, unit_rate: 33.333 }, { description: "B", quantity: 1, unit_price: 0.01 }] }, true, 0.05)
  assert(many.ok)
  if (many.ok) {
    const t = quoteTotals(many.lines, 0.05)
    assertEquals(t.subtotal, 100.01) // 3 x 33.333 = 99.999 -> 100.00, + 0.01
    assertEquals(t.vat, 5)
    assertEquals(t.total, 105.01)
  }

  const bad = parseQuoteItems({ item_description: "X", quantity: 0, unit_rate: 5 }, true, 0.05)
  assertEquals(bad.ok, false)
  const missing = parseQuoteItems({}, true, 0.05)
  assertEquals(missing.ok, false)
})

Deno.test("test quote PDF is a real PDF stamped TEST", () => {
  const bytes = buildSandboxPdf({
    id: "abc",
    created_at: "2026-12-09T10:00:00Z",
    data: {
      quote_number: testQuoteNumber("1234abcd-0000"),
      customer: { company: "Acme (Dubai) L.L.C", name: "Ali", email: "ali@acme.ae" },
      totals: quoteTotals([{ description: "Caps", quantity: 2, unit_price: 50 }], 0.05),
    },
  })
  const text = new TextDecoder().decode(bytes)
  assert(text.startsWith("%PDF-1.4"))
  assert(text.trimEnd().endsWith("%%EOF"))
  assert(text.includes("TEST - NOT A REAL QUOTATION"))
  assert(text.includes("TEST-Q-1234AB"))
  assert(text.includes("Acme \\(Dubai\\) L.L.C"))
  assert(text.includes("Total: 105.00 AED"))
})

Deno.test("quote API files never use the service role, never delete, never read keys", async () => {
  for (const file of ["quoteApi.ts", "quoteActions.ts", "sandboxPdf.ts"]) {
    const src = await Deno.readTextFile(new URL(FN + file, ROOT))
    assertFalse(/SERVICE_ROLE|serviceRoleKey/.test(src), `${file} references service role`)
    assertFalse(/\.delete\(/.test(src), `${file} deletes`)
    assertFalse(/from\("mcp_keys"\)/.test(src), `${file} reads keys`)
    assertFalse(/from\("quotations"\)\s*\.insert|from\("quotations"\)\s*\.update/.test(src), `${file} writes quotations directly`)
  }
})

// ---- Handler with a fake database --------------------------------------------

const KEY = "hmk_" + "B".repeat(43)
const ENV: Record<string, string> = {
  SUPABASE_URL: "http://db.test",
  SUPABASE_ANON_KEY: "public-anon-key",
  MCP_JWT_SECRET: "jwt-secret-for-tests-0123456789abcdef",
}

const SALES_KEY = {
  key_id: "11111111-1111-4111-8111-111111111111",
  key_name: "Shortcuts read",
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
const WRITE_KEY = { ...SALES_KEY, role: "admin", scope: "admin", departments: ["sales"], key_name: "Shortcuts write" }

const CLIENT_ID = "c0000000-0000-4000-8000-000000000001"
const QUOTE_ID = "90000000-0000-4000-8000-000000000001"
const SANDBOX_QUOTE_ID = "5a000000-0000-4000-8000-000000000002"
const SANDBOX_CUSTOMER_ID = "5a000000-0000-4000-8000-000000000001"

type Call = { path: string; method: string; body: string }
const calls: Call[] = []
let resolveRows: unknown[] = [SALES_KEY]
let keyIsTest = false
let liveMatches: unknown[] = []
const sandbox: Record<string, unknown> = {}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

async function fakeFetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const body = req.method === "GET" ? "" : await req.text()
  const path = url.pathname
  calls.push({ path, method: req.method, body })
  if (path === "/rest/v1/rpc/rr_mcp_resolve_key") return json(resolveRows)
  if (path === "/rest/v1/rpc/rr_mcp_log_call") return new Response(null, { status: 204 })
  if (path === "/rest/v1/rpc/rr_shortcuts_test_mode") return json(keyIsTest)
  if (path === "/rest/v1/rpc/rr_shortcuts_find_customer") return json(liveMatches)
  if (path === "/rest/v1/rpc/rr_shortcuts_sandbox_find_customer") return json([])
  if (path === "/rest/v1/rpc/rr_shortcuts_claim_confirmation") return json({ ok: true, replay: false })
  if (path === "/rest/v1/rpc/rr_shortcuts_complete_confirmation") return json(null)
  if (path === "/rest/v1/rpc/rr_shortcuts_sandbox_save") {
    const b = JSON.parse(body)
    const id = b.p_kind === "customer" ? SANDBOX_CUSTOMER_ID : SANDBOX_QUOTE_ID
    const rec = { id, kind: b.p_kind, data: b.p_data, created_at: "2026-12-09T10:00:00Z" }
    sandbox[id] = rec
    return json(rec)
  }
  if (path === "/rest/v1/rpc/rr_shortcuts_sandbox_get") {
    return json(sandbox[JSON.parse(body).p_id] ?? null)
  }
  if (path === "/rest/v1/rpc/rr_mcp_quote_save") {
    return json({
      quote: { id: QUOTE_ID, quote_id: "Q-1", status: "Draft", reference_number: "", supplier_cost_base: 0 },
      totals: { subtotal: 100, discount: 0, taxable: 100, vat: 5, total: 105, currency: "AED" },
    })
  }
  if (path === "/rest/v1/rpc/rr_mcp_quote_finalize") {
    return json({ id: QUOTE_ID, status: "Finalized", reference_number: "RR-01-26050" })
  }
  if (path === "/rest/v1/clients" && req.method === "POST") {
    const b = JSON.parse(body)
    return json({ id: CLIENT_ID, company_name: b.company_name, primary_contact: b.primary_contact, email: b.email, mobile: b.mobile })
  }
  if (path === "/rest/v1/clients" && req.method === "GET") {
    return json({ id: CLIENT_ID, company_name: "Acme Trading LLC", primary_contact: "Ali", email: "ali@acme.ae", mobile: "+971501234567", office: "", account_id: null })
  }
  if (path === "/rest/v1/quotations" && req.method === "GET") {
    return json([{ id: QUOTE_ID, quote_id: "Q-1", status: "Draft", reference_number: "", client: "Acme Trading LLC", division_code: "01", supplier_cost_base: 40 }])
  }
  if (path === "/rest/v1/products") {
    return json([{ id: "p1", name: "Cap", unit_price: 20, unit_cost: 7, division_code: "01", active: true }])
  }
  if (path.startsWith("/storage/v1/object/list/")) {
    const b = JSON.parse(body)
    return json([{ name: b.search, updated_at: "2026-12-09T10:00:00Z", metadata: { size: 9 } }])
  }
  if (path.startsWith("/storage/v1/object/sign/")) return json({ signedURL: "/object/sign/generated-pdfs/x.pdf?token=t" })
  if (path.startsWith("/storage/v1/object/")) {
    return new Response("%PDF-real", { status: 200, headers: { "Content-Type": "application/pdf" } })
  }
  if (path.startsWith("/rest/v1/")) return json([])
  return json({ error: "unexpected " + path }, 500)
}

type Handler = (req: Request) => Response | Promise<Response>
let handler: Handler | null = null
async function load(): Promise<Handler> {
  if (handler) return handler
  for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v)
  Deno.env.delete("RENDER_PDF_URL")
  const real = Deno.serve
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    handler = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    await import(new URL(FN + "index.ts", ROOT).href + `?quoteapi=${Date.now()}`)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  return handler!
}

const BASE = "https://example.supabase.co/functions/v1/apple-shortcuts"
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(BASE + path, { headers: { Authorization: `Bearer ${KEY}`, ...headers } })
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(BASE + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

const opts = { sanitizeOps: false, sanitizeResources: false }
const realFetch = globalThis.fetch
async function withDb(fn: () => Promise<void>) {
  globalThis.fetch = fakeFetch as typeof fetch
  calls.length = 0
  resolveRows = [WRITE_KEY]
  keyIsTest = false
  liveMatches = []
  try {
    await fn()
  } finally {
    globalThis.fetch = realFetch
  }
}
const wrote = (prefix: string) => calls.some((c) => c.path.startsWith(prefix) && c.method !== "GET")
const jwtBody = (t: string) => JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))

Deno.test({
  name: "customer propose returns the existing customer instead of a duplicate",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      liveMatches = [{ source: "client", customer_id: CLIENT_ID, account_id: null, company: "Acme Trading LLC", name: "Ali", email: "ali@acme.ae", phone: "+971501234567", matched_on: "phone" }]
      const res = await h(post("/customers/propose", { name: "Ali", company: "Acme", phone: "050 123 4567", email: "ali@other.ae" }))
      assertEquals(res.status, 200)
      const b = await res.json()
      assertEquals(b.existing_customer, true)
      assertEquals(b.customer_id, CLIENT_ID)
      assertEquals(b.confirmation_id, undefined)
      const lookup = calls.find((c) => c.path.endsWith("rr_shortcuts_find_customer"))
      assert(lookup)
      assertEquals(JSON.parse(lookup.body), { p_email: "ali@other.ae", p_phone: "501234567" })
      assertFalse(wrote("/rest/v1/clients"))
    }),
})

Deno.test({
  name: "customer propose writes nothing; confirm saves and returns customer_id",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      const res = await h(post("/customers/propose", { name: "Sara", company: "New Co", phone: "+971 55 000 1111", email: "sara@newco.ae" }))
      const b = await res.json()
      assertEquals(b.needs_confirmation, true)
      assertEquals(b.preview.company, "New Co")
      assertEquals(b.test_mode, false)
      assertFalse(wrote("/rest/v1/clients"))

      const done = await (await h(post("/confirm", { confirmation_id: b.confirmation_id }))).json()
      assertEquals(done.confirmed, true)
      assertEquals(done.customer_id, CLIENT_ID)
      const ins = calls.find((c) => c.path === "/rest/v1/clients" && c.method === "POST")
      assert(ins)
      assertEquals(JSON.parse(ins.body).company_name, "New Co")
    }),
})

Deno.test({
  name: "quote propose previews totals, drops cost price; confirm returns quotation_id",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      const res = await h(post("/quotations/propose", {
        customer_id: CLIENT_ID,
        item_description: "Polo shirts, navy, embroidered logo",
        quantity: 2,
        unit_rate: 50,
        vat_excluded: true,
        cost_price: 31.5,
      }))
      assertEquals(res.status, 200)
      const b = await res.json()
      assertEquals(b.needs_confirmation, true)
      assertEquals(b.preview.totals, { subtotal: 100, vat: 5, total: 105, vat_percent: 5, currency: "AED" })
      assertEquals(b.preview.customer.company, "Acme Trading LLC")
      assertEquals(b.ignored_fields, ["cost_price"])
      assertFalse(JSON.stringify(jwtBody(b.confirmation_id)).includes("31.5"), "cost must not ride in the token")
      assertFalse(wrote("/rest/v1/rpc/rr_mcp_quote_save"))

      const done = await (await h(post("/confirm", { confirmation_id: b.confirmation_id }))).json()
      assertEquals(done.confirmed, true)
      assertEquals(done.quotation_id, QUOTE_ID)
      assertFalse(JSON.stringify(done).includes("cost"))
      const save = calls.find((c) => c.path.endsWith("rr_mcp_quote_save"))
      assert(save)
      const args = JSON.parse(save.body)
      assertEquals(args.p_header.client, "Acme Trading LLC")
      assertEquals(args.p_lines, [{ description: "Polo shirts, navy, embroidered logo", quantity: 2, unit_price: 50 }])
      assertEquals(args.p_vat_rate, 0.05)
      assertFalse(save.body.includes("cost"))
    }),
})

Deno.test({
  name: "finalize:true is flagged irreversible and issues the RR number on confirm",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      const b = await (await h(post("/quotations/propose", { customer_id: CLIENT_ID, item_description: "Caps", quantity: 10, unit_rate: 12, finalize: true }))).json()
      assertEquals(b.irreversible, true)
      const done = await (await h(post("/confirm", { confirmation_id: b.confirmation_id }))).json()
      assertEquals(done.result.quote_number, "RR-01-26050")
      assertEquals(done.quotation_id, QUOTE_ID)
    }),
})

Deno.test({
  name: "test mode (header or test key) writes only to the sandbox",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      const T = { "X-Shortcuts-Test": "true" }
      const c = await (await h(post("/customers/propose", { name: "Test", company: "Sandbox Co", email: "t@sandbox.ae" }, T))).json()
      assertEquals(c.test_mode, true)
      const cDone = await (await h(post("/confirm", { confirmation_id: c.confirmation_id }, T))).json()
      assertEquals(cDone.customer_id, SANDBOX_CUSTOMER_ID)

      const q = await (await h(post("/quotations/propose", { customer_id: SANDBOX_CUSTOMER_ID, item_description: "Caps", quantity: 2, unit_rate: 50 }, T))).json()
      assertEquals(q.preview.customer.test, true)
      const qDone = await (await h(post("/confirm", { confirmation_id: q.confirmation_id }, T))).json()
      assertEquals(qDone.quotation_id, SANDBOX_QUOTE_ID)
      assertEquals(qDone.test_mode, true)
      assert(String(qDone.result.quote_number).startsWith("TEST-Q-"))

      assertFalse(wrote("/rest/v1/clients"))
      assertFalse(wrote("/rest/v1/rpc/rr_mcp_quote_save"))
      assertFalse(wrote("/rest/v1/rpc/rr_mcp_quote_finalize"))

      const pdf = await h(get(`/quotations/${SANDBOX_QUOTE_ID}/pdf?format=pdf`, T))
      assertEquals(pdf.headers.get("Content-Type"), "application/pdf")
      assert((await pdf.text()).includes("TEST - NOT A REAL QUOTATION"))

      // A test key is in test mode without the header, and the header cannot switch it off.
      calls.length = 0
      keyIsTest = true
      const k = await (await h(post("/quotations/propose", { customer_id: SANDBOX_CUSTOMER_ID, item_description: "Caps", quantity: 1, unit_rate: 5 }, { "X-Shortcuts-Test": "false" }))).json()
      assertEquals(k.test_mode, true)
      await h(post("/confirm", { confirmation_id: k.confirmation_id }))
      assertFalse(wrote("/rest/v1/rpc/rr_mcp_quote_save"))
    }),
})

Deno.test({
  name: "test mode refuses other writes and a test proposal cannot be confirmed live",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      const T = { "X-Shortcuts-Test": "1" }
      resolveRows = [{ ...WRITE_KEY, departments: ["sales", "finance"] }]
      const pay = await h(post("/actions/propose", { action: "record_payment", invoice_id: QUOTE_ID, amount: 1, method: "Cash" }, T))
      assertEquals(pay.status, 400)
      assertEquals((await pay.json()).error, "not_in_test_mode")

      const q = await (await h(post("/quotations/propose", { customer_id: CLIENT_ID, item_description: "Caps", quantity: 1, unit_rate: 5 }, T))).json()
      const live = await h(post("/confirm", { confirmation_id: q.confirmation_id }))
      assertEquals(live.status, 409)
      assertEquals((await live.json()).error, "test_mode_mismatch")

      const liveQ = await (await h(post("/quotations/propose", { customer_id: CLIENT_ID, item_description: "Caps", quantity: 1, unit_rate: 5 }))).json()
      const asTest = await h(post("/confirm", { confirmation_id: liveQ.confirmation_id }, T))
      assertEquals(asTest.status, 409)
      assertFalse(wrote("/rest/v1/rpc/rr_mcp_quote_save"))
    }),
})

Deno.test({
  name: "lookup by phone; PDF by quotation id (draft, file); products never show cost",
  ...opts,
  fn: () =>
    withDb(async () => {
      const h = await load()
      resolveRows = [SALES_KEY]
      liveMatches = [{ source: "client", customer_id: CLIENT_ID, account_id: null, company: "Acme Trading LLC", name: "Ali", email: "ali@acme.ae", phone: "0501234567", matched_on: "phone" }]
      const look = await (await h(get("/customers/lookup?phone=%2B971%2050%20123%204567"))).json()
      assertEquals(look.found, true)
      assertEquals(look.customer.customer_id, CLIENT_ID)
      assertEquals((await h(get("/customers/lookup"))).status, 400)

      const file = await h(get(`/quotations/${QUOTE_ID}/pdf?format=pdf`))
      assertEquals(file.status, 200)
      assertEquals(file.headers.get("Content-Type"), "application/pdf")
      assertEquals(await file.text(), "%PDF-real")

      const link = await (await h(get(`/quotations/${QUOTE_ID}/pdf`))).json()
      assertEquals(link.quotation_id, QUOTE_ID)
      assertEquals(link.draft, true)
      assert(String(link.signed_url).includes("token="))

      const products = await (await h(get("/products"))).json()
      assertFalse(JSON.stringify(products).includes("unit_cost"))

      // A standard (read) key cannot create customers.
      const forbidden = await h(post("/customers/propose", { company: "X", email: "x@x.ae" }))
      assertEquals(forbidden.status, 403)
    }),
})
