import { useRef, useState } from 'react'
import { Camera, ImagePlus, Sparkles, X } from 'lucide-react'
import { compressPhoto } from '../../lib/handover/imageCompress'
import styles from './handover.module.css'

export type LocalPhoto = {
  id: string
  blob: Blob
  type: 'image/webp' | 'image/jpeg'
  ext: 'webp' | 'jpg'
  /** Object URL for the on-phone preview. */
  preview: string
  /** Signed URL once uploaded (optional). */
  signedUrl?: string
}

type Props = {
  photos: LocalPhoto[]
  onChange: (next: LocalPhoto[]) => void
  max?: number
  big?: boolean
  /** Shown after a photo is taken when an AI provider is connected. */
  onSnapToFill?: (photo: LocalPhoto) => void
  snapBusy?: boolean
}

/**
 * Phone camera (rear) or photo library. Every photo is compressed on the
 * phone (max 1200px, quality 0.75, WebP or JPEG) before it goes anywhere.
 */
export default function CompressedPhotoCapture({ photos, onChange, max = 3, big, onSnapToFill, snapBusy }: Props) {
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const room = Math.max(0, max - photos.length)

  async function add(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    setError('')
    const next = [...photos]
    try {
      for (const f of Array.from(files).slice(0, room)) {
        const c = await compressPhoto(f)
        next.push({ id: crypto.randomUUID(), blob: c.blob, type: c.type, ext: c.ext, preview: URL.createObjectURL(c.blob) })
      }
      onChange(next)
    } catch {
      setError('That photo could not be read. Try the camera again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.stack}>
      {room > 0 ? (
        <div className={styles.row} style={{ flexWrap: 'nowrap' }}>
          <button type="button" className={`${styles.big} ${styles.primary} ${big ? styles.camera : ''}`} onClick={() => camera.current?.click()} disabled={busy}>
            <Camera size={big ? 30 : 20} aria-hidden />
            {busy ? 'Compressing...' : photos.length ? 'Another photo' : 'Take photo'}
          </button>
          <button type="button" className={`${styles.big} ${big ? styles.camera : ''}`} style={{ flex: '0 1 40%' }} onClick={() => library.current?.click()} disabled={busy}>
            <ImagePlus size={big ? 26 : 18} aria-hidden />
            Library
          </button>
        </div>
      ) : (
        <p className={styles.muted}>{max} photos added. Remove one to take another.</p>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-hidden tabIndex={-1} onChange={(e) => { void add(e.target.files); e.target.value = '' }} />
      <input ref={library} type="file" accept="image/*" multiple hidden aria-hidden tabIndex={-1} onChange={(e) => { void add(e.target.files); e.target.value = '' }} />
      {error ? <div role="alert" className={`${styles.notice} ${styles.noticeDanger}`}>{error}</div> : null}
      {photos.length ? (
        <div className={styles.photos}>
          {photos.map((p, i) => (
            <div key={p.id} className={styles.photo}>
              <img src={p.signedUrl || p.preview} alt={`Handover photo ${i + 1}`} />
              <button
                type="button"
                className={styles.photoRemove}
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => {
                  URL.revokeObjectURL(p.preview)
                  onChange(photos.filter((x) => x.id !== p.id))
                }}
              >
                <X size={18} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {onSnapToFill && photos.length ? (
        <button type="button" className={styles.big} onClick={() => onSnapToFill(photos[photos.length - 1])} disabled={snapBusy}>
          <Sparkles size={18} aria-hidden /> {snapBusy ? 'Looking at the photo...' : 'Snap-to-Fill items from photo'}
        </button>
      ) : null}
      {photos.length ? (
        <p className={styles.muted}>
          {photos.length} photo{photos.length === 1 ? '' : 's'}, {Math.max(1, Math.ceil(photos.reduce((s, p) => s + p.blob.size, 0) / 1024))} KB in all after compression.
        </p>
      ) : null}
    </div>
  )
}
