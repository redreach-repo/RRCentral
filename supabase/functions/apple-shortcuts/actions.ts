/**
 * Two-stage write actions for Apple Shortcuts / Siri.
 * Every mutating call: propose → Alfred confirms → confirm executes.
 * Never auto-emails or WhatsApps. CTRM Next / WorshipHub excluded.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { RR_DIVISIONS, isAllowedAccountType, SHORTCUT_PIPELINES } from "./filters.ts"
import {
  confirmationFingerprint,
  confirmTtlSeconds,
  issueConfirmation,
  verifyConfirmation,
  type PendingAction,
} from "./confirm.ts"
import { executeCustomer, executeQuote, proposeCustomer, proposeQuote } from "./quoteActions.ts"
import { stripCostFields } from "./quoteApi.ts"

export type Row = Record<string, unknown>

export type ActionContext = {
  db: SupabaseClient
  role: string
  scope: "standard" | "admin"
  departments: string[]
  keyId: string
  keyName: string
  memberEmail: string
  memberId: string
  now: () => Date
  /** Test key or X-Shortcuts-Test header: writes go to the Shortcuts sandbox only. */
  testMode?: boolean
}

/** The only writes a test-mode request may make (into the sandbox). */
export const TEST_MODE_ACTIONS = new Set(["create_customer", "create_quote"])

type Question = { field: string; ask: string }
type LineIn = { description: string; quantity: number; unit_price: number; discount_percent?: number }

type ActionDef = {
  name: string
  title: string
  description: string
  irreversible: boolean
  /** standard = any live Shortcuts key; admin = admin-scope + departments */
  access: "standard" | "sales" | "finance" | "operations"
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_BASE = "https://redreach-repo.github.io/RRCentral"

export const ACTION_CATALOG: ActionDef[] = [
  {
    name: "create_customer",
    title: "Create customer",
    description:
      "Add a bill-to customer (name, company, phone, email). Looks up email and phone first and returns the existing customer instead of a duplicate.",
    irreversible: false,
    access: "sales",
  },
  {
    name: "create_lead",
    title: "Create lead",
    description: "Add a company CRM or AI CRM lead (never CTRM). Requires confirmation.",
    irreversible: false,
    access: "standard",
  },
  {
    name: "add_timeline_note",
    title: "Add timeline note",
    description: "Add a note on an account. Requires confirmation.",
    irreversible: false,
    access: "standard",
  },
  {
    name: "create_follow_up",
    title: "Create follow-up",
    description: "Set a follow-up date on a company CRM deal. Requires confirmation.",
    irreversible: false,
    access: "standard",
  },
  {
    name: "create_quote",
    title: "Create draft quotation",
    description:
      "Create a Draft quote for a customer: item_description, quantity, unit_rate, vat_excluded (or items[]). finalize:true also issues the RR number. Admin sales/finance key.",
    irreversible: false,
    access: "sales",
  },
  {
    name: "finalize_quote",
    title: "Finalize quotation",
    description: "Issue RR-XX-… number. Irreversible edit lock. Always confirm with Alfred.",
    irreversible: true,
    access: "sales",
  },
  {
    name: "mark_quote_sent",
    title: "Mark quote sent",
    description: "Status Sent only — does not email. Always confirm.",
    irreversible: true,
    access: "sales",
  },
  {
    name: "convert_quote_to_invoice",
    title: "Convert quote to invoice",
    description: "Create locked invoice from finalized quote. Always confirm.",
    irreversible: true,
    access: "finance",
  },
  {
    name: "create_invoice",
    title: "Create draft invoice",
    description: "Draft invoice only (finalize is a separate confirmed step).",
    irreversible: false,
    access: "finance",
  },
  {
    name: "finalize_invoice",
    title: "Finalize invoice",
    description: "Issue RR number and lock. Always confirm.",
    irreversible: true,
    access: "finance",
  },
  {
    name: "record_payment",
    title: "Record payment",
    description: "Money in — irreversible without reverse_payment. Always confirm.",
    irreversible: true,
    access: "finance",
  },
  {
    name: "update_quote",
    title: "Update draft quotation",
    description: "Edit a Draft quote only (lines/header). Finalized quotes refused.",
    irreversible: false,
    access: "sales",
  },
  {
    name: "update_invoice",
    title: "Update draft invoice",
    description: "Edit a Draft invoice only. Sent invoices need create_credit_note.",
    irreversible: false,
    access: "finance",
  },
  {
    name: "create_credit_note",
    title: "Create credit note",
    description:
      "Issues a credit note immediately (HighMast has no credit-note draft). Irreversible money correction — confirm carefully.",
    irreversible: true,
    access: "finance",
  },
  {
    name: "create_delivery_note",
    title: "Create delivery note draft",
    description:
      "Draft DN from a finalized quote (qty only, prices zeroed). Number issued only on finalize_delivery_note.",
    irreversible: false,
    access: "operations",
  },
  {
    name: "finalize_delivery_note",
    title: "Finalize delivery note",
    description: "Allocate DN-XX-… number and set status Issued. Confirm before numbering.",
    irreversible: true,
    access: "operations",
  },
]

function deptOk(ctx: ActionContext, need: ActionDef["access"]): boolean {
  if (need === "standard") return true
  if (ctx.scope !== "admin") return false
  const d = ctx.departments || []
  if (d.includes("admin")) return true
  if (need === "sales") return d.includes("sales") || d.includes("finance")
  if (need === "finance") return d.includes("finance")
  if (need === "operations") return d.includes("operations") || d.includes("sales")
  return false
}

function defOf(name: string): ActionDef | undefined {
  return ACTION_CATALOG.find((a) => a.name === name)
}

function str(v: unknown): string {
  return String(v ?? "").trim()
}

function num(v: unknown): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function isoDay(d: Date): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10)
}

