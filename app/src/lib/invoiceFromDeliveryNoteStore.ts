import { db } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import { getDeliveryNote, loadDeliveryNoteLineItems, updateDeliveryNote } from './deliveryNoteStore'
import { loadQuoteLinesForDeliveryNote } from './deliveryNotes'
import type { PoLineItem } from './clientPoReader'
import type { DeliveryNote, LineItem } from './types'

export type DeliveryNoteForInvoice = {
  note: DeliveryNote
  lines: LineItem[]
  po: { id: string; po_number: string; lines: PoLineItem[] } | null
  quoteLines: LineItem[]
}

/** A delivery note with its lines, its client PO lines and its quote lines (for prices). */
export async function loadDeliveryNoteForInvoice(noteId: string): Promise<DeliveryNoteForInvoice> {
  const note = await getDeliveryNote(noteId)
  if (!note) throw new Error('Delivery note not found')
  const lines = await loadDeliveryNoteLineItems(note.reference_number)
  let po: DeliveryNoteForInvoice['po'] = null
  if (note.client_po_id) {
    const res = await db.from('client_purchase_orders').select('id, po_number, line_items').eq('id', note.client_po_id).maybeSingle()
    if (res.error && !isMissingRelationError(res.error) && !isUndefinedColumnError(res.error)) throw res.error
    const row = res.data as { id: string; po_number?: string | null; line_items?: unknown } | null
    if (row) {
      po = {
        id: row.id,
        po_number: String(row.po_number || ''),
        lines: (Array.isArray(row.line_items) ? row.line_items : []) as PoLineItem[],
      }
    }
  }
  let quoteLines: LineItem[] = []
  if (note.quote_ref || note.quote_id) {
    try {
      quoteLines = await loadQuoteLinesForDeliveryNote({ quote_id: note.quote_id, reference_number: note.quote_ref })
    } catch {
      quoteLines = []
    }
  }
  return { note, lines, po, quoteLines }
}

/**
 * After an invoice is saved: the delivery note it bills points at it, and
 * notes that pointed at its old (draft) number follow the new number.
 */
export async function stampInvoiceOnDeliveryNotes(opts: {
  noteId: string | null
  invoiceRef: string
  oldInvoiceRef?: string | null
}): Promise<void> {
  const ref = opts.invoiceRef.trim()
  if (!ref) return
  const old = String(opts.oldInvoiceRef || '').trim()
  if (old && old !== ref) {
    const { error } = await db.from('delivery_notes').update({ invoice_ref: ref }).eq('invoice_ref', old)
    if (error && !isUndefinedColumnError(error) && !isMissingRelationError(error)) throw error
  }
  if (opts.noteId) await updateDeliveryNote(opts.noteId, { invoice_ref: ref })
}
