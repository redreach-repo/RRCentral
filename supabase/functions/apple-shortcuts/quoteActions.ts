/**
 * Shortcut quote API: create_customer and create_quote (Alfred, 2026-12-09).
 *
 * Propose writes nothing. Customer propose looks the customer up by email and
 * phone first and returns the existing match instead of a confirmation.
 * In test mode (test key, or X-Shortcuts-Test header) confirm writes only to
 * shortcuts_sandbox_records; clients and quotations are never touched.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { RR_DIVISIONS } from "./filters.ts"
import {
  emailKey,
  looksLikeEmail,
  moneyWords,
  parseBool,
  parseQuoteItems,
  parseVatExcluded,
  phoneKey,
  quoteTotals,
  testQuoteNumber,
  type QuoteLine,
  type QuoteTotals,
  type Row,
} from "./quoteApi.ts"

export type QuoteCtx = {
  db: SupabaseClient
  testMode?: boolean
  keyName: string
  memberEmail: string
}

type Question = { field: string; ask: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_BASE = "https://redreach-repo.github.io/RRCentral"

const str = (v: unknown) => String(v ?? "").trim()

function vatRateOf(params: Row): number {
  const raw = params.vat_percent
  const p = raw == null || raw === "" ? 5 : Number(raw)
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error("vat_percent must be between 0 and 100")
  return Math.round(p * 1000) / 100000
}

async function rpcJson(db: SupabaseClient, fn: string, args: Row): Promise<unknown> {
  const res = await db.rpc(fn, args)
  if (res.error) {
    if (/Could not find the function|schema cache|does not exist/i.test(res.error.message || "")) {
      throw new Error("The Shortcuts quote API SQL is not on the database yet (supabase-sql/shortcuts-quote-api.sql).")
    }
    throw new Error(res.error.message || `Could not run ${fn}`)
  }
  return res.data
}

// ---------------------------------------------------------------- lookup

export type CustomerMatch = {
  source: "client" | "account_contact" | "test"
  customer_id: string | null
  account_id: string | null
  company: string
  name: string
  email: string
  phone: string
  matched_on: "email" | "phone"
  test?: boolean
}

/** Live matches (RLS applies) plus, in test mode, this key's test customers. */
export async function lookupCustomers(ctx: QuoteCtx, email: unknown, phone: unknown): Promise<CustomerMatch[]> {
  const e = emailKey(email)
  const p = phoneKey(phone)
  if (!e && !p) return []
  const live = (await rpcJson(ctx.db, "rr_shortcuts_find_customer", { p_email: e, p_phone: p }) || []) as CustomerMatch[]
  const test = ctx.testMode
    ? ((await rpcJson(ctx.db, "rr_shortcuts_sandbox_find_customer", { p_email: e, p_phone: p }) || []) as CustomerMatch[])
    : []
  // Email matches first: a shared office phone is weaker evidence than an email.
  return [...test, ...live].sort((a, b) => (a.matched_on === b.matched_on ? 0 : a.matched_on === "email" ? -1 : 1))
}

export async function customerLookupResponse(ctx: QuoteCtx, url: URL): Promise<Row> {
  const email = url.searchParams.get("email") || ""
  const phone = url.searchParams.get("phone") || ""
  if (!emailKey(email) && !phoneKey(phone)) {
    throw new Error("Send email= or phone= (at least 7 digits).")
  }
  const matches = await lookupCustomers(ctx, email, phone)
  return {
    found: matches.length > 0,
    count: matches.length,
    customer: matches[0] || null,
    matches,
    test_mode: !!ctx.testMode,
    speak: matches.length
      ? `${matches[0].company || matches[0].name} is already a customer${matches[0].test ? " (test record)" : ""}.`
      : "No customer has that email or phone yet.",
  }
}

// ---------------------------------------------------------------- customer

export type CustomerPropose =
  | { existing: Row }
  | { questions: Question[]; summary: string; preview: Row; normalized: Row }

