// lead-intake: website enquiry claims (client_ref), end to end through the real
// handler against an in-memory PostgREST stand-in. Covers the audit findings on
// RRCentral PR 791 / RedReach2027 PR 139:
//  - a failed Turnstile check leaves nothing for the server path to forward;
//  - the server "confirm" call never creates a lead (no claim, wrong email,
//    no secret all refused), so WordPress cannot go round Turnstile or limits;
//  - retries after a partial failure, and repeats of the same enquiry, never
//    make a second CRM record;
//  - posts without client_ref (landing page, older theme) work as before.
//  - the AI CRM pipeline (accounts, contacts, deals) is just as safe to retry
//    (audit fix list item 1 on #793).
// Nothing leaves the machine.
// Run: deno test --allow-env --allow-read --allow-net supabase/tests/functions/
import { assert, assertEquals } from "jsr:@std/assert@1"

const ROOT = new URL("../../", import.meta.url)
const SECRET = "lead-secret-for-claim-tests"
const URL_BASE = "https://example.supabase.co/functions/v1/lead-intake"
const TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const opts = { sanitizeOps: false, sanitizeResources: false }

type Handler = (req: Request) => Response | Promise<Response>
type Row = Record<string, unknown>

const bundle = await import(new URL("functions/lead-intake/leadIntake.bundle.js", ROOT).href)

let handler: Handler | null = null
async function load(): Promise<Handler> {
  if (handler) return handler
  Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9")
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
  Deno.env.set("LEAD_INTAKE_SECRET", SECRET)
  Deno.env.set("LEAD_CAPTCHA_PROVIDER", "turnstile")
  Deno.env.set("LEAD_CAPTCHA_SITE_KEY", "0x4AAAAAAAtestsitekey")
  Deno.env.set("LEAD_CAPTCHA_SECRET", "0x4AAAAAAAtestsecret")
  const real = Deno.serve
  // deno-lint-ignore no-explicit-any
  ;(Deno as any).serve = (...args: unknown[]) => {
    handler = args.find((a) => typeof a === "function") as Handler
    return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: {} }
  }
  try {
    await import(new URL("functions/lead-intake/index.ts?claim-test", ROOT).href)
  } finally {
    // deno-lint-ignore no-explicit-any
    ;(Deno as any).serve = real
  }
  assert(handler, "lead-intake did not call Deno.serve")
  return handler
}

/** A tiny PostgREST: eq filters, the claim takeover or(), insert/update/select, unique keys. */
class FakeDb {
  tables: Record<string, Row[]> = { website_inquiries: [], crm: [], accounts: [], account_contacts: [], sales_deals: [], account_activities: [], app_settings: [], app_users: [{ id: "u1", name: "Sam", email: "sam@example.com", active: true, tenant_id: "t" }] }
  /** Fail the next matching write once: (table, method, body) => true to fail. */
  failOnce: ((table: string, method: string, body: Row) => boolean) | null = null
  turnstile: unknown = { success: true }
  writes: { table: string; method: string; body: Row }[] = []

