import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useCompactCrm } from '../hooks/useMediaQuery'
import { focusFirst, trapTabKey } from '../lib/focusTrap'
import styles from './SideSheet.module.css'

type Props = {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  /**
   * true (default): a modal task. The page dims, focus stays in the sheet
   * and the page does not scroll. false: a parallel panel (for example a
   * record preview) with no scrim, so the page beside it stays usable.
   */
  modal?: boolean
  /** Desktop width in px. Phones always get a full-width bottom sheet. */
  width?: number
}

/** How long the sheet takes to leave before it is removed. */
const EXIT_MS = 200

/**
 * Shared side sheet: right side on desktop, bottom sheet on phones, for
 * record previews and quick edits. Escape closes it and focus returns to
 * whatever opened it.
 */
export default function SideSheet({ open, title, onClose, children, modal = true, width = 440 }: Props) {
  const compact = useCompactCrm()
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [leaving, setLeaving] = useState(false)
  const wasOpen = useRef(open)
  const lastChildren = useRef<ReactNode>(children)
  const lastTitle = useRef(title)
  if (open) {
    lastChildren.current = children
    lastTitle.current = title
  }

  useEffect(() => {
    if (wasOpen.current && !open) {
      setLeaving(true)
      const t = window.setTimeout(() => setLeaving(false), EXIT_MS)
      wasOpen.current = open
      return () => window.clearTimeout(t)
    }
    if (open) setLeaving(false)
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    previouslyFocused.current = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
        return
      }
      if (modal && panel) trapTabKey(e, panel)
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    if (modal) document.body.style.overflow = 'hidden'
    const t = window.setTimeout(() => {
      if (panel) focusFirst(panel)
    }, 20)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      if (modal) document.body.style.overflow = prevOverflow
      previouslyFocused.current?.focus?.()
    }
  }, [open, modal])

  if ((!open && !leaving) || typeof document === 'undefined') return null
  const closing = !open

  const sheetClass = [styles.sheet, compact ? styles.bottom : '', closing ? styles.sheetLeaving : '']
    .filter(Boolean)
    .join(' ')

  return createPortal(
    <>
      {modal ? (
        <div
          className={`${styles.scrim} ${closing ? styles.scrimLeaving : ''}`}
          role="presentation"
          onClick={() => {
            if (!closing) onClose()
          }}
        />
      ) : null}
      <div
        ref={panelRef}
        className={sheetClass}
        style={{ '--sheet-width': `${width}px` } as CSSProperties}
        role="dialog"
        aria-modal={modal ? 'true' : undefined}
        aria-labelledby={titleId}
        tabIndex={-1}
        inert={closing || undefined}
      >
        {compact ? <div className={styles.grabber} aria-hidden /> : null}
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {closing ? lastTitle.current : title}
          </h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className={styles.body}>{closing ? lastChildren.current : children}</div>
      </div>
    </>,
    document.body,
  )
}