export async function proposeCustomer(ctx: QuoteCtx, params: Row): Promise<CustomerPropose> {
  const name = str(params.name ?? params.contact_name).slice(0, 200)
  const company = str(params.company ?? params.company_name).slice(0, 200)
  const email = str(params.email).toLowerCase().slice(0, 200)
  const phone = str(params.phone ?? params.mobile).slice(0, 60)
  const questions: Question[] = []
  if (!company && !name) questions.push({ field: "company", ask: "What is the customer's company (or name)?" })
  if (email && !looksLikeEmail(email)) questions.push({ field: "email", ask: "That email does not look right. What is it?" })
  if (!emailKey(email) && !phoneKey(phone)) {
    questions.push({ field: "email", ask: "I need an email or a phone number to check the customer is not already there." })
  }

  // Lookup first, so the same customer is never created twice.
  const matches = await lookupCustomers(ctx, email, phone)
  if (matches.length) {
    const m = matches[0]
    return {
      existing: {
        needs_confirmation: false,
        needs_input: false,
        existing_customer: true,
        action: "create_customer",
        customer: m,
        customer_id: m.customer_id,
        matches,
        test_mode: !!ctx.testMode,
        speak: `${m.company || m.name} is already a customer (matched on ${m.matched_on}). I will use that one.`,
        next: m.customer_id
          ? "Use customer_id in POST /quotations/propose. Nothing was created."
          : "This contact is on an account with no bill-to client yet; send account_id in POST /quotations/propose.",
      },
    }
  }

  const normalized: Row = { name, company: company || name, email, phone }
  return {
    questions,
    summary: `Add customer ${company || name || "?"}${name && company ? ` (${name})` : ""}`,
    preview: {
      company: company || name || null,
      name: name || null,
      email: email || null,
      phone: phone || null,
      checked_for_duplicates: true,
      duplicates_found: 0,
    },
    normalized,
  }
}

export async function executeCustomer(ctx: QuoteCtx, params: Row): Promise<Row> {
  // Check again: someone may have added the customer while Alfred was confirming.
  const again = await lookupCustomers(ctx, params.email, params.phone)
  if (again.length) {
    return {
      created: false,
      existing_customer: true,
      customer_id: again[0].customer_id,
      account_id: again[0].account_id,
      customer: again[0],
      test_mode: !!ctx.testMode,
      message: "The customer was already there, so nothing new was created.",
    }
  }
  const data = {
    company: str(params.company),
    name: str(params.name),
    email: str(params.email),
    phone: str(params.phone),
  }
  if (ctx.testMode) {
    const rec = (await rpcJson(ctx.db, "rr_shortcuts_sandbox_save", { p_kind: "customer", p_data: data })) as Row
    return {
      created: true,
      test_mode: true,
      customer_id: rec.id,
      customer: { ...data, customer_id: rec.id, test: true },
      message: "TEST customer saved in the Shortcuts sandbox only. HighMast clients are unchanged.",
    }
  }
  const ins = await ctx.db
    .from("clients")
    .insert({
      company_name: data.company,
      primary_contact: data.name,
      email: data.email,
      mobile: data.phone,
      notes: `Added from Apple Shortcuts (${ctx.keyName}).`,
    })
    .select("id, company_name, primary_contact, email, mobile")
    .single()
  if (ins.error) throw new Error(ins.error.message)
  const row = ins.data as Row
  return {
    created: true,
    test_mode: false,
    customer_id: row.id,
    customer: {
      customer_id: row.id,
      company: row.company_name,
      name: row.primary_contact,
      email: row.email,
      phone: row.mobile,
    },
    highmast_url: `${APP_BASE}/clients`,
  }
}

// ---------------------------------------------------------------- quote

type CustomerRef = {
  customer_id: string | null
  account_id: string | null
  company: string
  name: string
  email: string
  phone: string
  test: boolean
}

/** Find the quote's customer: customer_id (live or test), else lookup by email / phone, else a plain client name. */
async function resolveQuoteCustomer(ctx: QuoteCtx, params: Row): Promise<{ ref: CustomerRef | null; ask?: Question }> {
  const id = str(params.customer_id)
  if (id) {
    if (!UUID_RE.test(id)) return { ref: null, ask: { field: "customer_id", ask: "customer_id must be the id from the customer lookup." } }
    if (ctx.testMode) {
      const rec = (await rpcJson(ctx.db, "rr_shortcuts_sandbox_get", { p_id: id })) as Row | null
      if (rec && rec.kind === "customer") {
        const d = (rec.data || {}) as Row
        return { ref: { customer_id: id, account_id: null, company: str(d.company), name: str(d.name), email: str(d.email), phone: str(d.phone), test: true } }
      }
    }
    const res = await ctx.db
      .from("clients")
      .select("id, company_name, primary_contact, email, mobile, office, account_id")
      .eq("id", id)
      .maybeSingle()
    if (res.error) throw new Error(res.error.message)
    const c = res.data as Row | null
    if (!c) return { ref: null, ask: { field: "customer_id", ask: "I cannot find that customer. Look them up again or propose a new customer." } }
    return {
      ref: {
        customer_id: id,
        account_id: str(c.account_id) || null,
        company: str(c.company_name),
        name: str(c.primary_contact),
        email: str(c.email),
        phone: str(c.mobile) || str(c.office),
        test: false,
      },
    }
  }
  const email = params.customer_email ?? params.email
  const phone = params.customer_phone ?? params.phone
  if (emailKey(email) || phoneKey(phone)) {
    const m = (await lookupCustomers(ctx, email, phone))[0]
    if (!m) {
      return { ref: null, ask: { field: "customer_id", ask: "That customer is not in HighMast yet. Propose the customer first, then the quote." } }
    }
    return {
      ref: {
        customer_id: m.customer_id,
        account_id: m.account_id,
        company: m.company,
        name: m.name,
        email: m.email,
        phone: m.phone,
        test: !!m.test,
      },
    }
  }
  const accountId = str(params.account_id)
  const client = str(params.client ?? params.customer ?? params.company)
  if (client || accountId) {
    return {
      ref: { customer_id: null, account_id: accountId || null, company: client, name: str(params.contact_name), email: "", phone: "", test: false },
    }
  }
  return { ref: null, ask: { field: "customer_id", ask: "Which customer is this quote for? Send customer_id from the lookup." } }
}

