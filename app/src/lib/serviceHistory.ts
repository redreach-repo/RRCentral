/**
 * Service history for one nominated person (for IRCC and similar): every
 * invoice line that billed them, read from the invoices themselves so the
 * history matches the invoices exactly. Credit notes that credit their lines
 * show as negative rows. Passport numbers are never part of it.
 *
 * A line belongs to the person when it carries their id (line_items.personnel_id,
 * set when the invoice form adds the line). Older lines without an id belong to
 * them when they start with their full legal name and a comma, as
 * personLinesFor writes it ("Jane Q Doe, Growth Specialist: ...").
 */
import { isTempDocumentRef } from './documentRefs'
import { round2 } from './money'

export type HistoryInvoice = {
  id: string
  reference_number: string
  date: string | null
  client: string
  status: string
  currency?: string | null
  service_period_start?: string | null
  service_period_end?: string | null
  document_kind?: string | null
  credits_invoice_id?: string | null
}

export type HistoryLine = {
  reference: string
  line_no: number
  description: string
  qty: number
  unit_price: number
  amount: number
  vat_amount: number
  line_total: number
  /** The nominated person the line bills (null on older lines and other lines). */
  personnel_id?: string | null
}

export type HistoryPerson = { id: string; full_legal_name: string }

export type HistoryPayment = {
  invoice_ref: string
  amount: number
  created_at: string
  bank_reference?: string | null
}

export type HistoryRow = {
  ref: string
  kind: 'invoice' | 'credit_note'
  date: string
  /** For a credit note, the invoice it credits. */
  creditsRef: string
  periodStart: string
  periodEnd: string
  /** As written on the invoice line, e.g. "Growth Specialist, part-time, 20 h/week". */
  role: string
  description: string
  currency: string
  net: number
  vat: number
  total: number
  /** Payments recorded against the invoice (the whole invoice, not only this line). */
  payments: { date: string; amount: number; bank_reference: string }[]
}

const squash = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** Whether an invoice line bills this person. */
export function lineIsFor(fullLegalName: string, description: string): boolean {
  const name = squash(fullLegalName)
  if (!name) return false
  const d = squash(description)
  return d.startsWith(name) && /^[,:]/.test(d.slice(name.length))
}

/** Whether an invoice line bills this person: by id, or by name on older lines without one. */
export function lineBelongsTo(person: HistoryPerson | string, line: Pick<HistoryLine, 'description' | 'personnel_id'>): boolean {
  if (typeof person !== 'string' && line.personnel_id) return line.personnel_id === person.id
  if (line.personnel_id && typeof person === 'string') return lineIsFor(person, line.description)
  return lineIsFor(typeof person === 'string' ? person : person.full_legal_name, line.description)
}

/** The role part of the line: after "Name, " and before the first ":". */
export function roleFromLine(fullLegalName: string, description: string): string {
  const rest = description
    .trim()
    .replace(/\s+/g, ' ')
    .slice(squash(fullLegalName).length)
    .replace(/^[,:]\s*/, '')
  const colon = rest.indexOf(':')
  return colon > 0 ? rest.slice(0, colon).trim() : ''
}

const isCancelled = (s: string) => /cancel/i.test(s || '')

/**
 * The person's history rows, oldest first. Drafts (no RR number yet) and
 * cancelled invoices are left out; so are credit notes on invoices that are.
 */
export function serviceHistoryRows(
  person: HistoryPerson | string,
  invoices: HistoryInvoice[],
  lines: HistoryLine[],
  payments: HistoryPayment[],
): HistoryRow[] {
  const fullLegalName = typeof person === 'string' ? person : person.full_legal_name
  const byId = new Map(invoices.map((i) => [i.id, i]))
  const counted = (i: HistoryInvoice) => !isTempDocumentRef(i.reference_number) && !isCancelled(i.status)
  const rows: HistoryRow[] = []
  for (const inv of invoices) {
    if (!counted(inv)) continue
    const isCredit = inv.document_kind === 'credit_note'
    const orig = isCredit ? byId.get(inv.credits_invoice_id || '') : inv
    if (!orig || !counted(orig)) continue
    const mine = lines
      .filter((l) => l.reference === inv.reference_number && lineBelongsTo(person, l))
      .sort((a, b) => a.line_no - b.line_no)
    for (const l of mine) {
      rows.push({
        ref: inv.reference_number,
        kind: isCredit ? 'credit_note' : 'invoice',
        date: (inv.date || '').slice(0, 10),
        creditsRef: isCredit ? orig.reference_number : '',
        periodStart: (orig.service_period_start || '').slice(0, 10),
        periodEnd: (orig.service_period_end || '').slice(0, 10),
        // A reworded line (matched by id) may not start with the name; then no role is read from it.
        role: lineIsFor(fullLegalName, l.description) ? roleFromLine(fullLegalName, l.description) : '',
        description: l.description.trim(),
        currency: (inv.currency || orig.currency || 'AED').toUpperCase(),
        net: round2(Number(l.amount) || 0),
        vat: round2(Number(l.vat_amount) || 0),
        total: round2(Number(l.line_total) || 0),
        payments: isCredit
          ? []
          : payments
              .filter((p) => p.invoice_ref === inv.reference_number)
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
              .map((p) => ({
                date: p.created_at.slice(0, 10),
                amount: round2(Number(p.amount) || 0),
                bank_reference: (p.bank_reference || '').trim(),
              })),
      })
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref))
}

/** Totals by currency (net of credit notes). */
export function historyTotals(rows: HistoryRow[]): { currency: string; net: number; vat: number; total: number }[] {
  const m = new Map<string, { currency: string; net: number; vat: number; total: number }>()
  for (const r of rows) {
    const t = m.get(r.currency) || {
      currency: r.currency,
      net: 0,
      vat: 0,
      total: 0,
    }
    t.net = round2(t.net + r.net)
    t.vat = round2(t.vat + r.vat)
    t.total = round2(t.total + r.total)
    m.set(r.currency, t)
  }
  return [...m.values()]
}
