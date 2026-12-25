import type { CSSProperties } from 'react'
import { checkCsvExport, requestCsvExport } from './exportPolicy'

/** Shared CRM chrome: reads HighMast design tokens (see styles/tokens.css). */
export const colors = {
  bg: 'var(--bg)',
  card: 'var(--card)',
  border: 'var(--border)',
  borderStrong: 'var(--border-strong)',
  accent: 'var(--primary)',
  /** Brand red for text and links: lifted in dark mode so it stays readable. */
  accentText: 'var(--primary-text)',
  text: 'var(--text)',
  muted: 'var(--muted)',
  muted2: 'var(--muted-2)',
  tertiary: 'var(--text-tertiary)',
  raised: 'var(--surface-raised)',
  sunken: 'var(--surface-sunken)',
  overlay: 'var(--surface-overlay)',
  hover: 'var(--fill-hover)',
  selected: 'var(--fill-selected)',
  danger: 'var(--danger)',
  success: 'var(--success)',
  warn: 'var(--warn)',
}

/** Lined-up digits for money, quantities, dates, KPIs and timers. */
export const numStyle: CSSProperties = {
  fontVariantNumeric: 'tabular-nums',
}

/** A money or quantity table cell: tabular digits, aligned to the end. */
export const moneyCellStyle: CSSProperties = {
  fontVariantNumeric: 'tabular-nums',
  textAlign: 'right',
  whiteSpace: 'nowrap',
}

export const pageStyle: CSSProperties = {
  padding: 0,
  color: colors.text,
  minHeight: '100%',
  width: '100%',
  maxWidth: '100%',
  overflowX: 'hidden',
}

export const formGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  gap: 12,
}

export const dualPanelGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
  gap: 16,
}

export const kpiGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
  gap: 12,
  marginBottom: 24,
}

/** Grouped card: white (or raised dark) on the grey canvas, soft edge. */
export const cardStyle: CSSProperties = {
  background: colors.card,
  border: '1px solid var(--card-border)',
  borderRadius: 'var(--radius-lg, 16px)',
  padding: 'calc(var(--space-card, 18px) + 2px)',
  boxShadow: 'var(--elevation-low)',
}

/** KPI tile: one clear number with tabular digits and a short label. */
export const kpiTileStyle: CSSProperties = {
  ...cardStyle,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
}

export const kpiValueStyle: CSSProperties = {
  fontSize: '1.875rem',
  fontWeight: 700,
  letterSpacing: 'var(--tracking-title, -0.02em)',
  lineHeight: 1.15,
  fontVariantNumeric: 'tabular-nums',
  color: colors.text,
}

export const kpiLabelStyle: CSSProperties = {
  fontSize: 'var(--text-caption, 0.75rem)',
  fontWeight: 550,
  color: colors.muted,
}

export const pageTitleStyle: CSSProperties = {
  fontSize: 'var(--text-page-title, 2rem)',
  fontWeight: 700,
  letterSpacing: 'var(--tracking-title, -0.02em)',
  lineHeight: 'var(--leading-tight, 1.2)',
  margin: '0 0 6px',
}

export const pageSubtitleStyle: CSSProperties = {
  fontSize: 'var(--text-body, 0.875rem)',
  color: colors.muted,
  lineHeight: 'var(--leading-body, 1.5)',
  margin: '0 0 24px',
}

export const sectionTitleStyle: CSSProperties = {
  fontSize: 'var(--text-section, 1.1875rem)',
  fontWeight: 650,
  letterSpacing: 'var(--tracking-section, -0.018em)',
  lineHeight: 'var(--leading-snug, 1.35)',
  margin: '0 0 14px',
}

const buttonBase: CSSProperties = {
  borderRadius: 'var(--radius-pill, 999px)',
  padding: '10px calc(var(--space-control-x, 14px) + 2px)',
  /* 0 for a mouse (padding gives about 38 px), 44 px for fingers. */
  minHeight: 'var(--control-min-touch, 0px)',
  fontSize: 'var(--text-secondary-size, 0.8125rem)',
  fontWeight: 600,
  lineHeight: 1.2,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  whiteSpace: 'nowrap',
}

