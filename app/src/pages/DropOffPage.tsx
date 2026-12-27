import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, RotateCcw } from 'lucide-react'
import BottomActionBar from '../components/handover/BottomActionBar'
import CompressedPhotoCapture, { type LocalPhoto } from '../components/handover/CompressedPhotoCapture'
import TouchSignaturePad, { type SignaturePadHandle } from '../components/handover/TouchSignaturePad'
import styles from '../components/handover/handover.module.css'
import { formatDubai } from '../lib/handover/fieldHandover'
import { uploadToSignedUrl } from '../lib/handover/handoverStore'
import { clearPending, getPending, savePending } from '../lib/handover/pendingSave'
import { callHandover, handoverTokenFromLocation } from '../lib/handover/publicApi'

type View = {
  company: { name: string }
  reference: string
  kind: 'sample' | 'return' | 'delivery'
  client: string
  site: string
  items: Array<{ name: string; qty: number }>
  expires_at: string
}

type Upload = { kind: 'signature' | 'photo'; path: string; token: string }

/**
 * Public Driver / Courier Drop-Off page (no sign in). The driver sees the
 * reference, the items and quantities (never prices), takes a photo, types
 * the receiver's name and has them sign. Files go straight from the phone to
 * private storage with one-time signed upload URLs. The link works once.
 */
