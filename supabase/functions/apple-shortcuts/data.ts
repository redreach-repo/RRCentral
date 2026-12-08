/**
 * Read-only data loaders for Apple Shortcuts.
 * Never uses the service role; caller passes a member-scoped Supabase client (RLS applies).
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import {
  RR_DIVISIONS,
  canSeeGrossProfit,
  divisionFromReference,
  isAllowedAccountType,
  isRrBusinessDocument,
  type ShortcutPipeline,
} from "./filters.ts"

export type Row = Record<string, unknown>
type DbResult = { data: unknown; error: { message?: string; code?: string } | null }

const isMissingColumn = (e: DbResult["error"]) =>
  !!e && (e.code === "42703" || /column .* does not exist/i.test(e.message || ""))

async function softRows(
  build: (soft: boolean) => PromiseLike<DbResult>,
): Promise<Row[]> {
  let res = await build(true)
  if (isMissingColumn(res.error)) res = await build(false)
  if (res.error) throw new Error(res.error.message || "query_failed")
  return (res.data as Row[] | null) || []
}

function pick(row: Row, keys: string[]): Row {
  const out: Row = {}
  for (const k of keys) if (k in row) out[k] = row[k]
  return out
}

function clampLimit(raw: string | null, fallback = 20, max = 50): number {
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(max, n)
}

function isoDay(d: Date): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10)
}

function addDaysIso(d: Date, days: number): string {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + days * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}

/** Net-N payment terms → days; default 30 when unknown. */
function paymentTermDays(terms: string | null | undefined): number {
  const m = String(terms || "").match(/net\s*(\d+)/i)
  if (m) return Math.max(0, Number(m[1]) || 0)
  if (/immediate|cod|cash|advance|100%\s*advance/i.test(String(terms || ""))) return 0
  return 30
}

function invoiceDueIso(inv: { date?: unknown; payment_terms?: unknown }): string | null {
  const date = String(inv.date || "").slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const days = paymentTermDays(String(inv.payment_terms || ""))
  const base = Date.parse(date + "T00:00:00Z")
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10)
}

function invoiceDaysOverdue(
  inv: { date?: unknown; payment_terms?: unknown; status?: unknown; payment_status?: unknown },
  today: Date,
): number | null {
  const status = String(inv.status || "")
  const pay = String(inv.payment_status || "")
  if (status === "Draft" || status === "Cancelled" || pay === "Paid") return null
  const due = invoiceDueIso(inv)
  if (!due) return null
  const days = Math.floor(
    (Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) -
      Date.parse(due + "T00:00:00Z")) /
      86_400_000,
  )
  return days > 0 ? days : null
}

const PENDING_QUOTE = new Set(["Draft", "Finalized", "Sent", "Accepted"])
const ACCOUNT_FIELDS = [
  "id",
  "name",
  "type",
  "reference",
  "status",
  "industry",
  "country",
  "city",
  "website",
  "source",
  "notes",
  "updated_at",
]

export type ShortcutsContext = {
  db: SupabaseClient
  role: string
  now: () => Date
}

async function logCall(db: SupabaseClient, tool: string, args: Record<string, unknown>, ok: boolean, error = "") {
  try {
    await db.rpc("rr_mcp_log_call", {
      p_tool: tool.slice(0, 60),
      p_args: args,
      p_ok: ok,
      p_error: error.slice(0, 500),
    })
  } catch {
    // Audit is best-effort; never fail the Shortcuts response solely for logging.
  }
}

export async function withAudit<T>(
  ctx: ShortcutsContext,
  tool: string,
  args: Record<string, unknown>,
  run: () => Promise<T>,
): Promise<T> {
  try {
    const result = await run()
    await logCall(ctx.db, tool, args, true)
    return result
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await logCall(ctx.db, tool, args, false, msg)
    throw e
  }
}

