/**
 * Many delivery notes and many invoices on one client PO (Alfred 2026-12-21:
 * "sometimes we would not be delivering the whole qty in one shot"). For each
 * PO line: what was ordered, delivered (all delivery notes so far), invoiced
 * (all invoices so far), what is still to deliver and what was delivered but
 * not billed yet. Plus the delivery notes and invoices on the PO, so the next
 * delivery and the next invoice can be made from the PO itself.
 *
 * No SQL: delivery notes point at the PO (delivery_notes.client_po_id), their
 * lines at PO lines (line_items.po_line_id) and invoices take PO lines through
 * client_po_drawdowns, which already allow any number per PO.
 */
import { isCancelledStatus, type PoDrawdown } from './clientPoBalance'
import { countsAsDelivered } from './deliveryNotePoLines'
import type { PoLineItem } from './clientPoReader'

/** A delivery note on the PO, as read for this view. */
export type PoNoteRow = {
  id: string
  reference_number: string
  status?: string | null
  date?: string | null
  invoice_ref?: string | null
  deleted_at?: string | null
  created_at?: string | null
}

/** One delivery note line that delivers a PO line. */
export type PoNoteItem = { reference: string; qty: number; po_line_id: string | null }

export type PoLineProgress = {
  line: PoLineItem & { id: string }
  ordered: number
  delivered: number
  invoiced: number
  /** Ordered minus delivered (negative = delivered more than ordered). */
  toDeliver: number
  /** Delivered minus invoiced, never below zero. */
  toInvoice: number
}

export type PoNoteSummary = {
  id: string
  reference: string
  date: string
  status: string
  /** Total pieces on the note against this PO's lines. */
  qty: number
  /** The invoice that billed it ('' = not billed yet). */
  invoiceRef: string
  /** Drafts do not count as delivered yet. */
  counts: boolean
}

export type PoInvoiceSummary = { id: string; reference: string; status: string; date: string; qty: number }

export type PoDeliverySummary = {
  lines: PoLineProgress[]
  notes: PoNoteSummary[]
  invoices: PoInvoiceSummary[]
  ordered: number
  delivered: number
  invoiced: number
  /** Something is still to deliver on at least one line with a quantity. */
  canDeliverMore: boolean
}

function qty(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? v : 0
}

/** Two decimals without float noise (quantities, not money). */
function q2(n: number): number {
  return Number(n.toFixed(2)) // money-guard: not money
}

/**
 * Ordered / delivered / invoiced / left per PO line, and the notes and
 * invoices on the PO. cancelledInvoiceRefs: invoice numbers that were
 * cancelled, so a note they billed shows as not billed again.
 */
export function poDeliverySummary(input: {
  lines: PoLineItem[]
  notes: PoNoteRow[]
  items: PoNoteItem[]
  drawdowns: PoDrawdown[]
  cancelledInvoiceRefs?: Iterable<string>
}): PoDeliverySummary {
  const poLines = input.lines.filter((l): l is PoLineItem & { id: string } => Boolean(l.id))
  const lineIds = new Set(poLines.map((l) => l.id))
  const cancelled = new Set([...(input.cancelledInvoiceRefs || [])].map((r) => r.trim()).filter(Boolean))
  const liveNotes = input.notes.filter((n) => !n.deleted_at && n.reference_number)
  const counting = new Set(liveNotes.filter(countsAsDelivered).map((n) => n.reference_number))
  const ours = input.items.filter((i) => i.po_line_id && lineIds.has(i.po_line_id))
  const liveDraws = input.drawdowns.filter((d) => lineIds.has(d.po_line_id) && !isCancelledStatus(d.invoices?.status))

  const lines = poLines.map((line) => {
    const ordered = qty(line.quantity)
    const delivered = q2(ours.filter((i) => i.po_line_id === line.id && counting.has(i.reference)).reduce((s, i) => s + qty(i.qty), 0))
    const invoiced = q2(liveDraws.filter((d) => d.po_line_id === line.id).reduce((s, d) => s + qty(d.quantity), 0))
    return {
      line,
      ordered,
      delivered,
      invoiced,
      toDeliver: q2(ordered - delivered),
      toInvoice: q2(Math.max(0, delivered - invoiced)),
    }
  })

  const notes = liveNotes
    .map((n) => {
      const ref = String(n.invoice_ref || '').trim()
      return {
        id: n.id,
        reference: n.reference_number,
        date: String(n.date || n.created_at || '').slice(0, 10),
        status: String(n.status || ''),
        qty: q2(ours.filter((i) => i.reference === n.reference_number).reduce((s, i) => s + qty(i.qty), 0)),
        invoiceRef: ref && !cancelled.has(ref) ? ref : '',
        counts: counting.has(n.reference_number),
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))

  const byInvoice = new Map<string, PoInvoiceSummary>()
  for (const d of input.drawdowns.filter((x) => lineIds.has(x.po_line_id))) {
    const cur = byInvoice.get(d.invoice_id) || {
      id: d.invoice_id,
      reference: String(d.invoices?.reference_number || 'invoice'),
      status: String(d.invoices?.status || ''),
      date: String(d.invoices?.date || '').slice(0, 10),
      qty: 0,
    }
    cur.qty = q2(cur.qty + qty(d.quantity))
    byInvoice.set(d.invoice_id, cur)
  }
  const invoices = [...byInvoice.values()].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))

  const sum = (k: 'ordered' | 'delivered' | 'invoiced') => q2(lines.reduce((s, l) => s + l[k], 0))
  return {
    lines,
    notes,
    invoices,
    ordered: sum('ordered'),
    delivered: sum('delivered'),
    invoiced: sum('invoiced'),
    canDeliverMore: lines.some((l) => l.ordered > 0 && l.toDeliver > 0),
  }
}

/**
 * Lines for the next delivery note: each PO line still to deliver, at what is
 * left (the person then edits the quantity going on this delivery). When the
 * PO has no quantities, every line at zero so the note still has its items.
 */
export function nextDeliveryLines(progress: PoLineProgress[]): { description: string; qty: number; po_line_id: string }[] {
  const withQty = progress.filter((p) => p.ordered > 0)
  if (!withQty.length) {
    return progress.map((p) => ({ description: p.line.description || '', qty: 0, po_line_id: p.line.id }))
  }
  return withQty
    .filter((p) => p.toDeliver > 0)
    .map((p) => ({ description: p.line.description || '', qty: p.toDeliver, po_line_id: p.line.id }))
}

/** "Delivered 120 of 412 · invoiced 100" for the PO list, or '' when the PO has no quantities. */
export function poDeliveryLabel(s: Pick<PoDeliverySummary, 'ordered' | 'delivered' | 'invoiced' | 'notes'>): string {
  if (!s.ordered) return ''
  const notes = s.notes.filter((n) => n.counts).length
  const dn = notes ? ` (${notes} ${notes === 1 ? 'delivery' : 'deliveries'})` : ''
  return `Delivered ${s.delivered} of ${s.ordered}${dn} · invoiced ${s.invoiced}`
}

/**
 * Should a new delivery note made from a quote take the quote's invoice?
 * Only when no other delivery note of the quote was billed by it already: a
 * second delivery is a new delivery, not yet invoiced.
 */
export function shouldStampQuoteInvoice(invoiceRef: string, otherNotesInvoiceRefs: (string | null | undefined)[]): boolean {
  const ref = invoiceRef.trim()
  if (!ref) return false
  return !otherNotesInvoiceRefs.some((r) => String(r || '').trim() === ref)
}
