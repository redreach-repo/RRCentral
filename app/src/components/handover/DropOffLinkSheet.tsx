import { useState } from 'react'
import { Copy, Link2, MessageCircle } from 'lucide-react'
import SideSheet from '../SideSheet'
import { driverMessage, formatDubai, waLink, type HandoverTarget } from '../../lib/handover/fieldHandover'
import { createDropoffLink } from '../../lib/handover/handoverStore'
import { useToast } from '../../contexts/ToastContext'
import styles from './handover.module.css'

type Props = {
  open: boolean
  onClose: () => void
  targetType: HandoverTarget
  targetId: string
  stage?: 'handover' | 'return'
  reference: string
  client: string
  site: string
}

/**
 * Driver / Courier Drop-Off Link: works once, for 48 hours, with no sign in.
 * The driver sees only the reference, client, site and items (no prices) and
 * gets the recipient's photo and signature at the door.
 */
export default function DropOffLinkSheet({ open, onClose, targetType, targetId, stage = 'handover', reference, client, site }: Props) {
  const { showToast } = useToast()
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [driverPhone, setDriverPhone] = useState('')

  async function make() {
    setBusy(true)
    try {
      setLink(await createDropoffLink(targetType, targetId, stage))
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not make the link', 'error')
    } finally {
      setBusy(false)
    }
  }

  const text = link ? driverMessage({ reference, client, site, url: link.url }) : ''

  return (
    <SideSheet open={open} onClose={() => { setLink(null); onClose() }} title="Drop-off link for the driver">
      <div className={styles.stack}>
        <p className={styles.muted} style={{ margin: 0 }}>
          The driver opens the link at the drop-off, takes a photo and gets the recipient to sign on the driver&apos;s phone. No prices, no HighMast sign in. It works once and ends after 48 hours.
        </p>
        {!link ? (
          <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => void make()} disabled={busy}>
            <Link2 size={20} aria-hidden /> {busy ? 'Making the link...' : 'Make drop-off link'}
          </button>
        ) : (
          <>
            <label className={styles.field}>
              Driver&apos;s WhatsApp number (optional)
              <input className={styles.input} type="tel" inputMode="tel" autoComplete="tel" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder="05x xxx xxxx" />
            </label>
            <a className={`${styles.big} ${styles.whatsapp}`} href={waLink(driverPhone, text)} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={20} aria-hidden /> Send to Driver on WhatsApp
            </a>
            <button
              type="button"
              className={styles.big}
              onClick={() => {
                void navigator.clipboard?.writeText(link.url).then(
                  () => showToast('Drop-off link copied', 'success'),
                  () => showToast(link.url, 'info'),
                )
              }}
            >
              <Copy size={20} aria-hidden /> Copy Link
            </button>
            <p className={styles.muted} style={{ margin: 0 }}>Ends {formatDubai(link.expiresAt)}.</p>
          </>
        )}
      </div>
    </SideSheet>
  )
}
