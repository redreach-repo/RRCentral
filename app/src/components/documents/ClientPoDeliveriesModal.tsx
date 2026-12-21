import { useEffect, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2, Plus, Receipt, Truck } from 'lucide-react'
import Modal from '../Modal'
import StatusPill from '../StatusPill'
import { useToast } from '../../contexts/ToastContext'
import { useSettings } from '../../contexts/SettingsContext'
import { errorMessage } from '../../lib/errors'
import { chainHref } from '../../lib/documentChain'
import { DELIVERY_NOTE_PO_LINES_SQL } from '../../lib/deliveryNotePoLines'
import { createDeliveryNoteFromPo, loadPoDeliveries, type PoDeliveries } from '../../lib/clientPoDeliveriesStore'
import type { ClientPurchaseOrder } from '../../lib/opsSliceStores'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors } from '../../lib/uiStyles'

const th: CSSProperties = { textAlign: 'right', padding: '4px 6px', fontSize: 12, color: colors.muted, fontWeight: 600 }
const td: CSSProperties = { textAlign: 'right', padding: '4px 6px', fontSize: 13, borderTop: `1px solid ${colors.border}` }
const sectionLabel: CSSProperties = { fontSize: 12, fontWeight: 600, color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.4 }
const row: CSSProperties = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  flexWrap: 'wrap',
  fontSize: 13,
  padding: '6px 0',
  borderBottom: `1px solid ${colors.border}`,
}
const linkStyle: CSSProperties = { color: colors.accentText, fontWeight: 600 }
const smallBtn: CSSProperties = { ...buttonSecondaryStyle, padding: '4px 10px', fontSize: 12 }
const meta: CSSProperties = { color: colors.muted, fontSize: 12 }

/**
 * Deliveries and invoices on one client PO: what each line ordered, delivered,
 * invoiced and has left, every delivery note and invoice so far, and buttons for
 * the next delivery note and for billing a delivery that is not invoiced yet.
 */
