/**
 * Delivery note lines against client PO lines (Alfred 2026-12-16): the quote
 * can be for 1 t-shirt, the client PO for 412 pieces and the first delivery
 * 20 pieces. For each PO line a delivery note shows what the PO ordered, what
 * earlier delivery notes already delivered, and what this delivery takes. Going
 * over the PO balance is a warning, never a block.
 *
 * SQL: supabase/migrations/20261356090000_delivery_note_po_lines.sql
 * (line_items.po_line_id).
 */
import type { PoLineItem } from './clientPoReader'

export const DELIVERY_NOTE_PO_LINES_SQL = 'delivery-note-po-lines.sql'

/** One delivered quantity from another delivery note against the same PO. */
export type PoDelivered = {
  po_line_id: string
  qty: number
  reference: string
  /** When that delivery note was made (to show only earlier deliveries on a printed note). */
  created_at?: string | null
}

export type DnPoLineBalance = {
  line: PoLineItem & { id: string }
  ordered: number
  /** On other delivery notes against this PO (not this one, not drafts, not archived). */
  deliveredBefore: number
  thisDelivery: number
  /** What the PO had left before this delivery. */
  leftBefore: number
  /** What the PO has left after this delivery (negative = over). */
  leftAfter: number
  over: boolean
}

function qty(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? v : 0
}

/** Two decimals without float noise (quantities, not money). */
function q2(n: number): number {
  return Number(n.toFixed(2)) // money-guard: not money
}

/** Delivery notes that count as delivered: issued or delivered, not drafts, not archived. */
export function countsAsDelivered(note: { status?: string | null; deleted_at?: string | null }): boolean {
  if (note.deleted_at) return false
  return String(note.status || '').trim().toLowerCase() !== 'draft'
}

/** Ordered, already delivered, this delivery and what is left, per PO line. */
export function dnPoLineBalances(
  poLines: PoLineItem[],
  deliveredBefore: PoDelivered[],
  thisLines: Array<{ po_line_id?: string | null; qty?: number }>,
): DnPoLineBalance[] {
  return poLines
    .filter((l): l is PoLineItem & { id: string } => Boolean(l.id))
    .map((line) => {
      const before = q2(deliveredBefore.filter((d) => d.po_line_id === line.id).reduce((s, d) => s + qty(d.qty), 0))
      const now = q2(thisLines.filter((t) => t.po_line_id === line.id).reduce((s, t) => s + qty(t.qty), 0))
      const ordered = qty(line.quantity)
      const leftBefore = q2(ordered - before)
      const leftAfter = q2(leftBefore - now)
      return {
        line,
        ordered,
        deliveredBefore: before,
        thisDelivery: now,
        leftBefore,
        leftAfter,
        over: ordered > 0 && now > 0 && leftAfter < 0,
      }
    })
}

/** Plain words for each PO line this delivery takes past the PO balance, or [] when all fit. */
export function dnOverDeliveryWarnings(balances: DnPoLineBalance[]): string[] {
  return balances
    .filter((b) => b.over)
    .map(
      (b) =>
        `${b.line.description || 'PO line'}: ${b.thisDelivery} on this delivery, but only ${Math.max(0, b.leftBefore)} of ${b.ordered} left on the PO`,
    )
}

function norm(s: string | null | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .replace(/\b(\w+?)s\b/g, '$1')
    .trim()
}

/**
 * Link delivery note lines that have no PO line yet: same description (or one
 * contains the other) when exactly one PO line fits; and when both the note and
 * the PO have a single line (1 t-shirt on the quote, 412 on the PO), those two.
 * Lines already linked are kept. Returns the same array when nothing changes.
 */
