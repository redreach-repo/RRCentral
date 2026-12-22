import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import { poForQuote, type DnInvoiceOption, type DnPoOption } from './deliveryNoteLinks'
import { countsAsDelivered, type PoDelivered } from './deliveryNotePoLines'
import { shouldStampQuoteInvoice } from './clientPoDeliveries'
import type { PoLineItem } from './clientPoReader'

type PoRow = {
  id: string
  po_number: string
  status?: string
  quotation_id?: string | null
  clients?: { company_name?: string | null } | null
  accounts?: { name?: string | null } | null
}

function toOption(r: PoRow): DnPoOption {
  return {
    id: r.id,
    po_number: r.po_number,
    status: r.status,
    quotation_id: r.quotation_id ?? null,
    client_name: r.clients?.company_name || r.accounts?.name || '',
  }
}

/** Client POs to link delivery notes to (best effort: empty when the client PO SQL is not on). */
export async function loadDnPoOptions(): Promise<DnPoOption[]> {
  if (!isSupabaseConfigured()) return []
  let res = await db
    .from('client_purchase_orders')
    .select('id, po_number, status, quotation_id, clients(company_name), accounts(name)')
    .order('issued_on', { ascending: false })
    .limit(500)
  if (res.error && isUndefinedColumnError(res.error)) {
    res = await db
      .from('client_purchase_orders')
      .select('id, po_number, status, clients(company_name), accounts(name)')
      .order('issued_on', { ascending: false })
      .limit(500)
  }
  if (res.error) {
    if (isMissingRelationError(res.error) || isUndefinedColumnError(res.error)) return []
    throw res.error
  }
  return ((res.data || []) as unknown as PoRow[]).map(toOption)
}

export async function loadDnInvoiceOptions(): Promise<DnInvoiceOption[]> {
  if (!isSupabaseConfigured()) return []
  // With deleted_at, so a note billed by an archived invoice can be invoiced again.
  let res = await db.from('invoices').select('reference_number, client, status, deleted_at').order('created_at', { ascending: false }).limit(1000)
  if (res.error && isUndefinedColumnError(res.error)) {
    res = await db.from('invoices').select('reference_number, client, status').order('created_at', { ascending: false }).limit(1000)
  }
  if (res.error) return []
  return (res.data || []) as DnInvoiceOption[]
}

/**
 * Links for a new delivery note made from a quote: the quote's only client
 * PO, and the invoice already made from the quote (same number). Best effort.
 */
export async function linksForNewNote(quote: { id: string; reference_number: string }): Promise<{
  client_po_id: string | null
  invoice_ref: string
}> {
  let client_po_id: string | null = null
  let invoice_ref = ''
  try {
    const { data, error } = await db
      .from('client_purchase_orders')
      .select('id, po_number, status, quotation_id')
      .eq('quotation_id', quote.id)
    if (!error) client_po_id = poForQuote(((data || []) as PoRow[]).map(toOption), quote.id)
  } catch {
    /* advisory */
  }
  try {
    if (quote.reference_number) {
      const { data } = await db
        .from('invoices')
        .select('reference_number, status')
        .eq('reference_number', quote.reference_number)
        .maybeSingle()
      const inv = data as { reference_number: string; status?: string } | null
      if (inv && inv.status !== 'Cancelled') {
        // A second delivery on the same quote is a new delivery: only the first takes the quote's invoice.
        const others = await db.from('delivery_notes').select('invoice_ref').eq('quote_ref', quote.reference_number)
        const refs = others.error ? [] : ((others.data || []) as { invoice_ref?: string | null }[]).map((n) => n.invoice_ref)
        if (shouldStampQuoteInvoice(inv.reference_number, refs)) invoice_ref = inv.reference_number
      }
    }
  } catch {
    /* advisory */
  }
  return { client_po_id, invoice_ref }
}

