import type { CSSProperties } from 'react'
import { CheckCircle2, Info, X, XCircle } from 'lucide-react'

export type ToastType = 'success' | 'error' | 'info'

interface ToastProps {
  message: string
  type: ToastType
  onClose: () => void
}

/** Status colour for the icon and edge; the toast body stays a neutral material. */
const typeStyles: Record<ToastType, { tone: string; Icon: typeof Info }> = {
  success: { tone: 'var(--success)', Icon: CheckCircle2 },
  error: { tone: 'var(--danger)', Icon: XCircle },
  info: { tone: 'var(--info)', Icon: Info },
}

export default function Toast({ message, type, onClose }: ToastProps) {
  const t = typeStyles[type]
  const Icon = t.Icon

  const style: CSSProperties = {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    padding: '12px 14px',
    borderRadius: 'var(--radius-lg, 14px)',
    background: 'var(--surface-overlay)',
    border: '1px solid var(--border)',
    boxShadow: 'var(--elevation-mid)',
    backdropFilter: 'var(--material-blur)',
    color: 'var(--text)',
    pointerEvents: 'auto',
    animation: 'rrToastIn var(--duration-base) var(--ease-out)',
  }

  return (
    <div style={style} role={type === 'error' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden style={{ color: t.tone, flexShrink: 0, marginTop: 1 }} />
      <div style={{ flex: 1, fontSize: 'var(--text-secondary-size, 0.8125rem)', lineHeight: 1.45 }}>{message}</div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Dismiss"
        style={{
          background: 'transparent',
          border: 'none',
          color: 'var(--text-muted)',
          cursor: 'pointer',
          padding: 4,
          margin: -2,
          borderRadius: 'var(--radius-xs, 6px)',
          display: 'inline-flex',
        }}
      >
        <X size={14} />
      </button>
    </div>
  )
}