export type QuotePropose = {
  questions: Question[]
  summary: string
  preview: Row
  normalized: Row
  irreversible: boolean
}

export async function proposeQuote(ctx: QuoteCtx, params: Row): Promise<QuotePropose> {
  const questions: Question[] = []
  const vatExcluded = parseVatExcluded(params.vat_excluded)
  let vatRate = 0.05
  try {
    vatRate = vatRateOf(params)
  } catch (e) {
    questions.push({ field: "vat_percent", ask: e instanceof Error ? e.message : String(e) })
  }
  const { ref, ask } = await resolveQuoteCustomer(ctx, params)
  if (ask) questions.push(ask)
  if (ref?.test && !ctx.testMode) {
    questions.push({ field: "customer_id", ask: "That is a TEST customer. Use a real customer outside test mode." })
  }
  const items = parseQuoteItems(params, vatExcluded, vatRate)
  if (!items.ok) questions.push({ field: items.field, ask: items.ask })
  const division = (str(params.division_code) || "01").padStart(2, "0")
  const div = RR_DIVISIONS.find((d) => d.code === division)
  if (!div) questions.push({ field: "division_code", ask: "Which division code? 01 Threads to 06 Trading." })
  const currency = (str(params.currency) || "AED").toUpperCase()
  if (currency !== "AED") questions.push({ field: "currency", ask: "Shortcut quotes are in AED. Make other currencies in HighMast." })
  const finalize = parseBool(params.finalize)

  const lines: QuoteLine[] = items.ok ? items.lines : []
  const totals: QuoteTotals | null = lines.length ? quoteTotals(lines, vatRate, currency) : null
  const who = ref ? ref.company || ref.name : "?"
  const summary =
    `${finalize ? "Create and FINALIZE" : "Create draft"} quote for ${who}` +
    (totals ? `: ${moneyWords(totals.subtotal, currency)} plus VAT ${moneyWords(totals.vat, currency)}, total ${moneyWords(totals.total, currency)}` : "")

  const normalized: Row = {
    customer_id: ref?.customer_id || null,
    account_id: ref?.account_id || null,
    client: ref?.company || "",
    contact_name: ref?.name || "",
    contact_email: ref?.email || "",
    contact_phone: ref?.phone || "",
    customer_is_test: !!ref?.test,
    lines,
    vat_percent: Math.round(vatRate * 10000) / 100,
    vat_excluded: vatExcluded,
    division_code: division,
    currency,
    finalize,
    notes: str(params.notes).slice(0, 2000),
    valid_until: /^\d{4}-\d{2}-\d{2}$/.test(str(params.valid_until)) ? str(params.valid_until) : "",
  }
  return {
    questions,
    summary,
    irreversible: finalize,
    normalized,
    preview: {
      customer: ref
        ? { customer_id: ref.customer_id, account_id: ref.account_id, company: ref.company, name: ref.name, email: ref.email, phone: ref.phone, test: ref.test }
        : null,
      items: items.ok
        ? items.entered.map((e, i) => ({
          description: e.description,
          quantity: e.quantity,
          unit_rate_entered: e.unit_rate,
          unit_rate_ex_vat: totals?.lines[i]?.unit_price_ex_vat ?? null,
          amount_ex_vat: totals?.lines[i]?.amount_ex_vat ?? null,
        }))
        : null,
      vat_excluded: vatExcluded,
      vat_note: vatExcluded
        ? `Unit rate is before VAT; ${Math.round(vatRate * 10000) / 100}% VAT is added on top.`
        : `Unit rate already includes ${Math.round(vatRate * 10000) / 100}% VAT; VAT is taken out of it.`,
      totals: totals
        ? { subtotal: totals.subtotal, vat: totals.vat, total: totals.total, vat_percent: totals.vat_percent, currency }
        : null,
      division: div ? `${div.code} ${div.brand}` : division,
      finalize,
      status_after_confirm: finalize ? "Finalized (RR number issued, editing locked)" : "Draft (no RR number yet)",
    },
  }
}

