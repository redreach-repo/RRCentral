import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Camera, Link2, Mail, PenLine, Receipt } from 'lucide-react'
import BottomActionBar from '../components/handover/BottomActionBar'
import CompressedPhotoCapture, { type LocalPhoto } from '../components/handover/CompressedPhotoCapture'
import DropOffLinkSheet from '../components/handover/DropOffLinkSheet'
import HandToClientScreen, { type SignedResult } from '../components/handover/HandToClientScreen'
import SignedReceiptSheet from '../components/handover/SignedReceiptSheet'
import styles from '../components/handover/handover.module.css'
import { getDeliveryNote, loadDeliveryNoteLineItems } from '../lib/deliveryNoteStore'
import { formatDubai } from '../lib/handover/fieldHandover'
import { signedHandoverUrls } from '../lib/handover/handoverStore'
import { startGps } from '../lib/handover/gps'
import { saveSignedHandover } from '../lib/handover/saveHandover'
import { isConnectionError } from '../lib/handover/pendingSave'
import type { DeliveryNote, LineItem } from '../lib/types'
import { useAuth } from '../contexts/AuthContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Deliver and Sign: the same three thumb steps as samples, for a delivery
 * note. 1 check items and recipient, 2 photos, 3 hand the phone to the client
 * (locked signing screen) or share a single-use drop-off link with the driver.
 * Right after signing: Email Signed Receipt, WhatsApp Receipt, Create Invoice.
 */
