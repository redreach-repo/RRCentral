import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { lastGps, type HandoverGps } from '../../lib/handover/gps'
import TouchSignaturePad, { type SignaturePadHandle } from './TouchSignaturePad'
import styles from './handover.module.css'

export type SignedResult = {
  recipientName: string
  signature: Blob
  /** UTC, stored as is; shown in Dubai time. */
  signedAt: string
  gps: HandoverGps | null
}

type Props = {
  open: boolean
  companyName: string
  logoUrl?: string
  reference: string
  title?: string
  items: Array<{ name: string; qty: number }>
  defaultRecipient?: string
  /** Save the handover. Throw to show "Connection lost - Retry Save" (the client does not sign again). */
  onConfirm: (r: SignedResult) => Promise<void>
  onExit: () => void
}

const HOLD_MS = 1500

/**
 * "Hand Phone to Client": a full-screen locked signing view. HighMast's
 * navigation, sidebars, prices and margins are hidden; only the company,
 * the reference, the items and quantities, the recipient name and the
 * signature pad show. Leaving needs a deliberate 1.5 second press and hold
 * on Exit, and the phone's back gesture is caught while it is open.
 */
export default function HandToClientScreen({ open, companyName, logoUrl, reference, title = 'Please check and sign', items, defaultRecipient = '', onConfirm, onExit }: Props) {
  const pad = useRef<SignaturePadHandle>(null)
  const [name, setName] = useState(defaultRecipient)
  const [empty, setEmpty] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hold, setHold] = useState(0)
  const pending = useRef<SignedResult | null>(null)
  const holdTimer = useRef<number | null>(null)
  const holdStart = useRef(0)

  useEffect(() => {
    if (!open) return
    setName(defaultRecipient)
    setError('')
    pending.current = null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.classList.add('hm-handover-locked')
    // Catch the back gesture: stay on the signing screen.
    window.history.pushState({ hmLock: true }, '')
    const onPop = () => window.history.pushState({ hmLock: true }, '')
    window.addEventListener('popstate', onPop)
    return () => {
      document.body.style.overflow = prevOverflow
      document.documentElement.classList.remove('hm-handover-locked')
      window.removeEventListener('popstate', onPop)
    }
  }, [open, defaultRecipient])

  if (!open) return null

  function stopHold() {
    if (holdTimer.current) window.cancelAnimationFrame(holdTimer.current)
    holdTimer.current = null
    setHold(0)
  }

  function startHold() {
    holdStart.current = performance.now()
    const tick = () => {
      const p = Math.min(1, (performance.now() - holdStart.current) / HOLD_MS)
      setHold(p)
      if (p >= 1) {
        stopHold()
        if (window.history.state?.hmLock) window.history.back()
        onExit()
        return
      }
      holdTimer.current = window.requestAnimationFrame(tick)
    }
    holdTimer.current = window.requestAnimationFrame(tick)
  }

  async function save(r: SignedResult) {
    setBusy(true)
    setError('')
    try {
      await onConfirm(r)
      pending.current = null
      if (window.history.state?.hmLock) window.history.back()
    } catch (e) {
      pending.current = r
      setError(e instanceof Error && e.message ? e.message : 'Connection lost')
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (pending.current) return save(pending.current)
    if (!pad.current || pad.current.isEmpty() || name.trim().length < 2) return
    const signature = await pad.current.toBlob()
    await save({ recipientName: name.trim(), signature, signedAt: new Date().toISOString(), gps: lastGps() })
  }

  const ready = Boolean(pending.current) || (!empty && name.trim().length >= 2)

  return createPortal(
    <div className={styles.lock} role="dialog" aria-modal="true" aria-label={`Sign for ${reference}`}>
      <div className={styles.lockHead}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {logoUrl ? <img src={logoUrl} alt="" style={{ height: 34, width: 'auto', maxWidth: 120, objectFit: 'contain' }} /> : null}
          <div style={{ minWidth: 0 }}>
            <div className={styles.lockCompany}>{companyName}</div>
            <div className={styles.lockRef}>{reference}</div>
          </div>
        </div>
        <button
          type="button"
          className={styles.exit}
          aria-label="Exit signing. Press and hold to return to HighMast."
          onPointerDown={(e) => {
            e.preventDefault()
            startHold()
          }}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            // Keyboard users: Enter held is not possible, so ask once.
            if ((e.key === 'Enter' || e.key === ' ') && window.confirm('Leave the signing screen?')) onExit()
          }}
        >
          <span className={styles.exitFill} style={{ transform: `scaleX(${hold})` }} />
          <span style={{ position: 'relative' }}>{hold > 0 ? 'Keep holding' : 'Hold to exit'}</span>
        </button>
      </div>

      <div className={styles.lockBody}>
        <div style={{ fontSize: 20, fontWeight: 800 }}>{title}</div>
        <div className={styles.lockItems} aria-label="Items handed over">
          {items.map((i, idx) => (
            <div key={`${i.name}-${idx}`} className={styles.lockItem}>
              <span style={{ overflowWrap: 'anywhere' }}>{i.name}</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{i.qty}</strong>
            </div>
          ))}
          {!items.length ? <div className={styles.lockItem}>No items listed</div> : null}
        </div>
        <div style={{ display: 'grid', gap: 8, minHeight: 0, gridTemplateRows: 'auto minmax(0, 1fr)' }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 14, fontWeight: 600, color: '#374151' }}>
            Your name
            <input
              className={styles.lockInput}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              autoCapitalize="words"
              enterKeyHint="done"
              maxLength={200}
              disabled={Boolean(pending.current) || busy}
              placeholder="Full name of the person receiving"
            />
          </label>
          <TouchSignaturePad ref={pad} onChange={setEmpty} />
        </div>
        <div className={styles.lockActions} style={{ flexWrap: 'wrap' }}>
          {error ? (
            <div role="alert" style={{ flex: '1 1 100%', color: '#b42318', fontWeight: 700, fontSize: 15 }}>
              Connection lost. The signature is safe on this phone. Tap Retry Save.
            </div>
          ) : null}
          {!pending.current ? (
            <button type="button" className={styles.lockBtn} onClick={() => pad.current?.clear()} disabled={busy || empty}>
              Clear
            </button>
          ) : null}
          <button type="button" className={`${styles.lockBtn} ${styles.lockBtnPrimary}`} onClick={() => void confirm()} disabled={!ready || busy}>
            {busy ? 'Saving...' : pending.current ? 'Retry Save' : 'Confirm & Sign'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
