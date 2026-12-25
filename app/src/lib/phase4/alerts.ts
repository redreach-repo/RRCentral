import { moneyOrZero, sub, sumAmounts, toNumber } from '../money/index'

/**
 * Phase 4C (also used by the 4B briefing): rule-based expiry and cashflow
 * alerts and the Morning Executive Briefing. Pure: the caller loads rows with
 * the signed-in person's own session (so row level security decides what is
 * in scope) and passes them here.
 */

export type ExpiryKind = 'visa' | 'emirates_id' | 'passport' | 'labour_card' | 'trade_licence' | 'insurance' | 'contract' | 'agreement' | 'document'

export type ExpiryRow = { kind: ExpiryKind; label: string; expiresOn: string; href: string; owner?: string }
export type InvoiceRow = { id: string; reference: string; client: string; date: string; paymentTerms?: string; amount: number; paid?: number; currency?: string; status?: string; paymentStatus?: string }
export type QuoteRow = { id: string; reference: string; client: string; sentOn: string; amount: number; currency?: string }

export type AlertSeverity = 'critical' | 'warning' | 'info'
export type AlertKind = 'expiry' | 'overdue_invoice' | 'quote_waiting'

export type Alert = {
  kind: AlertKind
  severity: AlertSeverity
  title: string
  detail: string
  href: string
  /** Days left (expiry, negative when expired) or days late / waiting. */
  days: number
  bucket?: ExpiryBucket
  amount?: number
  currency?: string
}

export const EXPIRY_BUCKETS = [90, 60, 30, 7] as const
export type ExpiryBucket = (typeof EXPIRY_BUCKETS)[number] | 'expired'
export const QUOTE_WAIT_DAYS = 5

const DAY = 86400000

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10))
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10))
  return Math.round((b - a) / DAY) // money-guard: not money (days)
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * DAY)
  return d.toISOString().slice(0, 10)
}

/** The tightest 90/60/30/7-day window a date falls in, "expired", or null when more than 90 days away. */
export function expiryBucket(daysLeft: number): ExpiryBucket | null {
  if (daysLeft < 0) return 'expired'
  for (const b of [7, 30, 60, 90] as const) if (daysLeft <= b) return b
  return null
}

/** Same rule as the app: "Net 30" or "30 days" adds 30 days; anything else is due on the invoice date. */
export function termDays(terms: string | undefined): number {
  const m = String(terms || '').match(/net\s*(\d{1,3})/i) || String(terms || '').match(/(\d{1,3})\s*days?/i)
  return m ? Number(m[1]) : 0
}

const KIND_LABEL: Record<ExpiryKind, string> = {
  visa: 'Visa',
  emirates_id: 'Emirates ID',
  passport: 'Passport',
  labour_card: 'Labour card',
  trade_licence: 'Trade licence',
  insurance: 'Insurance',
  contract: 'Contract',
  agreement: 'Agreement',
  document: 'Document',
}