  respond(url: URL, method: string, accept: string, bodyText: string): Response {
    const table = url.pathname.replace(/^\/rest\/v1\//, "")
    if (table === "app_errors") return new Response("", { status: 201 })
    if (table === "rpc/rr_rate_limit_hit") return Response.json(true)
    const rows = (this.tables[table] ||= [])
    const one = accept.includes("vnd.pgrst.object")
    const out = (list: Row[], status = 200) => {
      if (one) return list.length === 1 ? Response.json(list[0], { status }) : Response.json({ code: "PGRST116", message: "not one row" }, { status: 406 })
      return Response.json(list, { status })
    }
    const match = (r: Row) => {
      for (const [k, v] of url.searchParams) {
        if (["select", "limit", "order", "on_conflict", "columns"].includes(k)) continue
        if (k === "or") {
          // Only the takeover filter: (claimed_at.is.null,claimed_at.lt."<iso>")
          const m = /claimed_at\.lt\."?([^")]+)"?\)$/.exec(v)
          const at = r.claimed_at ? Date.parse(String(r.claimed_at)) : NaN
          if (table === "website_inquiries" && m && !(r.claimed_at == null || at < Date.parse(m[1]))) return false
          continue
        }
        if (v.startsWith("eq.")) {
          if (k === "tenant_id") continue
          if (String(r[k] ?? "") !== v.slice(3)) return false
        }
      }
      return true
    }
    if (method === "GET") {
      const limit = Number(url.searchParams.get("limit") || 1000)
      return out(rows.filter(match).slice(0, limit))
    }
    const body = bodyText ? JSON.parse(bodyText) : {}
    const list: Row[] = Array.isArray(body) ? body : [body]
    for (const b of list) this.writes.push({ table, method, body: b })
    if (this.failOnce && list.some((b) => this.failOnce!(table, method, b))) {
      this.failOnce = null
      return Response.json({ code: "XX000", message: "simulated outage" }, { status: 500 })
    }
    if (method === "POST") {
      if (table === "app_settings") return new Response(null, { status: 201 })
      const made: Row[] = []
      for (const b of list) {
        if (table === "website_inquiries" && b.client_ref && rows.some((r) => r.client_ref === b.client_ref)) {
          return Response.json({ code: "23505", message: "duplicate key value violates unique constraint" }, { status: 409 })
        }
        if (b.id && rows.some((r) => r.id === b.id)) {
          return Response.json({ code: "23505", message: "duplicate key value violates unique constraint" }, { status: 409 })
        }
        const row = { id: crypto.randomUUID(), matched: false, crm_id: "", deal_id: "", account_id: null, owner_user_id: null, claimed_at: null, client_ref: "", ...b }
        rows.push(row)
        made.push(row)
      }
      return out(made, 201)
    }
    if (method === "PATCH") {
      const hit = rows.filter(match)
      for (const r of hit) Object.assign(r, body)
      return out(hit)
    }
    return Response.json({ message: "not stubbed" }, { status: 500 })
  }

  install() {
    const real = globalThis.fetch
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (href === TURNSTILE) return Response.json(this.turnstile)
      const req = input instanceof Request ? input : new Request(href, init)
      const accept = new Headers(init?.headers ?? req.headers).get("Accept") || ""
      const body = typeof init?.body === "string" ? init.body : input instanceof Request ? await input.text() : ""
      return this.respond(new URL(href), (init?.method || req.method || "GET").toUpperCase(), accept, body)
    }) as typeof fetch
    return () => (globalThis.fetch = real)
  }

  claims(ref: string) {
    return this.tables.website_inquiries.filter((r) => r.client_ref === ref)
  }
  /** Make a claim look like its run stopped long ago. */
  age(ref: string) {
    for (const r of this.claims(ref)) r.claimed_at = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  }
}

const REF = "6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f"
const lead = { name: "Visitor", email: "visitor@example.com", phone: "+971 50 123 4567", message: "Hello", channel: "website_form", pipeline: "crm" }
const aged = async () => await bundle.makeFormToken(SECRET, new Date(Date.now() - 10_000))
const browser = async (extra: Row = {}) =>
  new Request(URL_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ ...lead, form_token: await aged(), captcha_token: "pass", client_ref: REF, ...extra }),
  })
const server = (body: Row, secret = SECRET) =>
  new Request(URL_BASE, { method: "POST", headers: { "Content-Type": "application/json", ...(secret ? { "x-lead-secret": secret } : {}) }, body: JSON.stringify(body) })
const confirm = (extra: Row = {}, secret = SECRET) => server({ action: "confirm", client_ref: REF, email: lead.email, ...extra }, secret)

async function call(req: Request): Promise<{ status: number; body: Row }> {
  const res = await (await load())(req)
  const text = await res.text()
  let body: Row = {}
  try {
    body = JSON.parse(text)
  } catch { /* not JSON */ }
  return { status: res.status, body }
}

async function withDb(fn: (db: FakeDb) => Promise<void>) {
  await load()
  // Other test files change the CAPTCHA settings; these tests always run with Turnstile on.
  Deno.env.set("LEAD_CAPTCHA_PROVIDER", "turnstile")
  Deno.env.set("LEAD_CAPTCHA_SITE_KEY", "0x4AAAAAAAtestsitekey")
  Deno.env.set("LEAD_CAPTCHA_SECRET", "0x4AAAAAAAtestsecret")
  const db = new FakeDb()
  const restore = db.install()
  try {
    await fn(db)
  } finally {
    restore()
  }
}

