/**
 * Invoice what a delivery note delivered (Alfred 2026-12-16: "I should be able
 * to edit invoices to match the delivery note"). The quote can be for 1
 * t-shirt, the client PO for 412 and a delivery 100: the invoice for that
 * delivery bills 100, at the PO (or quote) price, and takes 100 off the PO.
 *
 * Only draft invoices change this way. An invoice with its RR number is
 * finalised and locked (Alfred 2026-11-29); a finalised invoice that billed the
 * wrong quantity is corrected with a credit note.
 */
import type { PoLineItem } from './clientPoReader'

/** A delivery note line as saved (quantity, description, and the PO line it delivers). */
export type DnLine = {
  description?: string | null
  qty?: number | null
  sku?: string | null
  po_line_id?: string | null
}

/** A priced line to take the price from (quote line or the invoice's own line). */
export type PricedLine = { description?: string | null; unit_price?: number | null; unit_cost?: number | null }

export type InvoiceLineFromDn = {
  description: string
  qty: number
  unit_price: number
  unit_cost: number
  sku: string
  remarks: string
  /** Where the price came from; 'none' = no price found, fill it in. */
  priceFrom: 'po' | 'quote' | 'invoice' | 'none'
}

function norm(s: string | null | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .replace(/\b(\w+?)s\b/g, '$1')
    .trim()
}

function qty(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? v : 0
}

function priceOf(line: PricedLine | undefined): number | null {
  if (!line) return null
  const p = Number(line.unit_price)
  return Number.isFinite(p) && p > 0 ? p : null
}

/** The priced line for a delivery line: same description, or the only line when both sides have one. */
function matchPriced(dn: DnLine, dnCount: number, priced: PricedLine[]): PricedLine | undefined {
  const real = priced.filter((p) => priceOf(p) != null)
  if (!real.length) return undefined
  const d = norm(dn.description)
  const exact = real.filter((p) => norm(p.description) === d)
  if (exact.length === 1) return exact[0]
  if (dnCount === 1 && real.length === 1) return real[0]
  const loose = real.filter((p) => {
    const n = norm(p.description)
    return d.length >= 3 && n.length >= 3 && (n.includes(d) || d.includes(n))
  })
  return loose.length === 1 ? loose[0] : undefined
}

/**
 * Invoice lines for a delivery note: its quantities, priced from the PO line
 * it delivers, else the quote's line, else the invoice's current line.
 */
export function invoiceLinesFromDeliveryNote(
  dnLines: DnLine[],
  opts: { dnReference: string; poLines?: PoLineItem[]; quoteLines?: PricedLine[]; currentLines?: PricedLine[] },
): InvoiceLineFromDn[] {
  const poById = new Map((opts.poLines || []).filter((l) => l.id).map((l) => [l.id as string, l]))
  // A line left without a description takes its PO line's text (the item code on the PO).
  const lines = dnLines
    .map((l) => (String(l.description || '').trim() || !l.po_line_id ? l : { ...l, description: poById.get(l.po_line_id)?.description || '' }))
    .filter((l) => String(l.description || '').trim() && qty(l.qty) > 0)
  return lines.map((l) => {
    const po = l.po_line_id ? poById.get(l.po_line_id) : undefined
    const poPrice = po ? priceOf({ unit_price: po.unit_price }) : null
    const quote = matchPriced(l, lines.length, opts.quoteLines || [])
    const current = matchPriced(l, lines.length, opts.currentLines || [])
    let unit_price = 0
    let priceFrom: InvoiceLineFromDn['priceFrom'] = 'none'
    if (poPrice != null) {
      unit_price = poPrice
      priceFrom = 'po'
    } else if (priceOf(quote) != null) {
      unit_price = priceOf(quote) as number
      priceFrom = 'quote'
    } else if (priceOf(current) != null) {
      unit_price = priceOf(current) as number
      priceFrom = 'invoice'
    }
    const costFrom = quote || current
    return {
      description: String(l.description || '').trim(),
      qty: qty(l.qty),
      unit_price,
      unit_cost: Number(costFrom?.unit_cost) > 0 ? Number(costFrom?.unit_cost) : 0,
      sku: String(l.sku || ''),
      remarks: `Delivery note ${opts.dnReference}`,
      priceFrom,
    }
  })
}

/** What the invoice takes off the client PO: the delivered quantity per PO line. */
export function poTakeFromDeliveryNote(dnLines: DnLine[], poLines: PoLineItem[]): Record<string, number> {
  const ids = new Set(poLines.map((l) => l.id).filter(Boolean))
  const take: Record<string, number> = {}
  for (const l of dnLines) {
    if (!l.po_line_id || !ids.has(l.po_line_id)) continue
    take[l.po_line_id] = Number(((take[l.po_line_id] || 0) + qty(l.qty)).toFixed(2)) // money-guard: not money
  }
  return take
}

/** Delivery notes to offer on an invoice: the client's, not archived, not invoiced elsewhere. */
export function deliveryNotesForInvoice<
  N extends { client?: string | null; invoice_ref?: string | null; deleted_at?: string | null; status?: string | null },
>(notes: N[], client: string, invoiceRef: string): N[] {
  const c = client.trim().toLowerCase()
  return notes.filter((n) => {
    if (n.deleted_at) return false
    if (c && String(n.client || '').trim().toLowerCase() !== c) return false
    const own = String(n.invoice_ref || '').trim()
    return !own || own === invoiceRef
  })
}

/** Plain words for lines that still need a price, or ''. */
export function missingPriceNote(lines: InvoiceLineFromDn[]): string {
  const missing = lines.filter((l) => l.priceFrom === 'none').map((l) => l.description)
  if (!missing.length) return ''
  return `No price found for ${missing.join(', ')}: type the unit price on the line.`
}