export function autoLinkPoLines<T extends { description?: string; po_line_id?: string | null }>(
  items: T[],
  poLines: PoLineItem[],
): T[] {
  const lines = poLines.filter((l): l is PoLineItem & { id: string } => Boolean(l.id))
  if (!lines.length) return items
  const real = items.filter((i) => String(i.description || '').trim())
  const used = new Set(items.map((i) => i.po_line_id).filter(Boolean) as string[])
  if (real.length === 1 && lines.length === 1 && !real[0].po_line_id && !used.has(lines[0].id)) {
    return items.map((i) => (i === real[0] ? { ...i, po_line_id: lines[0].id } : i))
  }
  let changed = false
  const out = items.map((item) => {
    if (item.po_line_id) return item
    const d = norm(item.description)
    if (!d) return item
    const free = lines.filter((l) => !used.has(l.id))
    let fits = free.filter((l) => norm(l.description) === d)
    if (!fits.length) {
      fits = free.filter((l) => {
        const p = norm(l.description)
        return p.length >= 3 && (p.includes(d) || d.includes(p))
      })
    }
    if (fits.length !== 1) return item
    used.add(fits[0].id)
    changed = true
    return { ...item, po_line_id: fits[0].id }
  })
  return changed ? out : items
}

/** Clear PO line links that are not on the chosen PO (e.g. after switching PO). */
export function dropForeignPoLines<T extends { po_line_id?: string | null }>(items: T[], poLines: PoLineItem[]): T[] {
  const ids = new Set(poLines.map((l) => l.id).filter(Boolean))
  if (items.every((i) => !i.po_line_id || ids.has(i.po_line_id))) return items
  return items.map((i) => (i.po_line_id && !ids.has(i.po_line_id) ? { ...i, po_line_id: null } : i))
}

/** A new delivery note line for a PO line: its description, the quantity going now (default: what is left). */
export function dnLineFromPoLine(b: Pick<DnPoLineBalance, 'line' | 'leftBefore'>, take?: number) {
  return {
    description: b.line.description || '',
    qty: take != null ? qty(take) : Math.max(0, b.leftBefore),
    po_line_id: b.line.id,
  }
}

/** Deliveries made before a given note (for the printed note: "delivered before" never counts later notes). */
export function deliveredBeforeNote(delivered: PoDelivered[], noteCreatedAt: string | null | undefined): PoDelivered[] {
  const at = String(noteCreatedAt || '')
  if (!at) return delivered
  return delivered.filter((d) => !d.created_at || String(d.created_at) < at)
}

/** PO lines this delivery note delivers, for the printed note (only lines it takes from). */
export function printedPoSummary(balances: DnPoLineBalance[]): DnPoLineBalance[] {
  return balances.filter((b) => b.thisDelivery > 0)
}

/**
 * Delivery note lines linked to a PO line but with no description take the PO
 * line's description (Alfred 2026-12-21: "the description should also show as
 * per the same code from the PO line"). Lines with their own text are kept.
 * Returns the same array when nothing changes.
 */
export function fillDescriptionsFromPo<T extends { description?: string; po_line_id?: string | null }>(
  items: T[],
  poLines: PoLineItem[],
): T[] {
  const byId = new Map(poLines.filter((l) => l.id).map((l) => [l.id as string, l]))
  let changed = false
  const out = items.map((item) => {
    if (!item.po_line_id || String(item.description || '').trim()) return item
    const text = String(byId.get(item.po_line_id)?.description || '').trim()
    if (!text) return item
    changed = true
    return { ...item, description: text }
  })
  return changed ? out : items
}

/**
 * The description after picking another PO line for a delivery note line: the
 * new PO line's text when the line was empty or still showed the old PO line's
 * text; otherwise what the person typed stays.
 */
export function descriptionForPickedPoLine(current: string, oldPoLine: PoLineItem | undefined, newPoLine: PoLineItem | undefined): string {
  const now = String(current || '').trim()
  const next = String(newPoLine?.description || '').trim()
  if (!next) return current
  if (!now || now === String(oldPoLine?.description || '').trim()) return next
  return current
}
