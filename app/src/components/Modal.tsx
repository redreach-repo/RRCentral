import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { colors } from '../lib/uiStyles'
import { useCompactCrm } from '../hooks/useMediaQuery'
import { focusFirst, trapTabKey } from '../lib/focusTrap'

interface ModalProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  width?: number | string
}

const overlayStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'var(--scrim)',
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  zIndex: 10000,
  padding:
    'max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',
  overflowY: 'auto',
  WebkitOverflowScrolling: 'touch',
  animation: 'rrFadeIn var(--duration-base) var(--ease-out)',
}

/** How long the close animation runs before the dialog leaves the page. */
const EXIT_MS = 160

const cardStyle: CSSProperties = {
  background: 'var(--surface-overlay)',
  border: `1px solid ${colors.border}`,
  borderRadius: 'var(--radius-xl, 20px)',
  width: '100%',
  maxHeight: '90dvh',
  overflow: 'auto',
  boxShadow: 'var(--elevation-high)',
  animation: 'rrRiseIn var(--duration-slow) var(--ease-out)',
  marginTop: 'min(8vh, 64px)',
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '18px 18px 14px 24px',
  borderBottom: '1px solid transparent',
  position: 'sticky',
  top: 0,
  background: 'var(--surface-overlay)',
  zIndex: 1,
}

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: '1.25rem',
  fontWeight: 700,
  letterSpacing: 'var(--tracking-section, -0.01em)',
  color: colors.text,
  lineHeight: 1.25,
  minWidth: 0,
  wordBreak: 'break-word',
}

const closeBtnStyle: CSSProperties = {
  background: 'var(--fill-selected)',
  border: 'none',
  color: colors.muted,
  cursor: 'pointer',
  padding: 6,
  borderRadius: 'var(--radius-pill, 999px)',
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
}

export default function Modal({ open, title, onClose, children, width = 520 }: ModalProps) {
  const compact = useCompactCrm()
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)
  // Keep the latest onClose in a ref so the open effect below runs only when
  // the modal opens or closes. Callers often pass an inline arrow, which is a
  // new function on every render; if it were an effect dependency, every
  // keystroke in a field would re-run the effect and move focus back to the
  // first focusable element (the X close button).
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Keep the dialog on screen briefly after it closes so it leaves the way it
  // came. It is inert while leaving, so input is never blocked by it.
  const [leaving, setLeaving] = useState(false)
  const lastChildren = useRef<ReactNode>(children)
  const lastTitle = useRef(title)
  const wasOpen = useRef(open)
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
      if (panel) trapTabKey(e, panel)
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const t = window.setTimeout(() => {
      if (panel) focusFirst(panel)
    }, 20)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
      previouslyFocused.current?.focus?.()
    }
  }, [open])

  if ((!open && !leaving) || typeof document === 'undefined') return null
  const closing = !open

  const maxWidth =
    compact
      ? '100%'
      : typeof width === 'number'
        ? `min(${width}px, 100%)`
        : width

  return createPortal(
    <div
      style={{
        ...overlayStyle,
        padding: compact
          ? 'max(0px, env(safe-area-inset-top)) 0 max(0px, env(safe-area-inset-bottom)) 0'
          : overlayStyle.padding,
        alignItems: compact ? 'stretch' : 'flex-start',
        ...(closing
          ? { opacity: 0, pointerEvents: 'none', transition: `opacity ${EXIT_MS}ms var(--ease-in)`, animation: 'none' }
          : null),
      }}
      onClick={(e) => {
        if (!closing && e.target === e.currentTarget) onClose()
      }}
      role="presentation"
      inert={closing || undefined}
    >
      <div
        ref={panelRef}
        style={{
          ...cardStyle,
          maxWidth,
          borderRadius: compact ? 0 : cardStyle.borderRadius,
          maxHeight: compact ? '100dvh' : '90dvh',
          minHeight: compact ? '100dvh' : undefined,
          marginTop: compact ? 0 : cardStyle.marginTop,
          ...(closing
            ? {
                transform: 'translateY(8px) scale(0.98)',
                transition: `transform ${EXIT_MS}ms var(--ease-in)`,
                animation: 'none',
              }
            : null),
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div style={headerStyle}>
          <h2 id={titleId} style={titleStyle}>
            {closing ? lastTitle.current : title}
          </h2>
          <button type="button" style={closeBtnStyle} onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div style={{ padding: compact ? '4px 16px 16px' : '4px 24px 24px' }}>{closing ? lastChildren.current : children}</div>
      </div>
    </div>,
    document.body,
  )
}
