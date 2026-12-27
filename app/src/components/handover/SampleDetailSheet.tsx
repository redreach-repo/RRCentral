import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCheck, FilePlus2, Link2, Mail, MessageCircle, PenLine, Receipt, Save } from 'lucide-react'
import SideSheet from '../SideSheet'
import QtyStepper from './QtyStepper'
import CompressedPhotoCapture, { type LocalPhoto } from './CompressedPhotoCapture'
import HandToClientScreen, { type SignedResult } from './HandToClientScreen'
import DropOffLinkSheet from './DropOffLinkSheet'
import SignedReceiptSheet from './SignedReceiptSheet'
import {
  clampItemQty,
  deriveSampleStatus,
  formatAed,
  formatDubai,
  itemProgress,
  itemsSummary,
  markAllReturned,
  pickupReminderMessage,
  salesCheckInMessage,
  SAMPLE_STATUS_LABEL,
  samplePill,
  shortDate,
  waLink,
} from '../../lib/handover/fieldHandover'
import { clientName, saveItemQuantities, signedHandoverUrls, updateSample, type SampleItem, type SampleLoan } from '../../lib/handover/handoverStore'
import { saveSignedHandover } from '../../lib/handover/saveHandover'
import { startGps } from '../../lib/handover/gps'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { useToast } from '../../contexts/ToastContext'
import styles from './handover.module.css'

type Props = {
  sample: SampleLoan | null
  onClose: () => void
  onChanged: () => void
}

type QtyKey = 'qty_returned' | 'qty_held_for_order' | 'qty_kept_billed' | 'qty_lost'
const COUNTERS: Array<{ key: QtyKey; label: string }> = [
  { key: 'qty_returned', label: 'Returned' },
  { key: 'qty_held_for_order', label: 'Held for order' },
  { key: 'qty_kept_billed', label: 'Kept / billed' },
  { key: 'qty_lost', label: 'Lost' },
]
const CONDITIONS: Array<{ v: 'good' | 'damaged' | 'missing'; label: string }> = [
  { v: 'good', label: 'Good' },
  { v: 'damaged', label: 'Damaged' },
  { v: 'missing', label: 'Missing' },
]

