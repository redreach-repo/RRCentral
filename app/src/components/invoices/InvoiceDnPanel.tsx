import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Truck } from 'lucide-react'
import { listDeliveryNotes, type DeliveryNoteRow } from '../../lib/deliveryNoteStore'
import { deliveryNotesForInvoice } from '../../lib/invoiceFromDeliveryNote'
import { errorMessage } from '../../lib/errors'
import { buttonSecondaryStyle, colors, selectStyle } from '../../lib/uiStyles'

const box: CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  padding: 12,
  margin: '12px 0',
  display: 'grid',
  gap: 8,
}

/**
 * On a draft invoice: pick a delivery note and fill the invoice lines with
 * what it delivered (its quantities, the PO or quote price), and take those
 * quantities off its client PO. Lines stay editable afterwards.
 */
export default function InvoiceDnPanel(props: {
  client: string
  invoiceRef: string
  /** The delivery note this invoice already matches (by id), if any. */
  linkedNoteId: string | null
  busy?: boolean
  onApply: (noteId: string) => void
}) {
  const { client, invoiceRef, linkedNoteId, onApply } = props
  const [notes, setNotes] = useState<DeliveryNoteRow[]>([])
  const [error, setError] = useState('')
  const [pick, setPick] = useState('')

  useEffect(() => {
    let alive = true
    listDeliveryNotes()
      .then((rows) => alive && setNotes(rows))
      .catch((e) => alive && setError(errorMessage(e, 'Could not load delivery notes')))
    return () => {
      alive = false
    }
  }, [])

  const options = useMemo(() => deliveryNotesForInvoice(notes, client, invoiceRef), [notes, client, invoiceRef])
  useEffect(() => {
    if (linkedNoteId) setPick(linkedNoteId)
  }, [linkedNoteId])

  if (!client.trim()) return null
  if (!options.length && !linkedNoteId) {
    return error ? <div style={{ ...box, color: colors.muted, fontSize: 13 }}>{error}</div> : null
  }

  return (
    <div style={box}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Truck size={16} />
        <strong style={{ fontSize: 14 }}>Match a delivery note</strong>
        <select
          aria-label="Delivery note this invoice bills"
          style={{ ...selectStyle, width: 'auto', minWidth: 220 }}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">Pick a delivery note</option>
          {options.map((n) => (
            <option key={n.id} value={n.id}>
              {n.reference_number}
              {n.delivery_date ? ` · ${String(n.delivery_date).slice(0, 10)}` : ''}
              {n.quote_ref ? ` · quote ${n.quote_ref}` : ''}
              {n.invoice_ref && n.invoice_ref === invoiceRef ? ' (this invoice)' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          style={buttonSecondaryStyle}
          disabled={!pick || props.busy}
          onClick={() => onApply(pick)}
        >
          {props.busy ? 'Filling…' : 'Fill invoice from delivery note'}
        </button>
      </div>
      <div style={{ fontSize: 12, color: colors.muted }}>
        Puts the delivered quantities on the invoice lines (price from the client PO or the quote) and takes them
        off the PO when you save. You can still change any line.
      </div>
    </div>
  )
}
