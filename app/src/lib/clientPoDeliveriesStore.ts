/** Reads the delivery notes and invoices on a client PO, and makes the next delivery note from the PO. */
import { format } from 'date-fns'
import { logActivity } from './activity'
import { findClientByCompany } from './clientLookup'
import { clientPoPartyName } from './clientPurchaseOrders'
import { loadPoDrawdowns } from './clientPoDrawdownStore'
import { DIVISIONS } from './config'
import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import { newDraftLine } from './lineItems'
import { allocateReference } from './numbering'
import { insertDeliveryNote, listDeliveryNoteRefs, saveDeliveryNoteLineItems } from './deliveryNoteStore'
import { nextDeliveryLines, poDeliverySummary, type PoDeliverySummary, type PoNoteItem, type PoNoteRow } from './clientPoDeliveries'
import type { ClientPurchaseOrder } from './opsSliceStores'
import type { DeliveryNote } from './types'

export type PoDeliveries = PoDeliverySummary & {
  /** False when delivery notes cannot point at PO lines yet (delivery-note-po-lines.sql not run). */
  ready: boolean
}

async function notesOnPo(poId: string): Promise<PoNoteRow[]> {
  const cols = 'id, reference_number, status, date, invoice_ref, created_at'
  const res = await db.from('delivery_notes').select(`${cols}, deleted_at`).eq('client_po_id', poId)
  if (!res.error) return (res.data || []) as PoNoteRow[]
  if (isUndefinedColumnError(res.error)) {
    // No soft delete column yet: read without it (and without client_po_id there is nothing to read).
    const plain = await db.from('delivery_notes').select(cols).eq('client_po_id', poId)
    if (!plain.error) return (plain.data || []) as PoNoteRow[]
    if (isUndefinedColumnError(plain.error) || isMissingRelationError(plain.error)) return []
    throw plain.error
  }
  if (isMissingRelationError(res.error)) return []
  throw res.error
}

/** Everything delivered and invoiced on one client PO. */
export async function loadPoDeliveries(po: Pick<ClientPurchaseOrder, 'id' | 'line_items'>): Promise<PoDeliveries> {
  // Only lines saved with an id can be tracked (the PO editor gives every line one on save).
  const lines = po.line_items || []
  const empty = poDeliverySummary({ lines, notes: [], items: [], drawdowns: [] })
  if (!isSupabaseConfigured()) return { ...empty, ready: false }

  const [notes, draws] = await Promise.all([notesOnPo(po.id), loadPoDrawdowns([po.id]).catch(() => ({ rows: [], ready: false }))])

  let items: PoNoteItem[] = []
  let ready = true
  const refs = notes.map((n) => n.reference_number).filter(Boolean)
  if (refs.length) {
    const res = await db
      .from('line_items')
      .select('reference, qty, po_line_id')
      .eq('doc_type', 'DeliveryNote')
      .in('reference', refs)
      .not('po_line_id', 'is', null)
    if (res.error) {
      if (!isUndefinedColumnError(res.error)) throw res.error
      ready = false
    } else {
      items = ((res.data || []) as PoNoteItem[]).map((i) => ({ ...i, qty: Number(i.qty) || 0 }))
    }
  }

  // Invoices named on the notes that were cancelled: those notes are not billed any more.
  const invoiceRefs = [...new Set(notes.map((n) => String(n.invoice_ref || '').trim()).filter(Boolean))]
  let cancelled: string[] = []
  if (invoiceRefs.length) {
    let res = await db.from('invoices').select('reference_number, status, deleted_at').in('reference_number', invoiceRefs)
    if (res.error && isUndefinedColumnError(res.error)) {
      res = await db.from('invoices').select('reference_number, status').in('reference_number', invoiceRefs)
    }
    if (!res.error) {
      const found = new Set(((res.data || []) as { reference_number: string }[]).map((r) => r.reference_number))
      cancelled = ((res.data || []) as { reference_number: string; status?: string; deleted_at?: string | null }[])
        .filter((r) => r.deleted_at || /^cancel/i.test(String(r.status || '')))
        .map((r) => r.reference_number)
      // An invoice that is gone altogether bills nothing either.
      cancelled = [...cancelled, ...invoiceRefs.filter((r) => !found.has(r))]
    }
  }

  return { ...poDeliverySummary({ lines, notes, items, drawdowns: draws.rows, cancelledInvoiceRefs: cancelled }), ready }
}