function divisionVertical(code: string): string {
  const c = String(code || "01").padStart(2, "0")
  return RR_DIVISIONS.find((d) => d.code === c)?.brand || "RR Threads"
}

function vatRate(percent: unknown): number {
  const p = percent == null || percent === "" ? 5 : Number(percent)
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error("vat_percent must be between 0 and 100")
  return Math.round(p * 1000) / 100000
}

function highmastUrl(path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`
  return `${APP_BASE}${p}`
}

function rpcError(err: { message?: string } | null, what: string): never {
  throw new Error(err?.message || `Could not ${what}`)
}

async function rpc(db: SupabaseClient, fn: string, args: Row, what: string): Promise<Row> {
  const res = await db.rpc(fn, args)
  if (res.error) rpcError(res.error, what)
  return (res.data || {}) as Row
}

function parseLines(raw: unknown): { ok: true; lines: LineIn[] } | { ok: false; ask: string } {
  if (!Array.isArray(raw) || raw.length < 1) {
    return { ok: false, ask: "What line items? Give description, quantity, and unit price for each." }
  }
  const lines: LineIn[] = []
  for (const row of raw) {
    const r = (row || {}) as Row
    const description = str(r.description)
    const quantity = num(r.quantity)
    const unit_price = num(r.unit_price)
    if (!description || quantity == null || quantity <= 0 || unit_price == null || unit_price < 0) {
      return { ok: false, ask: "Each line needs description, positive quantity, and unit_price (before VAT)." }
    }
    const line: LineIn = { description, quantity, unit_price }
    const disc = num(r.discount_percent)
    if (disc != null) line.discount_percent = disc
    lines.push(line)
  }
  return { ok: true, lines }
}

function moneyPreview(lines: LineIn[], vatPercent = 5): { ex_vat: number; vat: number; total: number; currency: string } {
  let ex = 0
  for (const l of lines) {
    const disc = l.discount_percent != null ? 1 - l.discount_percent / 100 : 1
    ex += l.quantity * l.unit_price * disc
  }
  const rate = vatRate(vatPercent)
  const vat = Math.round(ex * rate * 100) / 100
  const exR = Math.round(ex * 100) / 100
  return { ex_vat: exR, vat, total: Math.round((exR + vat) * 100) / 100, currency: "AED" }
}

type ProposeOk = {
  needs_confirmation: true
  needs_input: false
  action: string
  irreversible: boolean
  summary: string
  speak: string
  preview: Row
  confirmation_id: string
  expires_at: string
  expires_in_seconds: number
  next: string
  test_mode: boolean
}

type ProposeInput = {
  needs_confirmation: false
  needs_input: true
  action: string
  questions: Question[]
  speak: string
  next: string
}

export type ProposeResult =
  | ProposeOk
  | ProposeInput
  | { existing: Row }
  | { error: string; message: string; status: number }

export function listActions(ctx: ActionContext): Row {
  return {
    confirmation_required: true,
    confirm_ttl_seconds: confirmTtlSeconds(),
    note: "Every write is propose → Siri asks Alfred → POST /actions/confirm. Nothing irreversible runs without that yes.",
    exclusions: ["ctrm_next", "worship_church", "personal_brand_default", "auto_email", "auto_whatsapp"],
    actions: ACTION_CATALOG.map((a) => ({
      ...a,
      allowed_for_this_key: deptOk(ctx, a.access),
    })),
  }
}

async function buildPropose(
  ctx: ActionContext,
  action: string,
  params: Record<string, unknown>,
  secret: string,
): Promise<ProposeResult> {
  const def = defOf(action)
  if (!def) {
    return { error: "unknown_action", message: `Unknown action "${action}". GET /actions for the list.`, status: 404 }
  }
  if (!deptOk(ctx, def.access)) {
    const need =
      def.access === "standard"
        ? "a live AI connector key"
        : `an admin-scope AI connector key with the ${def.access} department (or admin)`
    return {
      error: "forbidden",
      message: `Action "${action}" needs ${need}. Mint a separate write key in Admin → AI connector; do not reuse a viewer read key.`,
      status: 403,
    }
  }
  if (ctx.testMode && !TEST_MODE_ACTIONS.has(action)) {
    return {
      error: "not_in_test_mode",
      message: `Test mode only tries create_customer and create_quote. "${action}" is refused so nothing live changes.`,
      status: 400,
    }
  }

  const questions: Question[] = []
  let summary = ""
  let preview: Row = {}
  let normalized: Record<string, unknown> = { ...params }
  let irreversible = def.irreversible

  if (action === "create_customer") {
    const r = await proposeCustomer(ctx, params)
    if ("existing" in r) return r
    questions.push(...r.questions)
    summary = r.summary
    preview = r.preview
    normalized = r.normalized
  } else if (action === "create_quote") {
    const r = await proposeQuote(ctx, params)
    questions.push(...r.questions)
    summary = r.summary
    preview = r.preview
    normalized = r.normalized
    irreversible = r.irreversible
  } else if (action === "create_lead") {
    const company = str(params.company)
    if (!company) questions.push({ field: "company", ask: "Which company name should I add as a lead?" })
    let pipeline = str(params.pipeline) || "company"
    if (pipeline === "ctrm_next") {
      return { error: "excluded", message: "CTRM Next leads are excluded from Apple Shortcuts.", status: 400 }
    }
    if (!(SHORTCUT_PIPELINES as readonly string[]).includes(pipeline)) {
      questions.push({ field: "pipeline", ask: "Use pipeline company or ai_crm (not ctrm_next)." })
      pipeline = ""
    }
    normalized.pipeline = pipeline || "company"
    summary = `Create ${normalized.pipeline} lead for ${company || "(company?)"}`
    preview = {
      company: company || null,
      contact_name: str(params.contact_name) || null,
      email: str(params.email) || null,
      phone: str(params.phone) || null,
      pipeline: normalized.pipeline,
      source: str(params.source) || "Apple Shortcuts",
    }
  } else if (action === "add_timeline_note") {
    const accountId = str(params.account_id)
    const text = str(params.text)
    if (!accountId || !UUID_RE.test(accountId)) {
      questions.push({ field: "account_id", ask: "Which customer account_id should get this note? Look up with GET /customers first." })
    }
    if (!text) questions.push({ field: "text", ask: "What should the timeline note say?" })
    summary = `Add note on account ${accountId || "?"} — "${text.slice(0, 80)}${text.length > 80 ? "…" : ""}"`
    preview = { account_id: accountId || null, text: text || null }
  } else if (action === "create_follow_up") {
    const dealId = str(params.deal_id)
    const date = str(params.follow_up_date)
    const nextAction = str(params.next_action) || "Follow up"
    if (!dealId || !UUID_RE.test(dealId)) {
      questions.push({ field: "deal_id", ask: "Which company CRM deal_id should I set a follow-up on?" })
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      questions.push({ field: "follow_up_date", ask: "What follow-up date? Use YYYY-MM-DD." })
    }
    summary = `Set follow-up ${date || "?"} on deal ${dealId || "?"} (${nextAction})`
    preview = { deal_id: dealId || null, follow_up_date: date || null, next_action: nextAction }
  } else if (action === "create_invoice") {
    const client = str(params.client)
    const accountId = str(params.account_id)
    if (!client && !accountId) {
      questions.push({ field: "client", ask: "Which client name or account_id is this for?" })
    }
    if (accountId && !UUID_RE.test(accountId)) {
      questions.push({ field: "account_id", ask: "account_id must be a UUID from GET /customers." })
    }
    const linesParsed = parseLines(params.lines)
    if (!linesParsed.ok) questions.push({ field: "lines", ask: linesParsed.ask })
    const division = str(params.division_code) || "01"
    if (!RR_DIVISIONS.some((d) => d.code === division.padStart(2, "0"))) {
      questions.push({ field: "division_code", ask: "Which division code? 01 Threads … 06 Trading." })
    }
    const lines = linesParsed.ok ? linesParsed.lines : []
    const totals = lines.length ? moneyPreview(lines, num(params.vat_percent) ?? 5) : null
    normalized.division_code = division.padStart(2, "0")
    normalized.currency = str(params.currency) || "AED"
    if (linesParsed.ok) normalized.lines = lines
    summary = `Create DRAFT invoice for ${client || accountId || "?"} — ${totals ? `${totals.total} ${totals.currency} incl. VAT` : "lines pending"}`
    preview = {
      client: client || null,
      account_id: accountId || null,
      division_code: normalized.division_code,
      currency: normalized.currency,
      lines: linesParsed.ok ? lines : null,
      estimated_totals: totals,
      note: "Draft only until you confirm a separate finalize action.",
    }
  } else if (action === "finalize_quote" || action === "mark_quote_sent") {
    const quoteId = str(params.quote_id)
    if (!quoteId || !UUID_RE.test(quoteId)) {
      questions.push({ field: "quote_id", ask: "Which quote_id should I finalize or mark sent?" })
    }
    summary =
      action === "finalize_quote"
        ? `FINALIZE quote ${quoteId || "?"} — issues RR number and locks editing`
        : `Mark quote ${quoteId || "?"} as Sent (no email will be sent)`
    preview = { quote_id: quoteId || null, irreversible: true }
  } else if (action === "convert_quote_to_invoice") {
    const quoteId = str(params.quote_id)
    if (!quoteId || !UUID_RE.test(quoteId)) {
      questions.push({ field: "quote_id", ask: "Which finalized quote_id should become an invoice?" })
    }
    const percent = num(params.percent) ?? 100
    if (percent < 1 || percent > 100) questions.push({ field: "percent", ask: "Deposit percent must be 1–100 (default 100)." })
    normalized.percent = percent
    summary = `Convert quote ${quoteId || "?"} to invoice at ${percent}% — locks the invoice`
    preview = { quote_id: quoteId || null, percent, irreversible: true }
  } else if (action === "finalize_invoice") {
    const invoiceId = str(params.invoice_id)
    if (!invoiceId || !UUID_RE.test(invoiceId)) {
      questions.push({ field: "invoice_id", ask: "Which draft invoice_id should I finalize?" })
    }
    summary = `FINALIZE invoice ${invoiceId || "?"} — issues RR number and locks it`
    preview = { invoice_id: invoiceId || null, irreversible: true }
  } else if (action === "record_payment") {
    const invoiceId = str(params.invoice_id)
    const amount = num(params.amount)
    const method = str(params.method)
    if (!invoiceId || !UUID_RE.test(invoiceId)) {
      questions.push({ field: "invoice_id", ask: "Which invoice_id received the payment?" })
    }
    if (amount == null || amount <= 0) {
      questions.push({ field: "amount", ask: "How much was paid? (positive number)" })
    }
    if (!method) questions.push({ field: "method", ask: "Payment method? e.g. Bank transfer, Cash, Card." })
    summary = `RECORD PAYMENT ${amount ?? "?"} via ${method || "?"} on invoice ${invoiceId || "?"} — cannot be edited later`
    preview = {
      invoice_id: invoiceId || null,
      amount: amount,
      method: method || null,
      date: str(params.date) || isoDay(ctx.now()),
      reference: str(params.reference) || null,
      irreversible: true,
    }
  } else if (action === "update_quote") {
    const quoteId = str(params.quote_id)
    if (!quoteId || !UUID_RE.test(quoteId)) {
      questions.push({ field: "quote_id", ask: "Which draft quote_id should I update?" })
    }
    if (params.lines !== undefined) {
      const linesParsed = parseLines(params.lines)
      if (!linesParsed.ok) questions.push({ field: "lines", ask: linesParsed.ask })
      else normalized.lines = linesParsed.lines
    }
    summary = `Update DRAFT quote ${quoteId || "?"}`
    preview = { quote_id: quoteId || null, lines: normalized.lines ?? "(unchanged)", note: "Only Draft quotes can change." }
  } else if (action === "update_invoice") {
    const invoiceId = str(params.invoice_id)
    if (!invoiceId || !UUID_RE.test(invoiceId)) {
      questions.push({ field: "invoice_id", ask: "Which draft invoice_id should I update?" })
    }
    if (params.lines !== undefined) {
      const linesParsed = parseLines(params.lines)
      if (!linesParsed.ok) questions.push({ field: "lines", ask: linesParsed.ask })
      else normalized.lines = linesParsed.lines
    }
    summary = `Update DRAFT invoice ${invoiceId || "?"}`
    preview = { invoice_id: invoiceId || null, lines: normalized.lines ?? "(unchanged)" }
  } else if (action === "create_credit_note") {
    const invoiceId = str(params.invoice_id)
    const amount = num(params.amount)
    const reason = str(params.reason)
    if (!invoiceId || !UUID_RE.test(invoiceId)) {
      questions.push({ field: "invoice_id", ask: "Which sent invoice_id should get a credit note?" })
    }
    if (amount == null || amount <= 0) {
      questions.push({ field: "amount", ask: "Credit amount including VAT?" })
    }
    if (reason.length < 3) {
      questions.push({ field: "reason", ask: "Why is this credit note being issued?" })
    }
    summary = `CREATE CREDIT NOTE ${amount ?? "?"} on invoice ${invoiceId || "?"} — issued immediately (no draft in HighMast)`
    preview = {
      invoice_id: invoiceId || null,
      amount,
      reason: reason || null,
      architecture_note: "rr_mcp_credit_note creates the credit note in one step; there is no separate draft stage.",
      irreversible: true,
    }
  } else if (action === "create_delivery_note") {
    const quoteId = str(params.quote_id)
    if (!quoteId || !UUID_RE.test(quoteId)) {
      questions.push({ field: "quote_id", ask: "Which finalized quote_id should I copy into a delivery note draft?" })
    }
    summary = `Create DRAFT delivery note from quote ${quoteId || "?"} (qty only; number later)`
    preview = {
      quote_id: quoteId || null,
      ship_to: str(params.ship_to) || null,
      note: "Draft status, empty DN number until finalize_delivery_note. Prices are always zero on delivery notes.",
    }
  } else if (action === "finalize_delivery_note") {
    const dnId = str(params.delivery_note_id)
    if (!dnId || !UUID_RE.test(dnId)) {
      questions.push({ field: "delivery_note_id", ask: "Which delivery_note_id should I finalize (issue DN number)?" })
    }
    summary = `FINALIZE delivery note ${dnId || "?"} — allocates DN number and sets Issued`
    preview = { delivery_note_id: dnId || null, irreversible: true }
  } else {
    return { error: "unknown_action", message: `Unhandled action "${action}".`, status: 404 }
  }

  if (questions.length) {
    const speak = `I need a bit more before I can do that. ${questions.map((q) => q.ask).join(" ")}`
    return {
      needs_confirmation: false,
      needs_input: true,
      action,
      questions,
      speak,
      next: "Answer the questions, then POST /actions/propose again with the missing fields.",
    }
  }

  // Optional: reject excluded account types when account_id present
  const accountId = str(normalized.account_id || params.account_id)
  if (accountId && UUID_RE.test(accountId)) {
    const acc = await ctx.db.from("accounts").select("id, name, type").eq("id", accountId).maybeSingle()
    if (acc.data) {
      const type = str((acc.data as Row).type)
      if (!isAllowedAccountType(type)) {
        return {
          error: "excluded",
          message: "That account is outside Red Reach Shortcuts scope (CTRM / WorshipHub / personal brand).",
          status: 400,
        }
      }
      if (!str(normalized.client) && action.startsWith("create_")) {
        normalized.client = str((acc.data as Row).name)
      }
    }
  }

  const pending: PendingAction = {
    action,
    params: normalized,
    keyId: ctx.keyId,
    summary,
    irreversible,
    test_mode: !!ctx.testMode,
  }
  const issued = await issueConfirmation(pending, secret)
  if (ctx.testMode) summary = `TEST MODE, nothing live changes. ${summary}`
  const speak = irreversible
    ? `This cannot be undone easily. ${summary}. Do you want me to go ahead?`
    : `${summary}. Shall I proceed?`

  return {
    needs_confirmation: true,
    needs_input: false,
    action,
    irreversible,
    summary,
    speak,
    preview,
    test_mode: !!ctx.testMode,
    confirmation_id: issued.confirmation_id,
    expires_at: issued.expires_at,
    expires_in_seconds: issued.expires_in_seconds,
    next: "Ask Alfred to confirm. If yes, POST /actions/confirm with confirmation_id and confirm:true within three minutes. If no, discard the token.",
  }
}

export async function proposeAction(
  ctx: ActionContext,
  body: Row,
  secret: string,
): Promise<{ status: number; body: Row }> {
  const action = str(body.action)
  if (!action) {
    return {
      status: 400,
      body: { error: "missing_action", message: "Body must include action (see GET /actions)." },
    }
  }
  // Cost price never leaves the Shortcut's approval screen: drop it before anything else.
  const { clean, dropped } = stripCostFields(body)
  body = clean
  const params = (body.params && typeof body.params === "object" && !Array.isArray(body.params)
    ? body.params
    : {}) as Record<string, unknown>
  // Allow top-level fields as params for Shortcut simplicity
  for (const [k, v] of Object.entries(body)) {
    if (k === "action" || k === "params" || k === "confirmation_id" || k === "confirm") continue
    if (params[k] === undefined) params[k] = v
  }

  const result = await buildPropose(ctx, action, params, secret)
  if ("error" in result) {
    return { status: result.status, body: { error: result.error, message: result.message } }
  }
  const out: Row = "existing" in result ? result.existing : result
  if (dropped.length) {
    out.ignored_fields = dropped
    out.ignored_note = "Cost fields are never sent to or stored by HighMast. Keep them in the Shortcut only."
  }
  return { status: 200, body: out }
}

async function claimConfirmation(ctx: ActionContext, jti: string, action: string): Promise<Row> {
  const res = await ctx.db.rpc("rr_shortcuts_claim_confirmation", {
    p_confirmation_id: jti,
    p_action: action,
  })
  if (res.error) {
    // Migration not applied yet — fail closed for irreversible money/docs, allow soft CRM in tests
    if (/Could not find the function|schema cache|does not exist/i.test(res.error.message || "")) {
      return { ok: true, replay: false, migration_missing: true }
    }
    throw new Error(res.error.message || "Could not claim confirmation")
  }
  return (res.data || {}) as Row
}

async function completeConfirmation(
  ctx: ActionContext,
  jti: string,
  ok: boolean,
  result: Row,
  error = "",
): Promise<void> {
  try {
    await ctx.db.rpc("rr_shortcuts_complete_confirmation", {
      p_confirmation_id: jti,
      p_ok: ok,
      p_result: result,
      p_error: error.slice(0, 500),
    })
  } catch {
    // best-effort when migration missing
  }
}

async function executeAction(ctx: ActionContext, action: string, params: Record<string, unknown>): Promise<Row> {
  if (action === "create_customer") return executeCustomer(ctx, params)
  if (action === "create_quote") {
    return executeQuote(ctx, params, (fn, args, what) => rpc(ctx.db, fn, args, what))
  }
  // Belt and braces: nothing else runs in test mode (propose already refuses it).
  if (ctx.testMode) throw new Error(`"${action}" is not available in test mode.`)
  if (action === "create_lead") {
    const company = str(params.company)
    const pipeline = str(params.pipeline) || "company"
    if (pipeline === "ctrm_next") throw new Error("CTRM Next is excluded.")
    const contactName = str(params.contact_name)
    const email = str(params.email).toLowerCase()
    const phone = str(params.phone)
    const today = isoDay(ctx.now())
    const stamp = ctx.now().toISOString()
    const note = [
      str(params.source) ? `Source: ${str(params.source)}` : "Source: Apple Shortcuts",
      str(params.notes),
      `(via ${ctx.keyName})`,
    ]
      .filter(Boolean)
      .join("\n")

    if (pipeline === "company") {
      const res = await ctx.db
        .from("crm")
        .insert({
          company_name: company,
          primary_contact: contactName,
          email_phone: email,
          mobile_number: phone,
          notes: note,
          follow_up_date: today,
          next_action: "Call",
          pipeline_stage: "Lead",
          created_by: ctx.memberEmail,
          updated_by: ctx.memberEmail,
          created_at: stamp,
          updated_at: stamp,
        })
        .select("id")
        .single()
      if (res.error) throw new Error(res.error.message)
      const id = (res.data as { id: string }).id
      return {
        created: true,
        pipeline,
        crm_id: id,
        deal_id: id,
        highmast_url: highmastUrl(`/crm`),
      }
    }

    // ai_crm
    const type = "ai_crm_client"
    const refsRes = await ctx.db.from("accounts").select("reference").eq("type", type).limit(5000)
    const refs = ((refsRes.data || []) as { reference: string }[]).map((r) => r.reference)
    const year = String(ctx.now().getUTCFullYear()).slice(2)
    let n = 1
    for (const r of refs) {
      const m = String(r).match(/(\d+)$/)
      if (m) n = Math.max(n, Number(m[1]) + 1)
    }
    const reference = `AI-${year}${String(n).padStart(4, "0")}`
    const acc = await ctx.db
      .from("accounts")
      .insert({
        type,
        name: company,
        reference,
        status: "prospect",
        source: str(params.source) || "Apple Shortcuts",
        notes: note,
        created_by: ctx.memberEmail,
      })
      .select("id")
      .single()
    if (acc.error) throw new Error(acc.error.message)
    const accountId = (acc.data as { id: string }).id
    const deal = await ctx.db
      .from("sales_deals")
      .insert({
        account_id: accountId,
        stage: "lead",
        source: str(params.source) || "Apple Shortcuts",
        next_action: "Call the new lead",
        next_action_date: today,
        notes: note,
        created_by: ctx.memberEmail,
      })
      .select("id")
      .single()
    if (deal.error) throw new Error(deal.error.message)
    return {
      created: true,
      pipeline,
      account_id: accountId,
      reference,
      deal_id: (deal.data as { id: string }).id,
      highmast_url: highmastUrl(`/accounts/${accountId}`),
    }
  }

  if (action === "add_timeline_note") {
    const accountId = str(params.account_id)
    const text = `${str(params.text)}\n(via ${ctx.keyName})`
    const acc = await ctx.db.from("accounts").select("id, type").eq("id", accountId).maybeSingle()
    if (!acc.data) throw new Error("No account with that id is visible to this key.")
    if (!isAllowedAccountType(str((acc.data as Row).type))) {
      throw new Error("That account is excluded from Shortcuts.")
    }
    const ins = await ctx.db
      .from("account_activities")
      .insert({
        account_id: accountId,
        kind: "note",
        body: text.slice(0, 8000),
        user_id: ctx.memberId,
        user_email: ctx.memberEmail,
      })
      .select("id")
      .single()
    if (ins.error) throw new Error(ins.error.message)
    return {
      added: true,
      note_id: (ins.data as { id: string }).id,
      account_id: accountId,
      highmast_url: highmastUrl(`/accounts/${accountId}`),
    }
  }

  if (action === "create_follow_up") {
    const dealId = str(params.deal_id)
    const date = str(params.follow_up_date)
    const nextAction = str(params.next_action) || "Follow up"
    const upd = await ctx.db
      .from("crm")
      .update({
        follow_up_date: date,
        next_action: nextAction,
        updated_by: ctx.memberEmail,
        updated_at: ctx.now().toISOString(),
      })
      .eq("id", dealId)
      .select("id, company_name, follow_up_date, next_action")
      .maybeSingle()
    if (upd.error) throw new Error(upd.error.message)
    if (!upd.data) throw new Error("No company CRM deal with that id is visible to this key.")
    return { updated: true, deal: upd.data, highmast_url: highmastUrl(`/crm`) }
  }

  if (action === "finalize_quote") {
    const q = await rpc(
      ctx.db,
      "rr_mcp_quote_finalize",
      { p_id: str(params.quote_id), p_prefix: "RR", p_args: { source: "apple-shortcuts" } },
      "finalize the quote",
    )
    return {
      finalized: true,
      quote_id: q.id,
      quote_number: q.reference_number,
      total: q.amount,
      currency: q.quotation_currency || q.currency,
      highmast_url: highmastUrl(`/quotations`),
    }
  }

  if (action === "mark_quote_sent") {
    const q = await rpc(
      ctx.db,
      "rr_mcp_quote_mark_sent",
      { p_id: str(params.quote_id), p_args: { source: "apple-shortcuts" } },
      "mark the quote sent",
    )
    return {
      sent: true,
      quote_id: q.id,
      quote_number: q.reference_number,
      note: "Status only — nothing was emailed.",
      highmast_url: highmastUrl(`/quotations`),
    }
  }

  if (action === "convert_quote_to_invoice") {
    const res = await rpc(
      ctx.db,
      "rr_mcp_quote_to_invoice",
      {
        p_id: str(params.quote_id),
        p_percent: num(params.percent) ?? 100,
        p_args: { source: "apple-shortcuts" },
      },
      "convert the quote",
    )
    const inv = (res.invoice || {}) as Row
    return {
      created: true,
      invoice_id: inv.id,
      invoice_number: inv.reference_number,
      status: inv.status,
      totals: res.totals,
      highmast_url: highmastUrl(`/invoices`),
    }
  }

  if (action === "create_invoice") {
    const h: Row = {
      client: str(params.client) || undefined,
      account_id: str(params.account_id) || undefined,
      currency: str(params.currency) || "AED",
      division_code: str(params.division_code) || "01",
      notes: str(params.notes) || undefined,
      payment_terms: str(params.payment_terms) || undefined,
    }
    h.vertical = divisionVertical(String(h.division_code))
    if (!h.client && h.account_id) {
      const acc = await ctx.db.from("accounts").select("name").eq("id", String(h.account_id)).maybeSingle()
      h.client = str((acc.data as Row | null)?.name)
    }
    if (!h.client) throw new Error("Give client or account_id.")
    const res = await rpc(
      ctx.db,
      "rr_mcp_invoice_save",
      {
        p_id: null,
        p_header: h,
        p_lines: params.lines,
        p_vat_rate: vatRate(params.vat_percent),
        p_finalize: false,
        p_args: { source: "apple-shortcuts" },
      },
      "create the invoice",
    )
    const inv = (res.invoice || {}) as Row
    return {
      created: true,
      invoice_id: inv.id,
      invoice_number: inv.reference_number,
      status: inv.status,
      totals: res.totals,
      highmast_url: highmastUrl(`/invoices`),
      next: "Draft only. Propose finalize_invoice and confirm when Alfred is ready.",
    }
  }

  if (action === "finalize_invoice") {
    const res = await rpc(
      ctx.db,
      "rr_mcp_invoice_save",
      {
        p_id: str(params.invoice_id),
        p_header: {},
        p_lines: null,
        p_vat_rate: vatRate(params.vat_percent),
        p_finalize: true,
        p_args: { source: "apple-shortcuts" },
      },
      "finalize the invoice",
    )
    const inv = (res.invoice || {}) as Row
    return {
      finalized: true,
      invoice_id: inv.id,
      invoice_number: inv.reference_number,
      status: inv.status,
      totals: res.totals,
      highmast_url: highmastUrl(`/invoices`),
    }
  }

  if (action === "record_payment") {
    const res = await rpc(
      ctx.db,
      "rr_mcp_record_payment",
      {
        p_invoice_id: str(params.invoice_id),
        p_amount: num(params.amount),
        p_date: str(params.date) || null,
        p_method: str(params.method),
        p_reference: str(params.reference),
        p_notes: str(params.notes),
        p_args: { source: "apple-shortcuts" },
      },
      "record the payment",
    )
    return {
      ...(res as Row),
      highmast_url: highmastUrl(`/invoices`),
      note: "Payment recorded. Use HighMast reverse_payment only if this was a mistake.",
    }
  }

  if (action === "update_quote") {
    const h: Row = {}
    for (const k of [
      "client",
      "account_id",
      "currency",
      "notes",
      "payment_terms",
      "delivery_terms",
      "valid_until",
      "contact_name",
      "contact_email",
      "contact_phone",
      "division_code",
    ]) {
      if (params[k] !== undefined) h[k] = params[k]
    }
    if (h.division_code) h.vertical = divisionVertical(String(h.division_code))
    const res = await rpc(
      ctx.db,
      "rr_mcp_quote_save",
      {
        p_id: str(params.quote_id),
        p_header: h,
        p_lines: params.lines ?? null,
        p_vat_rate: vatRate(params.vat_percent),
        p_args: { source: "apple-shortcuts" },
      },
      "update the quote",
    )
    const q = (res.quote || {}) as Row
    return { updated: true, quote_id: q.id, status: q.status, totals: res.totals, highmast_url: highmastUrl(`/quotations`) }
  }

  if (action === "update_invoice") {
    const h: Row = {}
    for (const k of ["client", "account_id", "currency", "notes", "payment_terms", "division_code"]) {
      if (params[k] !== undefined) h[k] = params[k]
    }
    if (h.division_code) h.vertical = divisionVertical(String(h.division_code))
    const res = await rpc(
      ctx.db,
      "rr_mcp_invoice_save",
      {
        p_id: str(params.invoice_id),
        p_header: h,
        p_lines: params.lines ?? null,
        p_vat_rate: vatRate(params.vat_percent),
        p_finalize: false,
        p_args: { source: "apple-shortcuts" },
      },
      "update the invoice",
    )
    const inv = (res.invoice || {}) as Row
    return {
      updated: true,
      invoice_id: inv.id,
      invoice_number: inv.reference_number,
      status: inv.status,
      totals: res.totals,
      highmast_url: highmastUrl(`/invoices`),
    }
  }

  if (action === "create_credit_note") {
    const res = await rpc(
      ctx.db,
      "rr_mcp_credit_note",
      {
        p_invoice_id: str(params.invoice_id),
        p_amount: num(params.amount),
        p_reason: str(params.reason),
        p_args: { source: "apple-shortcuts" },
      },
      "create the credit note",
    )
    return { ...(res as Row), highmast_url: highmastUrl(`/invoices`), note: "Credit note issued immediately — no draft stage in HighMast." }
  }

  if (action === "create_delivery_note") {
    const quoteId = str(params.quote_id)
    const qRes = await ctx.db.from("quotations").select("*").eq("id", quoteId).maybeSingle()
    if (qRes.error) throw new Error(qRes.error.message)
    const quote = qRes.data as Row | null
    if (!quote) throw new Error("No quotation with that id is visible to this key.")
    const status = str(quote.status).toLowerCase()
    const ref = str(quote.reference_number)
    if (!ref || status === "draft" || status === "superseded") {
      throw new Error("Finalize the quotation before creating a delivery note.")
    }
    // Prefer quote_id lines, then reference
    let lines: Row[] = []
    for (const key of [str(quote.quote_id), ref, quoteId]) {
      if (!key) continue
      const lr = await ctx.db.from("line_items").select("*").eq("doc_type", "Quote").eq("reference", key).order("line_no")
      if (!lr.error && lr.data?.length) {
        lines = lr.data as Row[]
        break
      }
    }
    if (!lines.length && str(quote.description)) {
      lines = [{ description: str(quote.description), quantity: 1, qty: 1, unit_price: 0 }]
    }
    if (!lines.length) throw new Error("This quotation has no line items to copy onto a delivery note.")

    const today = isoDay(ctx.now())
    const stamp = ctx.now().toISOString()
    const id = crypto.randomUUID()
    let shipTo = str(params.ship_to)
    if (!shipTo && str(quote.client)) {
      const cl = await ctx.db.from("clients").select("address").ilike("company_name", str(quote.client)).limit(1)
      shipTo = str(((cl.data as Row[]) || [])[0]?.address)
    }
    const ins = await ctx.db
      .from("delivery_notes")
      .insert({
        id,
        client: quote.client,
        vertical: quote.vertical || divisionVertical(str(quote.division_code) || "01"),
        division_code: str(quote.division_code) || "01",
        reference_number: "",
        date: today,
        delivery_date: today,
        description: quote.description || "",
        quote_ref: ref,
        quote_id: quote.quote_id || null,
        status: "Draft",
        delivery_terms: quote.delivery_terms || "",
        ship_to: shipTo,
        notes: quote.notes || "",
        created_by: ctx.memberEmail,
        updated_by: ctx.memberEmail,
        created_at: stamp,
        updated_at: stamp,
      })
      .select("*")
      .single()
    if (ins.error) throw new Error(ins.error.message)

    // Lines use a temporary draft reference until finalize assigns DN-…
    const draftRef = `DN-DRAFT-${id.slice(0, 8)}`
    const lineRows = lines.map((l, i) => ({
      doc_type: "DeliveryNote",
      reference: draftRef,
      line_no: i + 1,
      description: str(l.description),
      qty: num(l.quantity) ?? num(l.qty) ?? 1,
      unit_price: 0,
      unit_cost: 0,
    }))
    // Store draft ref on the note description tag for finalize to find lines
    await ctx.db.from("delivery_notes").update({ notes: `${str(quote.notes)}\n[shortcuts_line_ref=${draftRef}]`.trim() }).eq("id", id)
    const li = await ctx.db.from("line_items").insert(lineRows)
    if (li.error) throw new Error(li.error.message)

    return {
      created: true,
      delivery_note_id: id,
      status: "Draft",
      quote_ref: ref,
      line_count: lineRows.length,
      line_draft_ref: draftRef,
      highmast_url: highmastUrl(`/delivery-notes`),
      next: "Review the draft in HighMast or propose finalize_delivery_note to allocate a DN number.",
    }
  }

  if (action === "finalize_delivery_note") {
    const dnId = str(params.delivery_note_id)
    const dnRes = await ctx.db.from("delivery_notes").select("*").eq("id", dnId).maybeSingle()
    if (dnRes.error) throw new Error(dnRes.error.message)
    const dn = dnRes.data as Row | null
    if (!dn) throw new Error("No delivery note with that id is visible to this key.")
    let reference = str(dn.reference_number)
    const notes = str(dn.notes)
    const m = notes.match(/\[shortcuts_line_ref=([^\]]+)\]/)
    const draftRef = m?.[1] || ""

    if (!reference) {
      const alloc = await ctx.db.rpc("rr_allocate_reference", {
        p_doc_type: "delivery_note",
        p_division_code: (str(dn.division_code) || "01").padStart(2, "0"),
        p_prefix: "DN",
      })
      if (!alloc.error && alloc.data != null && String(alloc.data).trim()) {
        reference = String(alloc.data).trim()
      } else {
        // Fallback mirrors app numbering.ts client path
        const year = String(ctx.now().getUTCFullYear()).slice(2)
        const div = (str(dn.division_code) || "01").padStart(2, "0")
        const refs = await ctx.db.from("delivery_notes").select("reference_number").limit(5000)
        let n = 1
        for (const r of (refs.data as { reference_number: string }[]) || []) {
          const mm = String(r.reference_number || "").match(new RegExp(`^DN-${div}-${year}(\\d+)$`, "i"))
          if (mm) n = Math.max(n, Number(mm[1]) + 1)
        }
        reference = `DN-${div}-${year}${String(n).padStart(3, "0")}`
      }

      if (draftRef) {
        await ctx.db.from("line_items").update({ reference }).eq("doc_type", "DeliveryNote").eq("reference", draftRef)
      }
    }

    const upd = await ctx.db
      .from("delivery_notes")
      .update({
        reference_number: reference,
        status: "Issued",
        updated_by: ctx.memberEmail,
        updated_at: ctx.now().toISOString(),
        notes: notes.replace(/\n?\[shortcuts_line_ref=[^\]]+\]/, "").trim(),
      })
      .eq("id", dnId)
      .select("*")
      .single()
    if (upd.error) throw new Error(upd.error.message)
    return {
      finalized: true,
      delivery_note_id: dnId,
      delivery_note_number: reference,
      status: "Issued",
      highmast_url: highmastUrl(`/delivery-notes`),
      next: "Open in HighMast and Download PDF once if you need a Shortcuts PDF link.",
    }
  }

  throw new Error(`Unhandled action "${action}"`)
}

export async function confirmAction(
  ctx: ActionContext,
  body: Row,
  secret: string,
): Promise<{ status: number; body: Row }> {
  const confirmationId = str(body.confirmation_id)
  const confirm = body.confirm === true || str(body.confirm).toLowerCase() === "yes" || str(body.confirm).toLowerCase() === "true"
  if (!confirmationId) {
    return { status: 400, body: { error: "missing_confirmation_id", message: "Pass confirmation_id from /actions/propose." } }
  }
  if (!confirm) {
    return {
      status: 200,
      body: {
        cancelled: true,
        message: "Alfred declined. Nothing was written. Propose again if he changes his mind.",
      },
    }
  }

  const verified = await verifyConfirmation(confirmationId, ctx.keyId, secret)
  if (!verified.ok) {
    return { status: verified.status, body: { error: "invalid_confirmation", message: verified.error } }
  }

  const { claims } = verified
  if (!!claims.test_mode !== !!ctx.testMode) {
    return {
      status: 409,
      body: {
        error: "test_mode_mismatch",
        message: claims.test_mode
          ? "This was proposed in test mode. Confirm it in test mode too, or propose again."
          : "This was proposed for live records. Confirm it without test mode, or propose again in test mode.",
      },
    }
  }
  const fp = await confirmationFingerprint(confirmationId)
  const def = defOf(claims.action)

  // Fail closed if irreversible and confirmation table missing
  const claim = await claimConfirmation(ctx, claims.jti, claims.action)
  if (claim.ok === false) {
    if (claim.replay && claim.result) {
      return {
        status: 200,
        body: { replay: true, message: "This confirmation already ran. Returning the previous result.", result: claim.result },
      }
    }
    return {
      status: 409,
      body: { error: "confirmation_conflict", message: str(claim.error) || "Confirmation could not be claimed." },
    }
  }
  if (claim.migration_missing && def?.irreversible) {
    return {
      status: 503,
      body: {
        error: "not_ready",
        message:
          "Confirmation anti-replay migration is not applied yet. Apply supabase/migrations/20261354090000_shortcuts_confirmations.sql before irreversible Shortcuts writes.",
      },
    }
  }

  try {
    const result = await executeAction(ctx, claims.action, (claims.params || {}) as Record<string, unknown>)
    await completeConfirmation(ctx, claims.jti, true, result)
    return {
      status: 200,
      body: {
        confirmed: true,
        action: claims.action,
        irreversible: !!claims.irreversible,
        summary: claims.summary,
        test_mode: !!claims.test_mode,
        ...(result.quotation_id ? { quotation_id: result.quotation_id } : {}),
        ...(result.customer_id ? { customer_id: result.customer_id } : {}),
        confirmation_fingerprint: fp,
        result,
      },
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    await completeConfirmation(ctx, claims.jti, false, {}, message)
    return { status: 500, body: { error: "action_failed", message, action: claims.action } }
  }
}