export default function DropOffPage() {
  const [token] = useState(() => handoverTokenFromLocation(window.location.hash, window.location.search))
  const [view, setView] = useState<View | null>(null)
  const [fatal, setFatal] = useState('')
  const [photos, setPhotos] = useState<LocalPhoto[]>([])
  const [recipient, setRecipient] = useState('')
  const [empty, setEmpty] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ at: string; emailed: boolean } | null>(null)
  const pad = useRef<SignaturePadHandle>(null)
  /** Kept after a failed save so Retry never asks for a new signature. */
  const signature = useRef<Blob | null>(null)
  const gps = useRef<{ lat: number; lng: number; accuracy: number } | null>(null)
  const pendingKey = token ? `dropoff:${token.slice(0, 12)}` : ''

  useEffect(() => {
    document.title = 'Drop-off'
    void (async () => {
      const r = await callHandover<View>(token, 'view')
      if (!r.ok) {
        setFatal(r.message)
        return
      }
      setView(r.data)
      // A save that failed earlier on this phone: bring it back.
      const p = pendingKey ? await getPending(pendingKey) : null
      if (p) {
        setRecipient(String(p.payload.recipient || ''))
        signature.current = p.blobs.find((b) => b.name === 'signature')?.blob || null
        setPhotos(
          p.blobs
            .filter((b) => b.name.startsWith('photo'))
            .map((b, i) => ({
              id: `restored-${i}`,
              blob: b.blob,
              type: b.blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp',
              ext: b.blob.type === 'image/jpeg' ? 'jpg' : 'webp',
              preview: URL.createObjectURL(b.blob),
            })),
        )
        if (signature.current) setError('Connection lost - Retry Save. The signature is kept on this phone.')
      }
    })()
    // GPS is a nice-to-have: asked once, never blocks the drop-off.
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          gps.current = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }
        },
        () => undefined,
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 },
      )
    }
  }, [token, pendingKey])

  async function submit() {
    setError('')
    if (recipient.trim().length < 2) {
      setError('Enter the name of the person receiving.')
      return
    }
    if (!signature.current) {
      if (!pad.current || pad.current.isEmpty()) {
        setError('Ask the receiver to sign in the box.')
        return
      }
      signature.current = await pad.current.toBlob()
    }
    setBusy(true)
    try {
      await savePending({
        key: pendingKey,
        kind: view?.kind === 'delivery' ? 'delivery' : view?.kind === 'return' ? 'sample_return' : 'sample_handover',
        createdAt: new Date().toISOString(),
        payload: { recipient: recipient.trim() },
        blobs: [{ name: 'signature', blob: signature.current }, ...photos.map((p, i) => ({ name: `photo${i}`, blob: p.blob }))],
      })
      const ext = photos.some((p) => p.ext === 'jpg') ? 'jpg' : 'webp'
      const urls = await callHandover<{ uploads: Upload[] }>(token, 'upload_urls', { photos: photos.length, photo_ext: ext })
      if (!urls.ok) throw Object.assign(new Error(urls.message), { status: urls.status })
      const sig = urls.data.uploads.find((u) => u.kind === 'signature')
      const photoSlots = urls.data.uploads.filter((u) => u.kind === 'photo')
      if (!sig) throw new Error('Could not prepare the upload. Try again.')
      await uploadToSignedUrl(sig.path, sig.token, signature.current, 'image/png')
      for (let i = 0; i < photoSlots.length && i < photos.length; i += 1) {
        await uploadToSignedUrl(photoSlots[i].path, photoSlots[i].token, photos[i].blob, photos[i].type)
      }
      const r = await callHandover<{ ok: boolean; emailed: boolean }>(token, 'submit', {
        recipient_name: recipient.trim(),
        signature_path: sig.path,
        photo_paths: photoSlots.slice(0, photos.length).map((p) => p.path),
        gps: gps.current,
      })
      if (!r.ok) throw Object.assign(new Error(r.message), { status: r.status })
      await clearPending(pendingKey)
      setDone({ at: new Date().toISOString(), emailed: r.data.emailed })
    } catch (e) {
      const status = (e as { status?: number }).status || 0
      if (status === 410 || status === 404) {
        await clearPending(pendingKey)
        setFatal(e instanceof Error ? e.message : 'This link can no longer be used.')
      } else {
        setError('Connection lost - Retry Save. The signature is kept on this phone, no need to sign again.')
      }
    } finally {
      setBusy(false)
    }
  }

  if (fatal) {
    return (
      <div className={styles.public}>
        <div className={styles.publicWrap}>
          <div className={styles.receiptCard}>
            <h1 className={styles.title}>Drop-off link</h1>
            <p className={`${styles.notice} ${styles.noticeWarn}`}>{fatal}</p>
          </div>
        </div>
      </div>
    )
  }

  if (!view) {
    return (
      <div className={styles.public}>
        <div className={styles.publicWrap}>
          <p className={styles.muted}>Loading the drop-off...</p>
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div className={styles.public}>
        <div className={styles.publicWrap}>
          <div className={styles.receiptCard} style={{ textAlign: 'center' }}>
            <CheckCircle2 size={56} style={{ margin: '0 auto', color: 'var(--success, #1f8f4e)' }} aria-hidden />
            <h1 className={styles.title}>Signed and saved</h1>
            <p className={styles.sub}>
              {view.reference} received by {recipient.trim()} on {formatDubai(done.at)}.
            </p>
            <p className={styles.muted}>
              {done.emailed ? 'A signed receipt was emailed to the client.' : `${view.company.name} has been told.`} This link is now closed.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const heading = view.kind === 'return' ? 'Pickup' : view.kind === 'delivery' ? 'Delivery' : 'Sample drop-off'
  return (
    <div className={styles.public}>
      <div className={styles.publicWrap}>
        <div className={styles.receiptCard}>
          <div>
            <p className={styles.muted} style={{ margin: 0 }}>{view.company.name}</p>
            <h1 className={styles.title}>
              {heading} {view.reference}
            </h1>
            {view.client ? <p className={styles.sub}>For {view.client}{view.site ? `, ${view.site}` : ''}</p> : null}
          </div>
          <div>
            {view.items.map((it, i) => (
              <div key={`${it.name}-${i}`} className={styles.itemRow}>
                <span style={{ fontWeight: 600 }}>{it.name}</span>
                <span style={{ fontWeight: 800, fontSize: 18 }}>x {it.qty}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={styles.receiptCard}>
          <strong>1. Photo at the drop-off</strong>
          <CompressedPhotoCapture photos={photos} onChange={setPhotos} max={3} big />
        </div>

        <div className={styles.receiptCard}>
          <label className={styles.field}>
            2. Name of the person receiving
            <input
              className={styles.input}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              autoComplete="name"
              autoCapitalize="words"
              enterKeyHint="done"
              placeholder="Full name"
            />
          </label>
          <strong>3. Receiver signs here</strong>
          {signature.current ? (
            <div className={styles.notice}>
              Signature kept on this phone.{' '}
              <button
                type="button"
                className={styles.pill}
                onClick={() => {
                  signature.current = null
                  setError('')
                  setEmpty(true)
                }}
              >
                <RotateCcw size={14} aria-hidden /> Sign again
              </button>
            </div>
          ) : (
            <>
              <TouchSignaturePad ref={pad} onChange={setEmpty} />
              <button type="button" className={styles.pill} onClick={() => pad.current?.clear()} disabled={empty} style={{ width: 'fit-content' }}>
                Clear
              </button>
            </>
          )}
          <p className={styles.muted}>Time is recorded automatically ({formatDubai(new Date().toISOString())}).</p>
        </div>

        {error ? <p className={`${styles.notice} ${styles.noticeDanger}`} role="alert">{error}</p> : null}
      </div>
      <BottomActionBar aboveTabBar={false}>
        <button type="button" className={`${styles.big} ${styles.primary}`} onClick={() => void submit()} disabled={busy}>
          {busy ? 'Saving...' : error ? 'Retry Save' : 'Confirm & Sign'}
        </button>
      </BottomActionBar>
    </div>
  )
}