/**
 * A new delivery note for a client PO: what is still to deliver on each line,
 * linked to the PO (and its quote, when it has one). The person then sets the
 * quantities going on this delivery.
 */
export async function createDeliveryNoteFromPo(opts: {
  po: ClientPurchaseOrder
  progress: PoDeliverySummary['lines']
  who: string
  prefix?: string
}): Promise<DeliveryNote> {
  const { po } = opts
  const lines = nextDeliveryLines(opts.progress)
  if (!lines.length) throw new Error('Everything on this PO is delivered already. Add to a PO line first if more is going.')

  const divisionCode = String(po.division_code || '01')
  const refs = await listDeliveryNoteRefs()
  const referenceNumber = await allocateReference({
    docType: 'delivery_note',
    divisionCode,
    prefix: opts.prefix || 'DN',
    existingRefs: refs,
  })

  const client = clientPoPartyName(po)
  let shipTo = String(po.delivery_address || '').trim()
  if (!shipTo && client) {
    try {
      shipTo = String((await findClientByCompany(client))?.address || '').trim()
    } catch {
      shipTo = ''
    }
  }

  const today = format(new Date(), 'yyyy-MM-dd')
  const now = new Date().toISOString()
  const note: DeliveryNote = {
    id: crypto.randomUUID(),
    client,
    vertical: DIVISIONS.find((d) => d.code === divisionCode)?.brand || '',
    division_code: divisionCode,
    reference_number: referenceNumber,
    date: today,
    delivery_date: today,
    description: `Delivery against client PO ${po.po_number}`,
    quote_ref: String(po.quote_reference || ''),
    quote_id: '',
    status: 'Issued',
    delivery_terms: String(po.delivery_terms || ''),
    ship_to: shipTo,
    notes: '',
    received_by: '',
    vehicle_notes: '',
    created_by: opts.who,
    updated_by: opts.who,
    client_po_id: po.id,
    invoice_ref: '',
    created_at: now,
    updated_at: now,
  }
  await insertDeliveryNote(note)
  await saveDeliveryNoteLineItems(
    referenceNumber,
    lines.map((l) => newDraftLine({ description: l.description, qty: l.qty, unit_price: 0, unit_cost: 0, po_line_id: l.po_line_id })),
  )
  try {
    await logActivity('create_delivery_note', 'delivery_note', referenceNumber, `${client} · client PO ${po.po_number}`, opts.who)
  } catch {
    /* Making the note matters more than the activity row. */
  }
  return note
}

/**
 * The lines still to deliver on a client PO, for a new delivery note made from
 * the PO's quote ([] when the PO has no quantities or cannot be read: the note
 * then copies the quote as before).
 */
export async function nextDeliveryLinesForPo(poId: string): Promise<ReturnType<typeof nextDeliveryLines>> {
  if (!poId || !isSupabaseConfigured()) return []
  try {
    const res = await db.from('client_purchase_orders').select('id, line_items').eq('id', poId).maybeSingle()
    const po = res.data as { id: string; line_items?: unknown } | null
    if (res.error || !po || !Array.isArray(po.line_items) || !po.line_items.length) return []
    const d = await loadPoDeliveries({ id: po.id, line_items: po.line_items as ClientPurchaseOrder['line_items'] })
    if (!d.ready || !d.lines.some((l) => l.ordered > 0)) return []
    return nextDeliveryLines(d.lines)
  } catch {
    return []
  }
}
