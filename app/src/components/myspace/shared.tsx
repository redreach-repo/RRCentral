import type { CSSProperties, ReactNode } from 'react'
import { buttonSecondaryStyle, cardStyle, colors } from '../../lib/uiStyles'
import { MySpaceSetupNeeded } from '../../lib/mySpaceStore'
import { errorMessage } from '../../lib/errors'

export const smallBtn: CSSProperties = { ...buttonSecondaryStyle, padding: '5px 10px', fontSize: 12 }
export const meta: CSSProperties = { color: colors.muted, fontSize: 12 }
export const grid2: CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }

export function chip(active: boolean): CSSProperties {
  return {
    ...smallBtn,
    borderRadius: 999,
    background: active ? colors.accent : 'transparent',
    color: active ? colors.accentText : colors.text,
  }
}

export const TONE: Record<string, string> = {
  danger: 'var(--danger)',
  warn: 'var(--warn)',
  notice: 'var(--warn)',
  ok: 'var(--success)',
  none: 'var(--muted, #888)',
}

const STATUS_TONE: Record<string, string> = {
  pending: 'var(--warn)',
  submitted: 'var(--warn)',
  approved: 'var(--success)',
  paid: 'var(--success)',
  rejected: 'var(--danger)',
  canceled: 'var(--muted, #888)',
  draft: 'var(--muted, #888)',
}

export function StatusTag({ status, label }: { status: string; label?: string }) {
  const c = STATUS_TONE[status] || 'var(--muted, #888)'
  return (
    <span style={{ border: `1px solid ${c}`, color: c, borderRadius: 999, padding: '1px 8px', fontSize: 12, whiteSpace: 'nowrap' }}>
      {label || (status === 'canceled' ? 'Cancelled' : status.charAt(0).toUpperCase() + status.slice(1))}
    </span>
  )
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section style={{ ...cardStyle, display: 'grid', gap: 12 }} aria-label={title}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  )
}

/** Friendly text for a load error: the "SQL not run yet" case gets its own message. */
export function loadErrorText(e: unknown, what: string): string {
  if (e instanceof MySpaceSetupNeeded) return e.message
  return errorMessage(e, `Could not load ${what}`)
}

export function Notice({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' | 'danger' }) {
  const c = tone === 'danger' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : colors.muted
  return <p style={{ margin: 0, color: c, fontSize: 13 }}>{children}</p>
}

export function todayIso(): string {
  const d = new Date()
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