/** After an invoice is made from a quote: its delivery notes not yet invoiced get the invoice number. */
export async function stampInvoiceOnQuoteNotes(quoteRef: string, invoiceRef: string): Promise<void> {
  if (!quoteRef || !invoiceRef) return
  const { error } = await db
    .from('delivery_notes')
    .update({ invoice_ref: invoiceRef })
    .eq('quote_ref', quoteRef)
    .eq('invoice_ref', '')
  if (error && !isUndefinedColumnError(error) && !isMissingRelationError(error)) throw error
}

export type PoDeliveryContext = {
  po_number: string
  lines: PoLineItem[]
  /** Quantities on the other delivery notes against this PO (issued or delivered, not archived). */
  delivered: PoDelivered[]
  /** False when line_items.po_line_id is not on the database yet (delivery-note-po-lines.sql). */
  ready: boolean
}

/**
 * What a client PO ordered and what its other delivery notes already delivered,
 * leaving out the delivery note being edited. Best effort: null when the PO
 * cannot be read.
 */
export async function loadPoDeliveryContext(poId: string, excludeReference: string): Promise<PoDeliveryContext | null> {
  if (!poId || !isSupabaseConfigured()) return null
  const po = await db.from('client_purchase_orders').select('po_number, line_items').eq('id', poId).maybeSingle()
  if (po.error) {
    if (isMissingRelationError(po.error) || isUndefinedColumnError(po.error)) return null
    throw po.error
  }
  if (!po.data) return null
  const row = po.data as { po_number?: string | null; line_items?: unknown }
  const lines = (Array.isArray(row.line_items) ? row.line_items : []) as PoLineItem[]
  const ctx: PoDeliveryContext = { po_number: String(row.po_number || ''), lines, delivered: [], ready: true }

  type NoteRow = { reference_number: string; status?: string; deleted_at?: string | null; created_at?: string | null }
  let noteRows: NoteRow[] = []
  const notes = await db.from('delivery_notes').select('reference_number, status, deleted_at, created_at').eq('client_po_id', poId)
  if (!notes.error) noteRows = (notes.data || []) as NoteRow[]
  else if (isUndefinedColumnError(notes.error)) {
    // No soft delete column yet: read without it.
    const plain = await db.from('delivery_notes').select('reference_number, status, created_at').eq('client_po_id', poId)
    if (plain.error) return ctx
    noteRows = (plain.data || []) as NoteRow[]
  } else {
    return ctx
  }
  const refs = noteRows
    .filter((n) => n.reference_number && n.reference_number !== excludeReference && countsAsDelivered(n))
    .map((n) => n.reference_number)
  if (!refs.length) return ctx
  const createdAt = new Map(noteRows.map((n) => [n.reference_number, n.created_at || null]))

  const items = await db
    .from('line_items')
    .select('reference, qty, po_line_id')
    .eq('doc_type', 'DeliveryNote')
    .in('reference', refs)
    .not('po_line_id', 'is', null)
  if (items.error) {
    if (isUndefinedColumnError(items.error)) return { ...ctx, ready: false }
    throw items.error
  }
  ctx.delivered = ((items.data || []) as Array<{ reference: string; qty: number; po_line_id: string }>).map((i) => ({
    po_line_id: i.po_line_id,
    qty: Number(i.qty) || 0,
    reference: i.reference,
    created_at: createdAt.get(i.reference) ?? null,
  }))
  return ctx
}

/** Is this invoice number still billing (there, not archived, not cancelled)? Unknown = true. */
export async function liveInvoiceExists(reference: string): Promise<boolean> {
  const ref = reference.trim()
  if (!ref || !isSupabaseConfigured()) return Boolean(ref)
  let res = await db.from('invoices').select('status, deleted_at').eq('reference_number', ref).limit(1)
  if (res.error && isUndefinedColumnError(res.error)) res = await db.from('invoices').select('status').eq('reference_number', ref).limit(1)
  if (res.error) return true
  const row = ((res.data || []) as { status?: string | null; deleted_at?: string | null }[])[0]
  if (!row) return false
  return !row.deleted_at && !/^cancel/i.test(String(row.status || ''))
}
