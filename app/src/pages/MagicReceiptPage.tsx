import { useEffect, useState } from 'react'
import { CheckCircle2, Printer } from 'lucide-react'
import BottomActionBar from '../components/handover/BottomActionBar'
import styles from '../components/handover/handover.module.css'
import { formatDubai, shortDate } from '../lib/handover/fieldHandover'
import { callHandover, handoverTokenFromLocation } from '../lib/handover/publicApi'

type Receipt = {
  company: { name: string; trn: string; address: string; logoUrl: string; brandColor: string }
  kind: 'sample' | 'return' | 'delivery'
  reference: string
  client: string
  recipient: string
  handed_over_by: string
  site: string
  given_at: string | null
  return_due_date: string | null
  signed_at: string | null
  gps_area: string
  signature_url: string | null
  photo_urls: string[]
  items: Array<{ name: string; qty: number }>
  status: string
  client_actions: boolean
  client_action_status: string | null
}

const ACTION_DONE: Record<string, string> = {
  approved_for_quote: 'Thank you. We will send you a quotation shortly.',
  ready_for_pickup: 'Thank you. We will arrange the pickup and confirm a time.',
}

/**
 * Interactive Magic Receipt: the clean signed receipt a client opens from the
 * email or WhatsApp link. Print / Save as PDF uses the browser (no PDF
 * service). For samples still out, the client can tap Approve & Request Quote
 * or Ready for Pickup, which tells the team.
 */
export default function MagicReceiptPage() {
  const [token] = useState(() => handoverTokenFromLocation(window.location.hash, window.location.search))
  const [r, setR] = useState<Receipt | null>(null)
  const [fatal, setFatal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void (async () => {
      const res = await callHandover<Receipt>(token, 'receipt')
      if (!res.ok) {
        setFatal(res.message)
        return
      }
      setR(res.data)
      document.title = `${res.data.reference} signed receipt`
    })()
  }, [token])

  async function act(choice: 'approved_for_quote' | 'ready_for_pickup') {
    setBusy(true)
    setError('')
    const res = await callHandover<{ client_action_status: string }>(token, 'client_action', { choice })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setR((cur) => (cur ? { ...cur, client_action_status: res.data.client_action_status } : cur))
  }

  if (fatal || !r) {
    return (
      <div className={styles.public}>
        <div className={styles.publicWrap}>
          {fatal ? (
            <div className={styles.receiptCard}>
              <h1 className={styles.title}>Receipt</h1>
              <p className={`${styles.notice} ${styles.noticeWarn}`}>{fatal}</p>
            </div>
          ) : (
            <p className={styles.muted}>Loading the receipt...</p>
          )}
        </div>
      </div>
    )
  }

  const title = r.kind === 'delivery' ? 'Delivery receipt' : r.kind === 'return' ? 'Sample return receipt' : 'Sample handover receipt'
  const done = r.client_action_status ? ACTION_DONE[r.client_action_status] : ''
  return (
    <div className={styles.public}>
      <div className={styles.publicWrap}>
        <div className={styles.receiptCard}>
          <div className={styles.row} style={{ justifyContent: 'space-between' }}>
            <div>
              {r.company.logoUrl ? <img src={r.company.logoUrl} alt={r.company.name} style={{ maxHeight: 44, maxWidth: 180 }} /> : <strong style={{ fontSize: 18 }}>{r.company.name}</strong>}
              {r.company.address ? <p className={styles.muted} style={{ margin: '4px 0 0' }}>{r.company.address}</p> : null}
              {r.company.trn ? <p className={styles.muted} style={{ margin: 0 }}>TRN {r.company.trn}</p> : null}
            </div>
            <span className={styles.pill} style={{ borderColor: r.company.brandColor, color: r.company.brandColor }}>
              {r.signed_at ? 'Signed' : 'Not signed yet'}
            </span>
          </div>
          <div>
            <h1 className={styles.title}>{title}</h1>
            <p className={styles.sub}>{r.reference}</p>
          </div>
          <dl className={styles.kv}>
            <dt>Client</dt>
            <dd>{r.client || '-'}</dd>
            {r.recipient ? (
              <>
                <dt>Received by</dt>
                <dd>{r.recipient}</dd>
              </>
            ) : null}
            {r.handed_over_by ? (
              <>
                <dt>Handed over by</dt>
                <dd>{r.handed_over_by}</dd>
              </>
            ) : null}
            {r.site ? (
              <>
                <dt>Location</dt>
                <dd>{r.site}</dd>
              </>
            ) : null}
            {r.signed_at ? (
              <>
                <dt>Signed</dt>
                <dd>{formatDubai(r.signed_at)}</dd>
              </>
            ) : null}
            {r.gps_area ? (
              <>
                <dt>Signed near</dt>
                <dd>{r.gps_area}</dd>
              </>
            ) : null}
            {r.return_due_date ? (
              <>
                <dt>Return by</dt>
                <dd>{shortDate(r.return_due_date)}</dd>
              </>
            ) : null}
          </dl>
          <div>
            {r.items.map((it, i) => (
              <div key={`${it.name}-${i}`} className={styles.itemRow}>
                <span>{it.name}</span>
                <strong>x {it.qty}</strong>
              </div>
            ))}
          </div>
          {r.signature_url ? (
            <div>
              <p className={styles.muted} style={{ margin: '0 0 6px' }}>Signature</p>
              <img src={r.signature_url} alt={`Signature of ${r.recipient || 'the receiver'}`} className={styles.sigImg} />
            </div>
          ) : null}
          {r.photo_urls.length ? (
            <div className={styles.photos}>
              {r.photo_urls.map((u, i) => (
                <img key={u} src={u} alt={`Handover photo ${i + 1}`} className={styles.photo} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 12 }} />
              ))}
            </div>
          ) : null}
        </div>

        {r.client_actions ? (
          <div className={`${styles.receiptCard} ${styles.noPrint}`}>
            {done ? (
              <p className={styles.notice} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <CheckCircle2 size={18} aria-hidden /> {done}
              </p>
            ) : (
              <>
                <strong>Finished with the samples?</strong>
                <div className={styles.row}>
                  <button type="button" className={`${styles.big} ${styles.primary}`} disabled={busy} onClick={() => void act('approved_for_quote')}>
                    Approve & Request Quote
                  </button>
                  <button type="button" className={styles.big} disabled={busy} onClick={() => void act('ready_for_pickup')}>
                    Ready for Pickup
                  </button>
                </div>
              </>
            )}
            {error ? <p className={`${styles.notice} ${styles.noticeDanger}`}>{error}</p> : null}
          </div>
        ) : null}
      </div>
      <div className={styles.noPrint}>
        <BottomActionBar aboveTabBar={false}>
          <button type="button" className={styles.big} onClick={() => window.print()}>
            <Printer size={18} aria-hidden /> Print / Save as PDF
          </button>
        </BottomActionBar>
      </div>
    </div>
  )
}