/** The one main action on a view: brand red fill. */
export const buttonPrimaryStyle: CSSProperties = {
  ...buttonBase,
  background: 'var(--primary)',
  color: 'var(--on-primary)',
  border: '1px solid transparent',
  boxShadow: 'var(--elevation-low)',
}

/** Everyday actions: a soft grey tinted pill, no outline (Apple style). */
export const buttonSecondaryStyle: CSSProperties = {
  ...buttonBase,
  background: 'var(--fill-selected)',
  color: colors.text,
  border: '1px solid transparent',
  fontWeight: 600,
}

/** Low emphasis actions next to content: no fill until hovered. */
export const buttonTertiaryStyle: CSSProperties = {
  ...buttonBase,
  background: 'transparent',
  color: colors.accentText,
  border: '1px solid transparent',
  fontWeight: 550,
}

/** Destructive actions use the danger colour, never the brand red fill. */
export const buttonDangerStyle: CSSProperties = {
  ...buttonSecondaryStyle,
  color: colors.danger,
  background: 'color-mix(in srgb, var(--danger) 10%, transparent)',
}

export const inputStyle: CSSProperties = {
  width: '100%',
  minHeight: 'var(--control-height, 38px)',
  background: 'var(--surface-2)',
  border: `1px solid ${colors.border}`,
  borderRadius: 'var(--radius-md, 10px)',
  padding: '9px 12px',
  color: colors.text,
  fontSize: 'var(--text-body, 0.875rem)',
  lineHeight: 1.35,
  boxSizing: 'border-box',
}

export const labelStyle: CSSProperties = {
  display: 'block',
  fontSize: 'var(--text-caption, 0.75rem)',
  color: colors.muted,
  marginBottom: 6,
  fontWeight: 550,
}

export const fieldStyle: CSSProperties = {
  marginBottom: 14,
}

export const tableWrapStyle: CSSProperties = {
  overflowX: 'auto',
  width: '100%',
  WebkitOverflowScrolling: 'touch',
  maxWidth: '100%',
  border: '1px solid var(--card-border)',
  borderRadius: 'var(--radius-lg, 16px)',
  background: 'var(--card)',
  boxShadow: 'var(--elevation-low)',
}

export const tableStyle: CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: 'var(--text-secondary-size, 0.8125rem)',
  fontVariantNumeric: 'tabular-nums',
}

export const thStyle: CSSProperties = {
  textAlign: 'left',
  padding: '12px 16px',
  color: colors.muted,
  fontWeight: 600,
  fontSize: 'var(--text-caption, 0.75rem)',
  letterSpacing: '0',
  borderBottom: `1px solid ${colors.border}`,
  whiteSpace: 'nowrap',
  position: 'sticky',
  top: 0,
  background: 'var(--card)',
  backdropFilter: 'var(--material-blur)',
  WebkitBackdropFilter: 'var(--material-blur)',
  zIndex: 1,
}

export const tdStyle: CSSProperties = {
  padding: '13px 16px',
  borderBottom: `1px solid var(--border)`,
  color: colors.text,
  verticalAlign: 'middle',
  lineHeight: 'var(--leading-snug, 1.35)',
}

export const toolbarStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: 18,
}

export const selectStyle: CSSProperties = {
  ...inputStyle,
  width: '100%',
  minWidth: 0,
  cursor: 'pointer',
}

export function formatMoney(amount: number, currency = 'AED'): string {
  const n = Number(amount) || 0
  return `${currency} ${n.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function downloadCsv(filename: string, csv: string) {
  if (!checkCsvExport(filename)) return
  void requestCsvExport(filename, csv).then((ok) => {
    if (ok) saveCsvFile(filename, csv)
  })
}

function saveCsvFile(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function escapeCsv(value: unknown): string {
  const s = String(value ?? '')
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}