export async function briefing(ctx: ShortcutsContext): Promise<Row> {
  const now = ctx.now()
  const today = isoDay(now)
  const week = addDaysIso(now, 7)

  const [accounts, quotes, invoices, crm, sales] = await Promise.all([
    softRows((soft) => {
      let q = ctx.db.from("accounts").select("id, name, type, status, reference").limit(2000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db.from("quotations").select("*").order("date", { ascending: false, nullsFirst: false }).limit(2000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db.from("invoices").select("*").neq("payment_status", "Paid").limit(2000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db
        .from("crm")
        .select("id, company_name, pipeline_stage, next_action, follow_up_date, owner, quote_ref")
        .not("pipeline_stage", "in", "(Won,Lost)")
        .limit(2000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db
        .from("sales_deals")
        .select("id, account_id, stage, next_action, next_action_date, accounts(name)")
        .not("stage", "in", "(signed,lost)")
        .limit(2000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
  ])

  const allowedAccountIds = new Set(
    accounts.filter((a) => isAllowedAccountType(String(a.type || ""))).map((a) => String(a.id)),
  )

  const pendingQuotes = quotes
    .filter((q) => PENDING_QUOTE.has(String(q.status || "")) && isRrBusinessDocument(q as never))
    .slice(0, 10)
    .map((q) =>
      pick(q, ["id", "client", "reference_number", "status", "amount", "currency", "date", "valid_until", "division_code"]),
    )

  const overdue: Row[] = invoices
    .filter((inv) => isRrBusinessDocument(inv as never))
    .map((inv) => ({
      ...pick(inv, ["id", "client", "reference_number", "amount", "currency", "date", "payment_status", "payment_terms"]),
      days_overdue: invoiceDaysOverdue(inv, now),
      due_date: invoiceDueIso(inv),
    }))
    .filter((r) => r.days_overdue != null)
    .sort((a, b) => Number(b.days_overdue) - Number(a.days_overdue))

  const totals: Record<string, number> = {}
  for (const r of overdue) {
    const cur = String(r.currency || "AED")
    totals[cur] = Math.round(((totals[cur] || 0) + Number(r.amount || 0)) * 100) / 100
  }

  const followUps = [
    ...crm
      .filter((r) => r.follow_up_date && String(r.follow_up_date) <= week)
      .map((r) => ({
        pipeline: "company" as ShortcutPipeline,
        id: r.id,
        name: r.company_name,
        stage: r.pipeline_stage,
        next_action: r.next_action,
        due_date: r.follow_up_date,
        owner: r.owner,
        overdue: String(r.follow_up_date) < today,
      })),
    ...sales
      .filter((r) => {
        if (!r.next_action_date || String(r.next_action_date) > week) return false
        const aid = String(r.account_id || "")
        return !aid || allowedAccountIds.has(aid)
      })
      .map((r) => ({
        pipeline: "ai_crm" as ShortcutPipeline,
        id: r.id,
        name: (r.accounts as { name?: string } | null)?.name ?? null,
        stage: r.stage,
        next_action: r.next_action,
        due_date: r.next_action_date,
        overdue: String(r.next_action_date) < today,
      })),
  ].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))

  const deadlines = [
    ...pendingQuotes
      .filter((q) => q.valid_until && String(q.valid_until) <= week)
      .map((q) => ({
        kind: "quote_valid_until",
        id: q.id,
        label: `${q.reference_number || "Quote"} — ${q.client}`,
        date: q.valid_until,
      })),
    ...overdue.slice(0, 10).map((inv) => ({
      kind: "invoice_overdue",
      id: inv.id,
      label: `${inv.reference_number || "Invoice"} — ${inv.client}`,
      date: inv.due_date,
      days_overdue: inv.days_overdue,
    })),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)))

  return {
    as_of: now.toISOString(),
    timezone_note: "Dates are calendar days; interpret in Asia/Dubai for Alfred.",
    exclusions: {
      ctrm_next: true,
      worship_church: true,
      personal_brand_default: true,
    },
    overdue_invoices: {
      count: overdue.length,
      total_by_currency: totals,
      top: overdue.slice(0, 10),
    },
    pending_quotations: {
      count: quotes.filter((q) => PENDING_QUOTE.has(String(q.status || "")) && isRrBusinessDocument(q as never)).length,
      top: pendingQuotes,
    },
    follow_ups: {
      due_within_days: 7,
      count: followUps.length,
      due_today_or_overdue: followUps.filter((f) => f.overdue || String(f.due_date) === today).length,
      top: followUps.slice(0, 15),
    },
    upcoming_deadlines: {
      within_days: 7,
      top: deadlines.slice(0, 15),
    },
    open_opportunities: {
      company_crm: crm.length,
      ai_crm: sales.filter((r) => !r.account_id || allowedAccountIds.has(String(r.account_id))).length,
      note: "CTRM Next opportunities are excluded.",
    },
  }
}

export async function customers(ctx: ShortcutsContext, url: URL): Promise<Row> {
  const q = String(url.searchParams.get("q") || "").trim().slice(0, 120)
  const limit = clampLimit(url.searchParams.get("limit"))
  const id = String(url.searchParams.get("id") || "").trim()

  if (id) {
    const rows = await softRows((soft) => {
      let query = ctx.db.from("accounts").select("*").eq("id", id).limit(1)
      if (soft) query = query.is("deleted_at", null)
      return query
    })
    const acc = rows[0]
    if (!acc || !isAllowedAccountType(String(acc.type || ""))) {
      return { found: false, reason: "not_found_or_excluded" }
    }
    const [contacts, timeline] = await Promise.all([
      softRows((soft) => {
        let query = ctx.db.from("account_contacts").select("id, name, role, email, phone, whatsapp, is_primary").eq("account_id", id).limit(50)
        if (soft) query = query.is("deleted_at", null)
        return query
      }).catch(() => []),
      softRows((soft) => {
        let query = ctx.db
          .from("account_activities")
          .select("id, kind, body, created_at, created_by")
          .eq("account_id", id)
          .order("created_at", { ascending: false })
          .limit(20)
        if (soft) query = query.is("deleted_at", null)
        return query
      }).catch(() => []),
    ])
    return {
      found: true,
      account: pick(acc, ACCOUNT_FIELDS),
      contacts,
      recent_activity: timeline,
    }
  }

  let rows = await softRows((soft) => {
    let query = ctx.db
      .from("accounts")
      .select("id, name, type, reference, status, industry, country, city, website, source, updated_at")
      .order("name")
      .limit(500)
    if (soft) query = query.is("deleted_at", null)
    if (q) query = query.or(`name.ilike.%${q.replace(/[%(),]/g, "")}%,reference.ilike.%${q.replace(/[%(),]/g, "")}%`)
    return query
  })
  rows = rows.filter((a) => isAllowedAccountType(String(a.type || ""))).slice(0, limit)
  return { query: q || null, count: rows.length, items: rows }
}

export async function payments(ctx: ShortcutsContext, url: URL): Promise<Row> {
  const now = ctx.now()
  const limit = clampLimit(url.searchParams.get("limit"))
  const overdueOnly = url.searchParams.get("overdue_only") !== "false"

  const invoices = await softRows((soft) => {
    let q = ctx.db.from("invoices").select("*").neq("payment_status", "Paid").order("date", { ascending: false }).limit(1000)
    if (soft) q = q.is("deleted_at", null)
    return q
  })

  let items: Row[] = invoices
    .filter((inv) => isRrBusinessDocument(inv as never))
    .map((inv) => ({
      ...pick(inv, ["id", "client", "account_id", "reference_number", "date", "status", "payment_status", "payment_terms", "amount", "currency", "description"]),
      due_date: invoiceDueIso(inv),
      days_overdue: invoiceDaysOverdue(inv, now),
      division: divisionFromReference(String(inv.reference_number || "")) || String(inv.division_code || "") || null,
    }))

  if (overdueOnly) items = items.filter((r) => r.days_overdue != null)

  items.sort((a, b) => Number(b.days_overdue || 0) - Number(a.days_overdue || 0))

  const totals: Record<string, number> = {}
  for (const r of items) {
    const cur = String(r.currency || "AED")
    totals[cur] = Math.round(((totals[cur] || 0) + Number(r.amount || 0)) * 100) / 100
  }

  return {
    as_of: now.toISOString(),
    overdue_only: overdueOnly,
    count: items.length,
    total_by_currency: totals,
    items: items.slice(0, limit),
  }
}

export async function quotations(ctx: ShortcutsContext, url: URL): Promise<Row> {
  const limit = clampLimit(url.searchParams.get("limit"))
  const status = String(url.searchParams.get("status") || "").trim()
  const pendingOnly = url.searchParams.get("pending_only") !== "false"

  const rows = await softRows((soft) => {
    let q = ctx.db.from("quotations").select("*").order("date", { ascending: false, nullsFirst: false }).limit(1000)
    if (soft) q = q.is("deleted_at", null)
    if (status) q = q.ilike("status", status.slice(0, 40))
    return q
  })

  let items = rows
    .filter((q) => isRrBusinessDocument(q as never))
    .filter((q) => (pendingOnly && !status ? PENDING_QUOTE.has(String(q.status || "")) : true))
    .map((q) => ({
      ...pick(q, [
        "id",
        "client",
        "account_id",
        "reference_number",
        "date",
        "valid_until",
        "status",
        "amount",
        "currency",
        "division_code",
        "description",
        "deal_ref",
      ]),
      description: String(q.description || "").slice(0, 300),
      division: String(q.division_code || "") || divisionFromReference(String(q.reference_number || "")),
    }))

  return {
    pending_only: pendingOnly && !status,
    status: status || null,
    count: items.length,
    items: items.slice(0, limit),
  }
}

export async function followUps(ctx: ShortcutsContext, url: URL): Promise<Row> {
  const now = ctx.now()
  const today = isoDay(now)
  const daysAhead = Math.min(30, Math.max(0, Math.floor(Number(url.searchParams.get("days_ahead") || 7)) || 7))
  const until = addDaysIso(now, daysAhead)
  const limit = clampLimit(url.searchParams.get("limit"), 30)

  const [crm, sales, accounts] = await Promise.all([
    softRows((soft) => {
      let q = ctx.db
        .from("crm")
        .select("id, company_name, pipeline_stage, next_action, follow_up_date, owner, quote_ref")
        .lte("follow_up_date", until)
        .not("pipeline_stage", "in", "(Won,Lost)")
        .order("follow_up_date")
        .limit(500)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db
        .from("sales_deals")
        .select("id, account_id, stage, next_action, next_action_date, accounts(name, type)")
        .lte("next_action_date", until)
        .not("stage", "in", "(signed,lost)")
        .order("next_action_date")
        .limit(500)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db.from("accounts").select("id, type").limit(5000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
  ])

  const allowed = new Set(accounts.filter((a) => isAllowedAccountType(String(a.type || ""))).map((a) => String(a.id)))

  const items = [
    ...crm.map((r) => ({
      pipeline: "company" as const,
      id: r.id,
      name: r.company_name,
      stage: r.pipeline_stage,
      next_action: r.next_action,
      due_date: r.follow_up_date,
      owner: r.owner ?? null,
      quote_ref: r.quote_ref ?? null,
      overdue: String(r.follow_up_date) < today,
    })),
    ...sales
      .filter((r) => {
        const acc = r.accounts as { name?: string; type?: string } | null
        if (acc?.type && !isAllowedAccountType(acc.type)) return false
        const aid = String(r.account_id || "")
        return !aid || allowed.has(aid)
      })
      .map((r) => ({
        pipeline: "ai_crm" as const,
        id: r.id,
        name: (r.accounts as { name?: string } | null)?.name ?? null,
        stage: r.stage,
        next_action: r.next_action,
        due_date: r.next_action_date,
        owner: null as string | null,
        quote_ref: null as string | null,
        overdue: String(r.next_action_date) < today,
      })),
  ].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))

  return {
    as_of: now.toISOString(),
    days_ahead: daysAhead,
    until,
    count: items.length,
    due_today_or_overdue: items.filter((i) => i.overdue || String(i.due_date) === today).length,
    note: "CTRM Next follow-ups are excluded.",
    items: items.slice(0, limit),
  }
}

export async function performance(ctx: ShortcutsContext, url: URL): Promise<Row> {
  const now = ctx.now()
  const includeGp = canSeeGrossProfit(ctx.role)
  const year = String(url.searchParams.get("year") || now.getUTCFullYear())

  const [quotes, invoices] = await Promise.all([
    softRows((soft) => {
      let q = ctx.db
        .from("quotations")
        .select(
          "id, reference_number, division_code, status, amount, currency, estimated_gross_profit_base, supplier_cost_base, date, base_amount",
        )
        .limit(5000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
    softRows((soft) => {
      let q = ctx.db
        .from("invoices")
        .select("id, reference_number, division_code, status, payment_status, amount, currency, date")
        .limit(5000)
      if (soft) q = q.is("deleted_at", null)
      return q
    }),
  ])

  const inYear = (date: unknown) => String(date || "").startsWith(year)

  const byDiv = RR_DIVISIONS.map((d) => {
    const qRows = quotes.filter((q) => {
      if (!isRrBusinessDocument(q as never)) return false
      const code = String(q.division_code || "").padStart(2, "0") || divisionFromReference(String(q.reference_number || ""))
      return code === d.code && (!q.date || inYear(q.date))
    })
    const invRows = invoices.filter((inv) => {
      if (!isRrBusinessDocument(inv as never)) return false
      const code = divisionFromReference(String(inv.reference_number || "")) || String(inv.division_code || "").padStart(2, "0")
      return code === d.code && (!inv.date || inYear(inv.date))
    })

    const openStatuses = new Set(["Draft", "Finalized", "Sent", "Accepted"])
    const open = qRows.filter((q) => openStatuses.has(String(q.status || "")))
    const awarded = qRows.filter((q) => String(q.status) === "Awarded")
    const lost = qRows.filter((q) => String(q.status) === "Not awarded" || String(q.status) === "Expired")
    const outstanding = invRows.filter((inv) => String(inv.payment_status) !== "Paid" && String(inv.status) !== "Cancelled")
    const paid = invRows.filter((inv) => String(inv.payment_status) === "Paid")

    const sumAmt = (rows: Row[]) =>
      Math.round(rows.reduce((s, r) => s + (Number(r.amount) || Number(r.base_amount) || 0), 0) * 100) / 100

    const revenue = sumAmt(paid)
    const gpRaw = Math.round(
      awarded.reduce((s, r) => s + (Number(r.estimated_gross_profit_base) || 0), 0) * 100,
    ) / 100

    return {
      code: d.code,
      brand: d.brand,
      quotes_open: open.length,
      quotes_open_amount: sumAmt(open),
      quotes_awarded: awarded.length,
      quotes_awarded_amount: sumAmt(awarded),
      quotes_lost: lost.length,
      invoices_outstanding: outstanding.length,
      invoices_outstanding_amount: sumAmt(outstanding),
      revenue_paid: revenue,
      gross_profit: includeGp ? gpRaw : null,
      gross_profit_visible: includeGp,
    }
  })

  return {
    as_of: now.toISOString(),
    year,
    currency_note: "Amounts are as stored on documents (typically AED). Gross profit uses quotation estimated_gross_profit_base when visible.",
    gross_profit_policy: includeGp
      ? "Included because the AI connector key acts as manager/admin."
      : "Omitted: standard Shortcuts keys (sales/staff/viewer) cannot see finance.profit. Alfred can mint an admin-scope finance key if GP is required on device.",
    divisions: byDiv,
    exclusions: { ctrm_next: true, worship_church: true },
  }
}