Deno.test({ name: "claim: a browser enquiry with client_ref becomes one CRM lead and a converted claim", ...opts, fn: () => withDb(async (db) => {
  const r = await call(await browser())
  assertEquals(r.status, 200)
  assertEquals(r.body.accepted, true)
  assertEquals(db.tables.crm.length, 1)
  const [claim] = db.claims(REF)
  assertEquals(claim.status, "converted")
  assertEquals(claim.crm_id, db.tables.crm[0].id)
  // The claim was written before the CRM row.
  const order = db.writes.filter((w) => w.method === "POST").map((w) => w.table)
  assert(order.indexOf("website_inquiries") < order.indexOf("crm"), `claim first, then CRM: ${order.join(",")}`)
}) })

Deno.test({ name: "claim: the same enquiry sent again (browser retry, double click) adds nothing", ...opts, fn: () => withDb(async (db) => {
  assertEquals((await call(await browser())).status, 200)
  const again = await call(await browser())
  assertEquals(again.status, 200)
  assertEquals(again.body.duplicate, true)
  assertEquals(db.tables.crm.length, 1, "one CRM record")
  assertEquals(db.claims(REF).length, 1, "one enquiry row")
  // WordPress asking afterwards gets the same answer and adds nothing.
  const c = await call(confirm())
  assertEquals(c.status, 200)
  assertEquals(c.body.accepted, true)
  assertEquals(db.tables.crm.length, 1)
}) })

Deno.test({ name: "claim: Turnstile failure stores nothing, so the server confirm cannot forward it", ...opts, fn: () => withDb(async (db) => {
  db.turnstile = { success: false, "error-codes": ["invalid-input-response"] }
  assertEquals((await call(await browser())).status, 403)
  assertEquals(db.tables.website_inquiries.length, 0)
  const c = await call(confirm())
  assertEquals(c.status, 404)
  assertEquals(c.body.accepted, false)
  assertEquals(db.tables.crm.length, 0, "no CRM record from the server path")
  assertEquals(db.tables.website_inquiries.length, 0)
}) })

Deno.test({ name: "claim: confirm never creates a lead (no claim, wrong email, no secret, lead fields ignored)", ...opts, fn: () => withDb(async (db) => {
  // A forged "already sent" story from WordPress, with a full lead attached, still makes nothing.
  assertEquals((await call(confirm({ name: "Forged", message: "from WordPress" }))).status, 404)
  assertEquals((await call(confirm({}, ""))).status, 401, "confirm needs the shared secret")
  assertEquals((await call(confirm({}, "wrong-secret"))).status, 401)
  assertEquals((await call(server({ action: "confirm", email: lead.email }))).status, 400, "confirm needs the form id")
  assertEquals(db.tables.website_inquiries.length, 0)
  assertEquals(db.tables.crm.length, 0)
  // A real claim, but asked about with another email: not the same enquiry.
  assertEquals((await call(await browser())).status, 200)
  assertEquals((await call(confirm({ email: "someone.else@example.com" }))).status, 404)
  assertEquals(db.tables.crm.length, 1)
}) })

Deno.test({ name: "claim: a run that stops before the CRM insert is finished later with the same crm_id", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method) => table === "crm" && method === "POST"
  assertEquals((await call(await browser())).status, 500)
  const [claim] = db.claims(REF)
  assertEquals(claim.status, "pending")
  const savedId = claim.crm_id
  assert(typeof savedId === "string" && savedId.length > 0, "crm_id saved before the insert")
  assertEquals(db.tables.crm.length, 0)
  // While the lease is fresh, nobody else takes it.
  assertEquals((await call(confirm())).status, 409)
  db.age(REF)
  const c = await call(confirm())
  assertEquals(c.status, 200)
  assertEquals(db.tables.crm.length, 1, "exactly one CRM record")
  assertEquals(db.tables.crm[0].id, savedId)
  assertEquals(db.claims(REF)[0].status, "converted")
}) })

Deno.test({ name: "claim: a run that stops after the CRM insert is finished without a second CRM record", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method, body) => table === "website_inquiries" && method === "PATCH" && body.status === "converted"
  assertEquals((await call(await browser())).status, 500)
  assertEquals(db.tables.crm.length, 1)
  assertEquals(db.claims(REF)[0].status, "pending")
  // The browser retries at once: still held, nothing added.
  assertEquals((await call(await browser())).status, 409)
  db.age(REF)
  // The browser (or WordPress) retries later: finished, still one CRM record.
  const r = await call(await browser({ message: "a different text on the retry" }))
  assertEquals(r.status, 200)
  assertEquals(db.tables.crm.length, 1)
  assertEquals(db.claims(REF)[0].status, "converted")
  assertEquals(db.claims(REF)[0].message, "Hello", "the stored enquiry is what is finished, not the retry's text")
}) })