export async function executeQuote(
  ctx: QuoteCtx,
  params: Row,
  rpc: (fn: string, args: Row, what: string) => Promise<Row>,
): Promise<Row> {
  const lines = (params.lines || []) as QuoteLine[]
  const vatRate = vatRateOf(params)
  const finalize = parseBool(params.finalize)

  if (ctx.testMode) {
    const totals = quoteTotals(lines, vatRate, str(params.currency) || "AED")
    const rec = (await rpcJson(ctx.db, "rr_shortcuts_sandbox_save", {
      p_kind: "quotation",
      p_data: {
        customer: {
          customer_id: params.customer_id,
          company: params.client,
          name: params.contact_name,
          email: params.contact_email,
          phone: params.contact_phone,
        },
        lines,
        totals,
        vat_excluded: params.vat_excluded,
        division_code: params.division_code,
        status: finalize ? "Finalized (test)" : "Draft (test)",
      },
    })) as Row
    const number = testQuoteNumber(String(rec.id))
    return {
      created: true,
      test_mode: true,
      quotation_id: rec.id,
      quote_id: rec.id,
      quote_number: number,
      status: finalize ? "Finalized (test)" : "Draft (test)",
      totals: { subtotal: totals.subtotal, vat: totals.vat, total: totals.total, currency: totals.currency },
      message: "TEST quotation saved in the Shortcuts sandbox only. No HighMast quotation or RR number was made.",
      pdf: `GET /quotations/${rec.id}/pdf?format=pdf`,
    }
  }

  if (params.customer_is_test) throw new Error("That is a TEST customer. Use a real customer outside test mode.")
  const division = str(params.division_code) || "01"
  const header: Row = {
    client: str(params.client),
    account_id: str(params.account_id) || undefined,
    currency: "AED",
    division_code: division,
    vertical: RR_DIVISIONS.find((d) => d.code === division)?.brand || "RR Threads",
    contact_name: str(params.contact_name) || undefined,
    contact_email: str(params.contact_email) || undefined,
    contact_phone: str(params.contact_phone) || undefined,
    notes: str(params.notes) || undefined,
    valid_until: str(params.valid_until) || undefined,
  }
  if (!header.client) throw new Error("The quote needs a customer.")
  const saved = await rpc(
    "rr_mcp_quote_save",
    {
      p_id: null,
      p_header: header,
      p_lines: lines,
      p_vat_rate: vatRate,
      p_args: { source: "apple-shortcuts", customer_id: params.customer_id || null, vat_excluded: params.vat_excluded },
    },
    "create the quote",
  )
  const q = (saved.quote || saved) as Row
  const t = (saved.totals || {}) as Row
  const out: Row = {
    created: true,
    test_mode: false,
    quotation_id: q.id,
    quote_id: q.id,
    draft_number: q.quote_id,
    quote_number: q.reference_number || null,
    status: q.status,
    totals: { subtotal: t.taxable ?? t.subtotal, vat: t.vat, total: t.total, currency: t.currency || "AED" },
    highmast_url: `${APP_BASE}/quotations`,
    pdf: `GET /quotations/${q.id}/pdf?format=pdf`,
  }
  if (finalize) {
    try {
      const f = await rpc("rr_mcp_quote_finalize", { p_id: q.id, p_prefix: "RR", p_args: { source: "apple-shortcuts" } }, "finalize the quote")
      out.status = f.status
      out.quote_number = f.reference_number
      out.finalized = true
    } catch (e) {
      out.finalized = false
      out.finalize_error = `Saved as a draft, but finalizing failed: ${e instanceof Error ? e.message : String(e)}`
    }
  }
  return out
}

// ---------------------------------------------------------------- test quote record

/** A test quotation of this key (test mode only), or null. */
export async function sandboxQuote(ctx: QuoteCtx, id: string): Promise<Row | null> {
  if (!ctx.testMode || !UUID_RE.test(id)) return null
  const rec = (await rpcJson(ctx.db, "rr_shortcuts_sandbox_get", { p_id: id })) as Row | null
  if (!rec || rec.kind !== "quotation") return null
  const d = (rec.data || {}) as Row
  return { ...rec, data: { ...d, quote_number: testQuoteNumber(String(rec.id)) } }
}