function money(n: number, currency = 'AED'): string {
  return `${currency} ${n.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function buildAlerts(input: { expiries?: ExpiryRow[]; invoices?: InvoiceRow[]; quotes?: QuoteRow[] }, today: string): Alert[] {
  const out: Alert[] = []
  for (const e of input.expiries || []) {
    if (!e.expiresOn) continue
    const left = daysBetween(today, e.expiresOn.slice(0, 10))
    const bucket = expiryBucket(left)
    if (bucket === null) continue
    out.push({
      kind: 'expiry',
      severity: bucket === 'expired' || bucket === 7 ? 'critical' : bucket === 30 ? 'warning' : 'info',
      title: `${KIND_LABEL[e.kind]}: ${e.label}`,
      detail: left < 0 ? `Expired ${-left} ${-left === 1 ? 'day' : 'days'} ago` : left === 0 ? 'Expires today' : `Expires in ${left} ${left === 1 ? 'day' : 'days'} (${e.expiresOn.slice(0, 10)})`,
      href: e.href,
      days: left,
      bucket,
    })
  }
  for (const inv of input.invoices || []) {
    if (/cancel|draft/i.test(inv.status || '') || /^paid$/i.test(inv.paymentStatus || '')) continue
    const balance = toNumber(sub(moneyOrZero(inv.amount, inv.currency || 'AED'), moneyOrZero(inv.paid, inv.currency || 'AED')))
    if (balance <= 0.005 || !inv.date) continue
    const due = addDaysIso(inv.date.slice(0, 10), termDays(inv.paymentTerms))
    const late = daysBetween(due, today)
    if (late <= 0) continue
    out.push({
      kind: 'overdue_invoice',
      severity: late > 30 ? 'critical' : 'warning',
      title: `Overdue: ${inv.reference || 'invoice'} (${inv.client})`,
      detail: `${money(balance, inv.currency)} owing, ${late} ${late === 1 ? 'day' : 'days'} late`,
      href: `/invoices?ref=${encodeURIComponent(inv.reference)}`,
      days: late,
      amount: balance,
      currency: inv.currency || 'AED',
    })
  }
  for (const q of input.quotes || []) {
    if (!q.sentOn) continue
    const waiting = daysBetween(q.sentOn.slice(0, 10), today)
    if (waiting <= QUOTE_WAIT_DAYS) continue
    out.push({
      kind: 'quote_waiting',
      severity: waiting > 14 ? 'warning' : 'info',
      title: `Quote waiting: ${q.reference} (${q.client})`,
      detail: `${money(Number(q.amount || 0), q.currency)}, sent ${waiting} days ago with no answer`,
      href: `/quotations?ref=${encodeURIComponent(q.reference)}`,
      days: waiting,
      amount: Number(q.amount || 0),
      currency: q.currency || 'AED',
    })
  }
  const rank: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 }
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.kind === 'expiry' ? a.days - b.days : b.days - a.days))
}

export type MorningBriefing = {
  date: string
  headline: string
  counts: { critical: number; warning: number; info: number; overdueInvoices: number; overdueAmountAed: number; quotesWaiting: number; expiring: number }
  alerts: Alert[]
  suggestedFirstAction: string
}

/** Structured briefing (the MCP tool, Telegram /briefing and the Copilot all use this shape). */
export function buildBriefing(alerts: Alert[], today: string, limit = 12): MorningBriefing {
  const counts = {
    critical: alerts.filter((a) => a.severity === 'critical').length,
    warning: alerts.filter((a) => a.severity === 'warning').length,
    info: alerts.filter((a) => a.severity === 'info').length,
    overdueInvoices: alerts.filter((a) => a.kind === 'overdue_invoice').length,
    overdueAmountAed: sumAmounts(alerts.filter((a) => a.kind === 'overdue_invoice' && (a.currency || 'AED') === 'AED').map((a) => a.amount || 0)),
    quotesWaiting: alerts.filter((a) => a.kind === 'quote_waiting').length,
    expiring: alerts.filter((a) => a.kind === 'expiry').length,
  }
  const headline = !alerts.length
    ? 'Nothing needs you this morning.'
    : `${counts.critical} urgent, ${counts.overdueInvoices} overdue ${counts.overdueInvoices === 1 ? 'invoice' : 'invoices'}, ${counts.quotesWaiting} ${counts.quotesWaiting === 1 ? 'quote' : 'quotes'} waiting, ${counts.expiring} expiring.`
  const first = alerts[0]
  return {
    date: today,
    headline,
    counts,
    alerts: alerts.slice(0, limit),
    suggestedFirstAction: first ? `Start with ${first.title.replace(/^\w+: /, '')}.` : 'Review the Sales Desk for new opportunities.',
  }
}

/** Plain-text briefing for Telegram and WhatsApp (no Markdown tables, no em dashes). */
export function briefingText(b: MorningBriefing, appUrl = ''): string {
  const lines = [`Good morning. ${b.headline}`]
  for (const a of b.alerts.slice(0, 8)) lines.push(`- ${a.title}: ${a.detail}${appUrl ? ` ${appUrl}${a.href}` : ''}`)
  lines.push(b.suggestedFirstAction)
  return lines.join('\n')
}

/** HR document type to expiry kind. */
export function hrDocKind(docType: string): ExpiryKind {
  if (docType === 'visa' || docType === 'emirates_id' || docType === 'passport' || docType === 'labour_card') return docType
  if (docType === 'health_insurance') return 'insurance'
  return 'document'
}

/** Company document category to expiry kind. */
export function companyDocKind(category: string): ExpiryKind {
  if (category === 'trade_license') return 'trade_licence'
  if (category === 'insurance') return 'insurance'
  return 'document'
}
