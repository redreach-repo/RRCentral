import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, Copy, Mail, MessageCircle } from 'lucide-react'
import SideSheet from '../SideSheet'
import { receiptWhatsAppMessage, sanitizeWaPhone, waLink, type HandoverTarget } from '../../lib/handover/fieldHandover'
import { receiptLink, sendReceiptEmail } from '../../lib/handover/handoverStore'
import { useSettings } from '../../contexts/SettingsContext'
import { useToast } from '../../contexts/ToastContext'
import styles from './handover.module.css'

type Props = {
  open: boolean
  onClose: () => void
  targetType: HandoverTarget
  targetId: string
  stage?: 'handover' | 'return'
  kind: 'sample' | 'delivery' | 'return'
  reference: string
  recipientName: string
  email: string
  phone: string
  /** Extra big actions, such as Create Invoice for a delivery note. */
  extra?: ReactNode
  onEmailed?: (to: string) => void
}



/**
 * "Signed! Send Receipt": right after signing. The client's email is filled
 * in and can be changed on the spot, with an optional CC. The receipt goes as
 * a branded HTML email through the company's email connection, with a link
 * to the Magic Receipt page. WhatsApp opens wa.me with the client's number
 * and the receipt link (copy when no number is saved).
 */
export default function SignedReceiptSheet({ open, onClose, targetType, targetId, stage = 'handover', kind, reference, recipientName, email, phone, extra, onEmailed }: Props) {
  const { settings } = useSettings()
  const { showToast } = useToast()
  // CC the workspace's own address from Settings (none until it is filled in).
  const cc = (settings.email || '').includes('@') ? settings.email : ''
  const [to, setTo] = useState(email)
  const [withCc, setWithCc] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState('')
  const [url, setUrl] = useState('')

  useEffect(() => {
    if (!open) return
    setTo(email)
    setSentTo('')
    setUrl('')
    // Ready before the WhatsApp tap: phones block a window opened after a wait.
    receiptLink(targetType, targetId, stage).then(setUrl).catch(() => setUrl(''))
  }, [open, email, targetType, targetId, stage])

  const company = settings.companyName || settings.accountName || ''
  const message = receiptWhatsAppMessage({ name: recipientName, company, reference, url: url || '(link loading)', kind })
  const hasPhone = Boolean(sanitizeWaPhone(phone))

  async function send() {
    setBusy(true)
    try {
      const r = await sendReceiptEmail({ targetType, targetId, stage, to: to.trim(), cc: withCc ? cc : '' })
      setSentTo(r.sent_to)
      if (r.url) setUrl(r.url)
      onEmailed?.(r.sent_to)
      showToast(`Receipt sent to ${r.sent_to}`, 'success')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not send the receipt', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SideSheet open={open} onClose={onClose} title="Signed! Send receipt">
      <div className={styles.stack}>
        <div className={styles.row} style={{ color: 'var(--success, #1e6b34)', fontWeight: 700 }}>
          <CheckCircle2 size={22} aria-hidden /> {reference} signed by {recipientName || 'the client'}
        </div>
        <label className={styles.field}>
          Client email
          <input className={styles.input} type="email" inputMode="email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@company.com" />
        </label>
        <label className={styles.row} style={{ minHeight: 44, fontSize: 15 }}>
          <input type="checkbox" checked={withCc} onChange={(e) => setWithCc(e.target.checked)} style={{ width: 22, height: 22 }} />
          CC {cc}
        </label>
        {sentTo ? <div className={styles.notice}>Sent to {sentTo}.</div> : null}
        <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => void send()} disabled={busy || !to.includes('@')}>
          <Mail size={20} aria-hidden /> {busy ? 'Sending...' : sentTo ? 'Send again' : 'Send Receipt Email'}
        </button>
        {hasPhone ? (
          <a className={`${styles.big} ${styles.whatsapp}`} href={url ? waLink(phone, message) : undefined} target="_blank" rel="noopener noreferrer" aria-disabled={!url} onClick={(e) => { if (!url) e.preventDefault() }}>
            <MessageCircle size={20} aria-hidden /> WhatsApp Receipt
          </a>
        ) : (
          <button
            type="button"
            className={styles.big}
            disabled={!url}
            onClick={() => {
              void navigator.clipboard?.writeText(message).then(
                () => showToast('No phone saved. Receipt message copied.', 'success'),
                () => showToast(message, 'info'),
              )
            }}
          >
            <Copy size={20} aria-hidden /> Copy receipt for WhatsApp
          </button>
        )}
        {extra}
        <button type="button" className={styles.big} onClick={onClose}>
          Done
        </button>
      </div>
    </SideSheet>
  )
}