/** One sample: returns, held for order, convert to quote, links, receipts, WhatsApp. */
export default function SampleDetailSheet({ sample, onClose, onChanged }: Props) {
  const navigate = useNavigate()
  const { tenantId } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [items, setItems] = useState<SampleItem[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [condition, setCondition] = useState<'good' | 'damaged' | 'missing'>('good')
  const [returnPhotos, setReturnPhotos] = useState<LocalPhoto[]>([])
  const [busy, setBusy] = useState(false)
  const [signing, setSigning] = useState(false)
  const [receipt, setReceipt] = useState<null | 'handover' | 'return'>(null)
  const [drop, setDrop] = useState<null | 'handover' | 'return'>(null)
  const [returnName, setReturnName] = useState('')

  useEffect(() => {
    if (!sample) return
    setItems((sample.sample_loan_items || []).map((i) => ({ ...i })))
    setCondition(sample.return_condition || 'good')
    setReturnPhotos([])
    const paths = [...(sample.handover_photo_paths || []), ...(sample.return_photo_paths || []), sample.handover_signature_path || '', sample.return_signature_path || ''].filter(Boolean)
    void signedHandoverUrls(paths).then(setUrls)
  }, [sample])

  if (!sample) return null
  const s = sample
  const pill = samplePill(s)
  const name = clientName(s)
  const summary = itemsSummary(items)
  const changed = items.some((i) => {
    const o = (s.sample_loan_items || []).find((x) => x.id === i.id)
    return !o || COUNTERS.some((c) => o[c.key] !== i[c.key])
  })
  const nextStatus = deriveSampleStatus(items)
  const open = ['out', 'partially_returned', 'held_for_order'].includes(s.status)
  const kept = items.filter((i) => i.qty_kept_billed > 0)

  async function saveQuantities(extra: Partial<SampleLoan> = {}) {
    setBusy(true)
    try {
      await saveItemQuantities(items.map((i) => ({ ...i, return_condition: i.qty_returned > 0 ? condition : i.return_condition })))
      if (returnPhotos.length && tenantId) {
        await saveSignedHandover({ tenantId, targetType: 'sample_loan', targetId: s.id, stage: 'return', photos: returnPhotos, signature: null, recipientName: '', signedAt: null, gps: null, patch: { return_condition: condition, ...extra } })
      } else {
        await updateSample(s.id, { return_condition: condition, ...extra })
      }
      showToast(`${s.sample_code}: ${SAMPLE_STATUS_LABEL[nextStatus]}`, 'success')
      setReturnPhotos([])
      onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not save. Tap Save again to retry.', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function onReturnSigned(r: SignedResult) {
    if (!tenantId) throw new Error('Not signed in')
    await saveItemQuantities(items.map((i) => ({ ...i, return_condition: i.qty_returned > 0 ? condition : i.return_condition })))
    await saveSignedHandover({
      tenantId,
      targetType: 'sample_loan',
      targetId: s.id,
      stage: 'return',
      photos: returnPhotos,
      signature: r.signature,
      recipientName: r.recipientName,
      signedAt: r.signedAt,
      gps: r.gps,
      patch: { return_condition: condition },
    })
    setReturnName(r.recipientName)
    setReturnPhotos([])
    setSigning(false)
    onChanged()
    setReceipt('return')
  }

  const photoList = (s.handover_photo_paths || []).map((p) => urls[p]).filter(Boolean)
  const returnList = (s.return_photo_paths || []).map((p) => urls[p]).filter(Boolean)

  return (
    <>
      <SideSheet open={Boolean(sample) && !signing && !receipt && !drop} onClose={onClose} title={`${s.sample_code}: ${name}`} width={560}>
        <div className={styles.stack}>
          <div className={styles.row} style={{ justifyContent: 'space-between' }}>
            <span className={`${styles.status} ${styles[`tone_${pill.tone}`]}`}>{pill.label}</span>
            <span className={styles.muted}>
              Given {shortDate(s.given_at)}, due {shortDate(s.return_due_date)}
              {s.estimated_value_aed != null ? `, ${formatAed(Number(s.estimated_value_aed))}` : ''}
            </span>
          </div>
          {s.client_action_status ? (
            <div className={`${styles.notice} ${styles.noticeWarn}`} role="status">
              {s.client_action_status === 'approved_for_quote' ? 'Client asked for a quote' : 'Client says it is ready for pickup'} ({formatDubai(s.client_action_at)}).
            </div>
          ) : null}
          <div className={styles.muted}>
            {[s.site_location, s.recipient_name && `Received by ${s.recipient_name}`, s.handed_over_by && `Handed over by ${s.handed_over_by}`].filter(Boolean).join('. ')}
            {s.handover_signed_at ? `. Signed ${formatDubai(s.handover_signed_at)}` : '. Not signed yet'}
            {s.receipt_emailed_at ? `. Receipt emailed to ${s.receipt_emailed_to}` : ''}
          </div>
          {photoList.length ? (
            <div className={styles.photos}>
              {photoList.map((u, i) => (
                <a key={u} className={styles.photo} href={u} target="_blank" rel="noopener noreferrer">
                  <img src={u} alt={`Handover photo ${i + 1}`} />
                </a>
              ))}
            </div>
          ) : null}

          <div style={{ fontWeight: 800, fontSize: 16, marginTop: 4 }}>Items ({itemProgress(items).label})</div>
          {items.map((i) => (
            <div key={i.id} className={styles.notice} style={{ display: 'grid', gap: 8 }}>
              <div className={styles.row} style={{ justifyContent: 'space-between' }}>
                <strong>{i.item_name}</strong>
                <span className={styles.muted}>
                  {i.qty_given} given{i.qty_adjusted_in_order ? `, ${i.qty_adjusted_in_order} in order` : ''}
                </span>
              </div>
              {open ? (
                <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                  {COUNTERS.map((c) => (
                    <div key={c.key} style={{ display: 'grid', gap: 4 }}>
                      <span className={styles.muted}>{c.label}</span>
                      <QtyStepper
                        value={i[c.key]}
                        label={`${c.label} for ${i.item_name}`}
                        max={clampItemQty(i, c.key, i.qty_given)}
                        onChange={(v) => setItems((list) => list.map((x) => (x.id === i.id ? { ...x, [c.key]: clampItemQty(x, c.key, v) } : x)))}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}

          {open ? (
            <>
              <div className={styles.field}>
                Condition of returned items
                <div className={styles.chips}>
                  {CONDITIONS.map((c) => (
                    <button key={c.v} type="button" className={`${styles.pill} ${condition === c.v ? styles.pillOn : ''}`} aria-pressed={condition === c.v} onClick={() => setCondition(c.v)}>
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
              <details>
                <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer', fontWeight: 600 }}>Return photo (optional)</summary>
                <CompressedPhotoCapture photos={returnPhotos} onChange={setReturnPhotos} max={2} />
              </details>
              <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
                <button
                  type="button"
                  className={`${styles.big} ${styles.primary}`}
                  onClick={() => setItems((list) => markAllReturned(list))}
                  disabled={busy}
                >
                  <CheckCheck size={18} aria-hidden /> Mark All Returned
                </button>
                <button type="button" className={styles.big} onClick={() => void saveQuantities()} disabled={busy || (!changed && !returnPhotos.length)}>
                  <Save size={18} aria-hidden /> {busy ? 'Saving...' : changed ? `Save (${SAMPLE_STATUS_LABEL[nextStatus]})` : 'Save'}
                </button>
              </div>
              <button type="button" className={styles.big} onClick={() => { startGps(); setSigning(true) }} disabled={busy}>
                <PenLine size={18} aria-hidden /> Hand phone to client: sign for the return
              </button>
              {nextStatus === 'held_for_order' || s.status === 'held_for_order' ? (
                <p className={styles.muted} style={{ margin: 0 }}>
                  Held for order: no pickup reminders. When you make the delivery note or invoice for this client, HighMast offers to deduct these items.
                </p>
              ) : null}
            </>
          ) : returnList.length ? (
            <div className={styles.photos}>
              {returnList.map((u, i) => (
                <a key={u} className={styles.photo} href={u} target="_blank" rel="noopener noreferrer">
                  <img src={u} alt={`Return photo ${i + 1}`} />
                </a>
              ))}
            </div>
          ) : null}

          <div style={{ fontWeight: 800, fontSize: 16, marginTop: 4 }}>Next step</div>
          <button type="button" className={styles.big} onClick={() => navigate(`/quotations?fromSample=${encodeURIComponent(s.id)}`)}>
            <FilePlus2 size={18} aria-hidden /> Convert Sample to Quote
          </button>
          {kept.length ? (
            <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
              <button type="button" className={styles.big} onClick={() => navigate(`/quotations?fromSample=${encodeURIComponent(s.id)}&kept=1`)}>
                <FilePlus2 size={18} aria-hidden /> Kept items to Quote
              </button>
              <button type="button" className={styles.big} onClick={() => navigate(`/invoices?fromSample=${encodeURIComponent(s.id)}`)}>
                <Receipt size={18} aria-hidden /> Kept items to Invoice
              </button>
            </div>
          ) : null}
          {open ? (
            <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
              <a className={`${styles.big} ${styles.whatsapp}`} href={waLink(s.contact_phone, salesCheckInMessage(s.contact_name || s.recipient_name, summary, s.given_at))} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={18} aria-hidden /> Sales Check-in
              </a>
              <a className={`${styles.big} ${styles.whatsapp}`} href={waLink(s.contact_phone, pickupReminderMessage(s.contact_name || s.recipient_name, summary, s.given_at))} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={18} aria-hidden /> Pickup Reminder
              </a>
            </div>
          ) : null}
          <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
            {s.handover_signed_at ? (
              <button type="button" className={styles.big} onClick={() => setReceipt('handover')}>
                <Mail size={18} aria-hidden /> Email Receipt
              </button>
            ) : (
              <button type="button" className={styles.big} onClick={() => setDrop('handover')}>
                <Link2 size={18} aria-hidden /> Drop-Off Link
              </button>
            )}
            {open && s.handover_signed_at ? (
              <button type="button" className={styles.big} onClick={() => setDrop('return')}>
                <Link2 size={18} aria-hidden /> Pickup link
              </button>
            ) : null}
          </div>
        </div>
      </SideSheet>

      <HandToClientScreen
        open={signing}
        companyName={settings.companyName || settings.accountName || ''}
        logoUrl={settings.logoUrl || undefined}
        reference={`${s.sample_code} return`}
        title="Samples collected. Please check and sign."
        items={items.filter((i) => i.qty_returned > 0).map((i) => ({ name: i.item_name, qty: i.qty_returned }))}
        defaultRecipient={s.recipient_name || s.contact_name}
        onConfirm={onReturnSigned}
        onExit={() => setSigning(false)}
      />
      <SignedReceiptSheet
        open={receipt !== null}
        onClose={() => setReceipt(null)}
        targetType="sample_loan"
        targetId={s.id}
        stage={receipt === 'return' ? 'return' : 'handover'}
        kind={receipt === 'return' ? 'return' : 'sample'}
        reference={receipt === 'return' ? `${s.sample_code} return` : s.sample_code}
        recipientName={receipt === 'return' ? returnName || s.recipient_name : s.recipient_name}
        email={s.contact_email || ''}
        phone={s.contact_phone || ''}
        onEmailed={() => onChanged()}
      />
      <DropOffLinkSheet
        open={drop !== null}
        onClose={() => setDrop(null)}
        targetType="sample_loan"
        targetId={s.id}
        stage={drop === 'return' ? 'return' : 'handover'}
        reference={drop === 'return' ? `${s.sample_code} pickup` : s.sample_code}
        client={name}
        site={s.site_location}
      />
    </>
  )
}