export default function DeliverSignPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { tenantId } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [note, setNote] = useState<DeliveryNote | null>(null)
  const [lines, setLines] = useState<LineItem[]>([])
  const [error, setError] = useState('')
  const [step, setStep] = useState(1)
  const [recipient, setRecipient] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [site, setSite] = useState('')
  const [by, setBy] = useState('')
  const [photos, setPhotos] = useState<LocalPhoto[]>([])
  const [signing, setSigning] = useState(false)
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [lost, setLost] = useState(false)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      const n = await getDeliveryNote(id)
      if (!n) {
        setError('Delivery note not found, or you cannot see it.')
        return
      }
      setNote(n)
      setRecipient(n.recipient_name || n.received_by || '')
      setEmail(n.recipient_email || '')
      setPhone(n.recipient_phone || '')
      setSite(n.site_location || n.ship_to || '')
      setBy(n.handed_over_by || localStorage.getItem('highmast.handover.lastBy') || '')
      setLines((await loadDeliveryNoteLineItems(n.reference_number)).filter((l) => Number(l.qty) > 0))
      const paths = [...(n.delivery_photo_paths || []), n.delivered_signature_path || ''].filter(Boolean)
      if (paths.length) void signedHandoverUrls(paths).then(setSignedUrls)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the delivery note')
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  if (error) {
    return (
      <div className={styles.page}>
        <Link to="/delivery-notes" className={styles.pill} style={{ width: 'fit-content', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ArrowLeft size={16} /> Delivery notes
        </Link>
        <div role="alert" className={`${styles.notice} ${styles.noticeWarn}`}>{error}</div>
      </div>
    )
  }
  if (!note) return <div className={styles.page}><p className={styles.muted}>Loading...</p></div>

  const items = lines.map((l) => ({ name: l.description || l.sku || 'Item', qty: Number(l.qty) || 0 }))
  const signed = Boolean(note.delivered_signed_at)
  const contactPatch = () => ({
    recipient_email: email.trim() || null,
    recipient_phone: phone.trim() || null,
    site_location: site.trim() || null,
    handed_over_by: by.trim() || null,
    source_po_id: note.client_po_id || null,
    source_quote_id: UUID.test(note.quote_id || '') ? note.quote_id : null,
  })

  async function onSigned(r: SignedResult) {
    if (!tenantId || !note) throw new Error('Not signed in')
    if (by.trim()) localStorage.setItem('highmast.handover.lastBy', by.trim())
    await saveSignedHandover({
      tenantId,
      targetType: 'delivery_note',
      targetId: note.id,
      stage: 'delivery',
      photos,
      signature: r.signature,
      recipientName: r.recipientName,
      signedAt: r.signedAt,
      gps: r.gps,
      patch: contactPatch(),
    })
    setRecipient(r.recipientName)
    setSigning(false)
    setPhotos([])
    await load()
    setReceiptOpen(true)
  }

  async function saveForDriver() {
    if (!tenantId || !note) return
    setBusy(true)
    setLost(false)
    try {
      await saveSignedHandover({ tenantId, targetType: 'delivery_note', targetId: note.id, stage: 'delivery', photos, signature: null, recipientName: '', signedAt: null, gps: null, patch: contactPatch() })
      setPhotos([])
      setDropOpen(true)
    } catch (e) {
      if (isConnectionError(e)) setLost(true)
      showToast(e instanceof Error ? e.message : 'Could not save', 'error')
    } finally {
      setBusy(false)
    }
  }

  const photoUrls = (note.delivery_photo_paths || []).map((p) => signedUrls[p]).filter(Boolean)
  const sigUrl = note.delivered_signature_path ? signedUrls[note.delivered_signature_path] : ''

  return (
    <div className={styles.page}>
      <Link to="/delivery-notes" className={styles.pill} style={{ width: 'fit-content', display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
        <ArrowLeft size={16} aria-hidden /> Delivery notes
      </Link>
      <div>
        <h1 className={styles.title}>Deliver &amp; Sign</h1>
        <p className={styles.sub}>
          {note.reference_number} for {note.client || 'client'}
          {note.ship_to ? `, ${note.ship_to}` : ''}
        </p>
      </div>

      {signed ? (
        <div className={styles.receiptCard}>
          <div style={{ fontWeight: 800, color: 'var(--success, #1e6b34)' }}>
            Signed by {note.recipient_name || note.received_by} on {formatDubai(note.delivered_signed_at)}
          </div>
          {note.receipt_emailed_at ? <div className={styles.muted}>Receipt emailed to {note.receipt_emailed_to}</div> : null}
          {sigUrl ? <img className={styles.sigImg} src={sigUrl} alt={`Signature of ${note.recipient_name || 'the recipient'}`} /> : null}
          {photoUrls.length ? (
            <div className={styles.photos}>
              {photoUrls.map((u, i) => (
                <a key={u} className={styles.photo} href={u} target="_blank" rel="noopener noreferrer">
                  <img src={u} alt={`Delivery photo ${i + 1}`} />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.steps} aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={`${styles.stepDot} ${n <= step ? styles.stepDotOn : ''}`} />
        ))}
      </div>

      {step === 1 ? (
        <div className={styles.stack}>
          <div className={styles.receiptCard} style={{ gap: 0 }}>
            <div style={{ fontWeight: 800, marginBottom: 6 }}>Items on this delivery</div>
            {items.map((i, idx) => (
              <div key={`${i.name}-${idx}`} className={styles.itemRow}>
                <span style={{ overflowWrap: 'anywhere' }}>{i.name}</span>
                <strong style={{ fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>{i.qty}</strong>
              </div>
            ))}
            {!items.length ? (
              <p className={styles.muted}>
                No quantities yet. <Link to={`/delivery-notes?edit=${encodeURIComponent(note.id)}`}>Edit quantities</Link>
              </p>
            ) : null}
          </div>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
            <label className={styles.field}>
              Recipient name
              <input className={styles.input} value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="off" />
            </label>
            <label className={styles.field}>
              Site / location
              <input className={styles.input} value={site} onChange={(e) => setSite(e.target.value)} />
            </label>
            <label className={styles.field}>
              Client email (for the receipt)
              <input className={styles.input} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className={styles.field}>
              Client phone (WhatsApp)
              <input className={styles.input} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label className={styles.field}>
              Handed over by
              <input className={styles.input} value={by} onChange={(e) => setBy(e.target.value)} />
            </label>
          </div>
        </div>
      ) : null}

      {step === 2 ? <CompressedPhotoCapture photos={photos} onChange={setPhotos} big /> : null}

      {step === 3 ? (
        <div className={styles.stack}>
          {lost ? (
            <div role="alert" className={`${styles.notice} ${styles.noticeWarn}`}>
              Connection lost. Photos are kept on this phone. Tap again to Retry Save.
            </div>
          ) : null}
          <button type="button" className={`${styles.big} ${styles.primary} ${styles.camera}`} style={{ minHeight: 96 }} onClick={() => setSigning(true)} disabled={busy || !items.length}>
            <PenLine size={28} aria-hidden /> Hand Phone to Client
          </button>
          <button type="button" className={styles.big} onClick={() => void saveForDriver()} disabled={busy}>
            <Link2 size={18} aria-hidden /> {busy ? 'Saving...' : 'Share Drop-Off Link'}
          </button>
        </div>
      ) : null}

      <BottomActionBar>
        {step > 1 ? (
          <button type="button" className={styles.big} style={{ flex: '0 0 30%' }} onClick={() => setStep(step - 1)}>
            Back
          </button>
        ) : null}
        {step === 1 ? (
          signed ? (
            <>
              <button type="button" className={styles.big} onClick={() => setReceiptOpen(true)}>
                <Mail size={18} aria-hidden /> Email Receipt
              </button>
              <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => navigate(`/invoices?fromDn=${encodeURIComponent(note.id)}`)}>
                <Receipt size={18} aria-hidden /> Create Invoice
              </button>
            </>
          ) : (
            <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => setStep(2)} disabled={!items.length}>
              <Camera size={18} aria-hidden /> Next: photos
            </button>
          )
        ) : null}
        {step === 2 ? (
          <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => { startGps(); setStep(3) }}>
            {photos.length ? 'Next: sign' : 'Skip photos'}
          </button>
        ) : null}
      </BottomActionBar>

      <HandToClientScreen
        open={signing}
        companyName={settings.companyName || 'Red Reach'}
        logoUrl={settings.logoUrl || undefined}
        reference={note.reference_number}
        title="Goods received. Please check and sign."
        items={items}
        defaultRecipient={recipient}
        onConfirm={onSigned}
        onExit={() => setSigning(false)}
      />
      <SignedReceiptSheet
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        targetType="delivery_note"
        targetId={note.id}
        kind="delivery"
        reference={note.reference_number}
        recipientName={recipient}
        email={email}
        phone={phone}
        onEmailed={() => void load()}
        extra={
          !note.invoice_ref ? (
            <button type="button" className={`${styles.big}`} onClick={() => navigate(`/invoices?fromDn=${encodeURIComponent(note.id)}`)}>
              <Receipt size={18} aria-hidden /> Create Invoice
            </button>
          ) : null
        }
      />
      <DropOffLinkSheet
        open={dropOpen}
        onClose={() => setDropOpen(false)}
        targetType="delivery_note"
        targetId={note.id}
        reference={note.reference_number}
        client={note.client}
        site={site}
      />
    </div>
  )
}