export default function ClientPoDeliveriesModal(props: {
  po: ClientPurchaseOrder | null
  who: string
  onClose: () => void
}) {
  const { po } = props
  const { showToast } = useToast()
  const { settings } = useSettings()
  const navigate = useNavigate()
  const [data, setData] = useState<PoDeliveries | null>(null)
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!po) {
      setData(null)
      return
    }
    let live = true
    setLoading(true)
    loadPoDeliveries(po)
      .then((d) => live && setData(d))
      .catch((e) => live && showToast(errorMessage(e, 'Could not read the deliveries on this PO'), 'error'))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [po, showToast])

  async function newDelivery() {
    if (!po || !data) return
    setCreating(true)
    try {
      const note = await createDeliveryNoteFromPo({ po, progress: data.lines, who: props.who, prefix: settings.deliveryNotePrefix || 'DN' })
      showToast(`Delivery note ${note.reference_number} made with what is left. Set the quantities going now.`, 'success')
      props.onClose()
      navigate(`/delivery-notes?edit=${encodeURIComponent(note.id)}`)
    } catch (e) {
      showToast(errorMessage(e, 'Could not make the delivery note'), 'error')
    } finally {
      setCreating(false)
    }
  }

  const hasLines = Boolean(data?.lines.length)
  const unbilled = data?.notes.filter((n) => n.counts && !n.invoiceRef && n.qty > 0) || []

  return (
    <Modal open={Boolean(po)} title={po ? `Deliveries and invoices · PO ${po.po_number}` : ''} onClose={props.onClose} width={760}>
      {loading || !data ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: colors.muted, fontSize: 13 }}>
          <Loader2 size={16} className="spin" /> Reading delivery notes and invoices…
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
            A PO can be delivered and invoiced in as many parts as needed. Each delivery note takes what it delivers off
            the PO, and each invoice bills what was delivered.
          </p>

          {!data.ready ? (
            <div style={{ ...meta, color: colors.warn }} role="note">
              Delivery quantities per PO line need {DELIVERY_NOTE_PO_LINES_SQL} on the database.
            </div>
          ) : null}

          {hasLines ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: 'left' }}>PO line</th>
                    <th style={th}>Ordered</th>
                    <th style={th}>Delivered</th>
                    <th style={th}>Left to deliver</th>
                    <th style={th}>Invoiced</th>
                    <th style={th}>Delivered, not invoiced</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lines.map((l) => (
                    <tr key={l.line.id}>
                      <td style={{ ...td, textAlign: 'left' }}>{l.line.description || 'Line'}</td>
                      <td style={td}>{l.ordered || '—'}</td>
                      <td style={td}>{l.delivered}</td>
                      <td style={{ ...td, fontWeight: 600, color: l.toDeliver < 0 ? colors.danger : undefined }}>
                        {l.ordered ? l.toDeliver : '—'}
                      </td>
                      <td style={td}>{l.invoiced}</td>
                      <td style={{ ...td, fontWeight: l.toInvoice > 0 ? 600 : undefined }}>{l.toInvoice}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={meta}>
              {po?.line_items?.length
                ? 'Open Details and save this PO once, so its lines can be tracked per delivery.'
                : 'This PO has no lines yet. Open Details and add its lines with quantities, then each delivery can take part of them.'}
            </div>
          )}

          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span style={sectionLabel}>
                <Truck size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                Delivery notes ({data.notes.length})
              </span>
              <button
                type="button"
                style={buttonPrimaryStyle}
                disabled={creating || !hasLines || (data.lines.some((l) => l.ordered > 0) && !data.canDeliverMore)}
                onClick={() => void newDelivery()}
                title={data.canDeliverMore || !data.lines.some((l) => l.ordered > 0) ? '' : 'Everything on this PO is delivered'}
              >
                {creating ? <Loader2 size={14} className="spin" /> : <Plus size={14} style={{ verticalAlign: '-2px' }} />}{' '}
                New delivery note
              </button>
            </div>
            {data.notes.length ? (
              data.notes.map((n) => (
                <div key={n.id} style={row}>
                  <Link to={chainHref('dn', n.id)} style={linkStyle}>
                    {n.reference}
                  </Link>
                  <span style={meta}>{n.date}</span>
                  <StatusPill status={n.status || 'Issued'} />
                  <span>{n.qty} pcs</span>
                  <span style={{ flex: 1 }} />
                  {n.invoiceRef ? (
                    <span style={meta}>Invoiced on {n.invoiceRef}</span>
                  ) : n.counts && n.qty > 0 ? (
                    <button type="button" style={smallBtn} onClick={() => navigate(`/invoices?fromDn=${encodeURIComponent(n.id)}`)}>
                      Invoice this delivery
                    </button>
                  ) : (
                    <span style={meta}>{n.counts ? 'No PO quantities on it' : 'Draft, not counted yet'}</span>
                  )}
                </div>
              ))
            ) : (
              <div style={meta}>No delivery notes on this PO yet.</div>
            )}
          </div>

          <div style={{ display: 'grid', gap: 4 }}>
            <span style={sectionLabel}>
              <Receipt size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              Invoices ({data.invoices.length})
            </span>
            {data.invoices.length ? (
              data.invoices.map((i) => (
                <div key={i.id} style={row}>
                  <Link to={chainHref('invoice', i.id)} style={linkStyle}>
                    {i.reference}
                  </Link>
                  <span style={meta}>{i.date}</span>
                  {i.status ? <StatusPill status={i.status} /> : null}
                  <span>{i.qty} pcs billed</span>
                </div>
              ))
            ) : (
              <div style={meta}>No invoices have billed quantities from this PO yet.</div>
            )}
            {unbilled.length ? (
              <div style={{ ...meta, marginTop: 4 }}>
                {unbilled.length === 1 ? '1 delivery is' : `${unbilled.length} deliveries are`} not invoiced yet. Use Invoice
                this delivery next to it: the invoice bills what that note delivered, at the PO price.
              </div>
            ) : null}
          </div>
        </div>
      )}
    </Modal>
  )
}
