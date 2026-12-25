import type { CSSProperties } from 'react'
import {
  buttonDangerStyle,
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  inputStyle,
  labelStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from './uiStyles'

/** Prefer design tokens; keep semantic status colours separate from brand. */
export const colors = {
  bg: 'var(--bg)',
  card: 'var(--card)',
  border: 'var(--border)',
  accent: 'var(--primary)',
  /** Brand red for text and links: lifted in dark mode so it stays readable. */
  accentText: 'var(--primary-text)',
  text: 'var(--text)',
  muted: 'var(--muted)',
  muted2: 'var(--muted-2)',
  danger: 'var(--danger)',
  success: 'var(--success)',
  warn: 'var(--warn)',
  info: 'var(--info)',
} as const

/* Legacy page kit: now a thin layer over the shared uiStyles primitives so
   these pages follow the same Apple-style look in light and dark. */
export const page: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 24,
  minHeight: 0,
}

export const pageHeader: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
}

export const pageTitle: CSSProperties = {
  margin: 0,
  fontSize: 'clamp(1.625rem, 1.2rem + 1vw, 2rem)',
  fontWeight: 700,
  color: colors.text,
  letterSpacing: 'var(--tracking-title, -0.028em)',
  lineHeight: 1.1,
}

export const pageSub: CSSProperties = {
  margin: '6px 0 0',
  fontSize: '0.9375rem',
  color: colors.muted,
}

export const card: CSSProperties = { ...cardStyle }

export const btn: CSSProperties = { ...buttonSecondaryStyle }

export const btnPrimary: CSSProperties = { ...buttonPrimaryStyle }

export const btnDanger: CSSProperties = { ...buttonDangerStyle }

export const btnGhost: CSSProperties = {
  ...buttonSecondaryStyle,
  background: 'transparent',
}

export const input: CSSProperties = { ...inputStyle }

export const label: CSSProperties = { ...labelStyle }

export const tableWrap: CSSProperties = { ...tableWrapStyle }

export const table: CSSProperties = { ...tableStyle, minWidth: 0 }

export const th: CSSProperties = { ...thStyle }

export const td: CSSProperties = { ...tdStyle }

export const overlay: CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'var(--scrim, rgba(0,0,0,0.4))',
  backdropFilter: 'blur(6px)',
  zIndex: 100,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
}

export const modal: CSSProperties = {
  background: 'var(--surface-overlay, var(--card))',
  border: '1px solid var(--card-border, var(--border))',
  borderRadius: 'var(--radius-xl, 22px)',
  width: '100%',
  maxWidth: 560,
  maxHeight: '90vh',
  overflow: 'auto',
  boxShadow: 'var(--elevation-high)',
}

export const modalLarge: CSSProperties = {
  ...modal,
  maxWidth: 920,
}

export const modalHeader: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '18px 22px',
  borderBottom: `1px solid ${colors.border}`,
  position: 'sticky',
  top: 0,
  background: 'var(--surface-overlay, var(--card))',
  zIndex: 1,
}

export const modalBody: CSSProperties = {
  padding: 22,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
}

export const modalFooter: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  justifyContent: 'flex-end',
  padding: '14px 22px',
  borderTop: `1px solid ${colors.border}`,
  position: 'sticky',
  bottom: 0,
  background: 'var(--surface-overlay, var(--card))',
}

export const formGrid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  gap: 14,
}

export const emptyState: CSSProperties = {
  textAlign: 'center',
  padding: '56px 24px',
  color: colors.muted,
  fontSize: '0.9375rem',
}

export const errorBanner: CSSProperties = {
  padding: '12px 16px',
  borderRadius: 'var(--radius-md, 12px)',
  background: 'var(--status-danger-bg)',
  border: '1px solid transparent',
  color: 'var(--status-danger-fg)',
  fontSize: '0.875rem',
}

export const pill = (bg: string, fg: string): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  padding: '3px 10px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 600,
  background: bg,
  color: fg,
  whiteSpace: 'nowrap',
})

type Family = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
const tone = (f: Family): CSSProperties => pill(`var(--status-${f}-bg)`, `var(--status-${f}-fg)`)

export function quoteStatusStyle(status: string): CSSProperties {
  const s = status.toLowerCase()
  if (s === 'finalized' || s === 'sent') return tone('info')
  if (s === 'awarded') return tone('success')
  if (s === 'not awarded') return tone('danger')
  if (s === 'expired') return tone('warning')
  return tone('neutral')
}

export function paymentStatusStyle(status: string): CSSProperties {
  const s = status.toLowerCase()
  if (s === 'paid') return tone('success')
  if (s === 'partial') return tone('warning')
  if (s === 'overdue') return tone('danger')
  return tone('neutral')
}