Deno.test({ name: "claim: two takeovers at once, only one runs", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method) => table === "crm" && method === "POST"
  assertEquals((await call(await browser())).status, 500)
  db.age(REF)
  const [a, b] = await Promise.all([call(confirm()), call(confirm())])
  assertEquals([a.status, b.status].sort(), [200, 409])
  assertEquals(db.tables.crm.length, 1)
}) })

Deno.test({ name: "claim: a bad client_ref is refused before anything is stored", ...opts, fn: () => withDb(async (db) => {
  for (const bad of ["short", "has spaces in it here", "x".repeat(81), 12345, "<script>alert(1)</script>"]) {
    assertEquals((await call(await browser({ client_ref: bad }))).status, 400, String(bad))
  }
  assertEquals(db.tables.website_inquiries.length, 0)
  assertEquals(db.tables.crm.length, 0)
}) })

Deno.test({ name: "claim: without client_ref (landing page, older website) the lead is stored as before", ...opts, fn: () => withDb(async (db) => {
  const r = await call(server({ ...lead }))
  assertEquals(r.status, 200)
  assertEquals(db.tables.crm.length, 1)
  assertEquals(db.tables.website_inquiries.length, 1)
  assertEquals(db.tables.website_inquiries[0].status, "converted")
  assertEquals(db.tables.website_inquiries[0].client_ref, "")
}) })

// --- AI CRM pipeline (audit fix list item 1 on #793) ----------------------

const aiLead = { pipeline: "ai_crm", channel: "landing_page" }
const counts = (db: FakeDb) => ({
  accounts: db.tables.accounts.length,
  contacts: db.tables.account_contacts.length,
  deals: db.tables.sales_deals.length,
})

Deno.test({ name: "claim (AI CRM): a fresh enquiry makes one account, one contact, one deal", ...opts, fn: () => withDb(async (db) => {
  assertEquals((await call(await browser(aiLead))).status, 200)
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
  const [claim] = db.claims(REF)
  assertEquals(claim.status, "converted")
  assertEquals(claim.account_id, db.tables.accounts[0].id)
  assertEquals(db.tables.account_contacts[0].account_id, db.tables.accounts[0].id)
  // The account id was saved on the claim before the account insert.
  const ids = db.writes.map((w) => `${w.method} ${w.table}${w.body.account_id && w.table === "website_inquiries" ? " account_id" : ""}`)
  assert(ids.indexOf("PATCH website_inquiries account_id") < ids.indexOf("POST accounts"), ids.join(", "))
  assertEquals((await call(await browser(aiLead))).status, 200, "the same form again")
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
}) })

Deno.test({ name: "claim (AI CRM): a run that stops at the account insert is finished with the same account id", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method) => table === "accounts" && method === "POST"
  assertEquals((await call(await browser(aiLead))).status, 500)
  const saved = db.claims(REF)[0].account_id
  assert(typeof saved === "string" && saved.length > 0, "account id saved before the insert")
  assertEquals(counts(db), { accounts: 0, contacts: 0, deals: 0 })
  db.age(REF)
  assertEquals((await call(confirm())).status, 200)
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
  assertEquals(db.tables.accounts[0].id, saved)
}) })

Deno.test({ name: "claim (AI CRM): a run that stops before the contact still gets exactly one contact", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method) => table === "account_contacts" && method === "POST"
  assertEquals((await call(await browser(aiLead))).status, 500)
  assertEquals(counts(db), { accounts: 1, contacts: 0, deals: 0 })
  assertEquals(db.claims(REF)[0].status, "pending")
  db.age(REF)
  assertEquals((await call(confirm())).status, 200)
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
  assertEquals(db.claims(REF)[0].status, "converted")
}) })

Deno.test({ name: "claim (AI CRM): a run that stops after the deal adds no second account, contact or deal", ...opts, fn: () => withDb(async (db) => {
  db.failOnce = (table, method, body) => table === "website_inquiries" && method === "PATCH" && body.status === "converted"
  assertEquals((await call(await browser(aiLead))).status, 500)
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
  db.age(REF)
  assertEquals((await call(await browser(aiLead))).status, 200)
  assertEquals(counts(db), { accounts: 1, contacts: 1, deals: 1 })
}) })
