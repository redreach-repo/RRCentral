/**
 * Read helpers: document search, products, customer billing details.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { isAllowedAccountType, isRrBusinessDocument } from "./filters.ts"

export type Row = Record<string, unknown>
type Ctx = { db: SupabaseClient; now: () => Date }

function clampLimit(raw: string | null, fallback = 20, max = 50): number {
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(max, n)
}

function str(v: unknown): string {
  return String(v ?? "").trim()
}

const DOC_TYPES = ["quotation", "invoice", "delivery_note", "credit_note"] as const

export async function searchDocuments(ctx: Ctx, url: URL): Promise<Row> {
  const type = str(url.searchParams.get("type") || url.searchParams.get("document_type")).toLowerCase()
  const q = str(url.searchParams.get("q") || url.searchParams.get("customer"))
  const reference = str(url.searchParams.get("reference") || url.searchParams.get("reference_number"))
  const from = str(url.searchParams.get("from") || url.searchParams.get("date_from"))
  const to = str(url.searchParams.get("to") || url.searchParams.get("date_to"))
  const limit = clampLimit(url.searchParams.get("limit"))
  const accountId = str(url.searchParams.get("account_id") || url.searchParams.get("client_id"))

  const want = type
    ? type === "quote" || type === "quotation"
      ? ["quotation"]
      : type === "dn" || type === "delivery-note" || type === "delivery_note"
        ? ["delivery_note"]
        : type === "credit" || type === "credit_note"
          ? ["credit_note"]
          : type === "invoice"
            ? ["invoice"]
            : DOC_TYPES.includes(type as (typeof DOC_TYPES)[number])
              ? [type]
              : DOC_TYPES
    : DOC_TYPES

  const out: Row[] = []

  async function pull(
    table: string,
    docType: string,
    map: (r: Row) => Row,
  ) {
    if (!want.includes(docType as (typeof DOC_TYPES)[number]) && !(docType === "invoice" && want.includes("credit_note"))) {
      return
    }
    let query = ctx.db.from(table).select("*").order("date", { ascending: false, nullsFirst: false }).limit(200)
    if (reference) query = query.or(`reference_number.eq.${reference},quote_id.eq.${reference}`)
    if (accountId) {
      if (table === "delivery_notes") query = query.eq("client_id", accountId)
      else query = query.eq("account_id", accountId)
    }
    if (from) query = query.gte("date", from)
    if (to) query = query.lte("date", to)
    const res = await query
    if (res.error && /column .* does not exist/i.test(res.error.message || "")) {
      // retry without soft filters already not used
      return
    }
    if (res.error) throw new Error(res.error.message)
    for (const r of (res.data as Row[]) || []) {
      if (r.deleted_at) continue
      if (!isRrBusinessDocument({
        reference_number: String(r.reference_number || ""),
        division_code: String(r.division_code || ""),
      })) continue
      if (docType === "credit_note" && String(r.document_kind || "").toLowerCase() !== "credit_note") continue
      if (docType === "invoice" && String(r.document_kind || "").toLowerCase() === "credit_note") continue
      if (q) {
        const hay = `${r.client || ""} ${r.reference_number || ""} ${r.description || ""}`.toLowerCase()
        if (!hay.includes(q.toLowerCase())) continue
      }
      out.push(map(r))
    }
  }

  await pull("quotations", "quotation", (r) => ({
    document_type: "quotation",
    id: r.id,
    reference: r.reference_number || r.quote_id,
    status: r.status,
    client: r.client,
    date: r.date,
    amount: r.amount,
    currency: r.quotation_currency || r.currency,
  }))
  await pull("invoices", "invoice", (r) => ({
    document_type: String(r.document_kind || "").toLowerCase() === "credit_note" ? "credit_note" : "invoice",
    id: r.id,
    reference: r.reference_number,
    status: r.status,
    payment_status: r.payment_status,
    client: r.client,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
  }))
  await pull("invoices", "credit_note", (r) => ({
    document_type: "credit_note",
    id: r.id,
    reference: r.reference_number,
    status: r.status,
    client: r.client,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
  }))
  await pull("delivery_notes", "delivery_note", (r) => ({
    document_type: "delivery_note",
    id: r.id,
    reference: r.reference_number || "(draft)",
    status: r.status,
    client: r.client,
    date: r.date,
    quote_ref: r.quote_ref,
  }))

  out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
  return {
    count: Math.min(out.length, limit),
    total_matched: out.length,
    items: out.slice(0, limit),
    filters: { type: type || null, q: q || null, reference: reference || null, from: from || null, to: to || null, account_id: accountId || null },
  }
}

export async function listProducts(ctx: Ctx, url: URL): Promise<Row> {
  const q = str(url.searchParams.get("q"))
  const division = str(url.searchParams.get("division_code") || url.searchParams.get("division"))
  const limit = clampLimit(url.searchParams.get("limit"))
  let query = ctx.db
    .from("products")
    .select("id, sku, name, description, division_code, unit_price, unit_cost, moq, unit, currency, active, updated_at")
    .order("name")
    .limit(200)
  if (division) query = query.eq("division_code", division.padStart(2, "0"))
  const res = await query
  if (res.error) {
    // Soften missing optional columns
    const soft = await ctx.db.from("products").select("id, sku, name, unit_price, division_code").order("name").limit(200)
    if (soft.error) throw new Error(soft.error.message)
    let items = (soft.data as Row[]) || []
    if (q) {
      const qq = q.toLowerCase()
      items = items.filter((p) => `${p.sku} ${p.name}`.toLowerCase().includes(qq))
    }
    return {
      count: Math.min(items.length, limit),
      items: items.slice(0, limit),
      note: "List prices from the products catalogue. HighMast does not enforce a separate 'authorised price' lock server-side — quote/invoice lines may differ; confirm prices with Alfred before finalize.",
    }
  }
  let items = (res.data as Row[]) || []
  if (q) {
    const qq = q.toLowerCase()
    items = items.filter((p) => `${p.sku} ${p.name} ${p.description || ""}`.toLowerCase().includes(qq))
  }
  items = items.filter((p) => p.active !== false)
  return {
    count: Math.min(items.length, limit),
    items: items.slice(0, limit).map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description ?? null,
      division_code: p.division_code,
      unit_price: p.unit_price,
      unit_cost: p.unit_cost ?? null,
      moq: p.moq ?? null,
      unit: p.unit ?? null,
    })),
    note: "Catalogue unit_price is guidance only. No separate authorised-pricing gate exists in HighMast; confirm with Alfred before finalizing money documents.",
  }
}

export async function customerBilling(ctx: Ctx, url: URL): Promise<Row> {
  const id = str(url.searchParams.get("id") || url.searchParams.get("account_id"))
  const q = str(url.searchParams.get("q") || url.searchParams.get("name"))
  if (!id && !q) {
    return { found: false, message: "Pass id=account UUID or q=customer name." }
  }

  let account: Row | null = null
  if (id) {
    const res = await ctx.db.from("accounts").select("*").eq("id", id).maybeSingle()
    if (res.error) throw new Error(res.error.message)
    account = res.data as Row | null
  } else {
    const res = await ctx.db.from("accounts").select("*").ilike("name", `%${q}%`).limit(20)
    if (res.error) throw new Error(res.error.message)
    const rows = ((res.data as Row[]) || []).filter((a) => isAllowedAccountType(str(a.type)))
    if (rows.length === 0) return { found: false, query: q, matches: [] }
    if (rows.length > 1) {
      return {
        found: false,
        query: q,
        matches: rows.map((a) => ({ id: a.id, name: a.name, type: a.type, reference: a.reference })),
        message: "Several matches — pass id= for billing details.",
      }
    }
    account = rows[0]
  }
  if (!account) return { found: false }
  if (!isAllowedAccountType(str(account.type))) {
    return { found: false, message: "Account outside Red Reach Shortcuts scope." }
  }

  // Legal/billing TRN + address live on clients (print-time lookup), not always on accounts.
  const name = str(account.name)
  const clients = await ctx.db.from("clients").select("id, company_name, trn, address, email, phone").ilike("company_name", name).limit(5)
  const clientRows = ((clients.data as Row[]) || [])
  const client =
    clientRows.find((c) => str(c.company_name).toLowerCase() === name.toLowerCase()) || clientRows[0] || null

  // Recent doc payment/delivery terms
  const quotes = await ctx.db
    .from("quotations")
    .select("id, reference_number, payment_terms, delivery_terms, status, date")
    .eq("account_id", account.id)
    .order("date", { ascending: false, nullsFirst: false })
    .limit(5)
  const invoices = await ctx.db
    .from("invoices")
    .select("id, reference_number, payment_terms, delivery_terms, status, payment_status, date")
    .eq("account_id", account.id)
    .order("date", { ascending: false, nullsFirst: false })
    .limit(5)

  const latestTerms =
    ((invoices.data as Row[]) || []).find((r) => str(r.payment_terms)) ||
    ((quotes.data as Row[]) || []).find((r) => str(r.payment_terms)) ||
    null

  return {
    found: true,
    account: {
      id: account.id,
      name: account.name,
      reference: account.reference,
      type: account.type,
      status: account.status,
      credit_limit_aed: account.credit_limit_aed ?? null,
      credit_hold: account.credit_hold ?? null,
      country: account.country ?? null,
      city: account.city ?? null,
    },
    billing: {
      legal_name: client ? client.company_name : account.name,
      trn: client?.trn ?? null,
      bill_to_address: client?.address ?? null,
      email: client?.email ?? null,
      phone: client?.phone ?? null,
      payment_terms: latestTerms ? latestTerms.payment_terms : null,
      delivery_terms: latestTerms ? latestTerms.delivery_terms : null,
      source: client
        ? "clients row matched by company name (HighMast print lookup)"
        : "account only — no clients TRN/address row matched",
    },
    recent_quotations: (quotes.data as Row[]) || [],
    recent_invoices: (invoices.data as Row[]) || [],
    highmast_url: `https://redreach-repo.github.io/RRCentral/accounts/${account.id}`,
  }
}
