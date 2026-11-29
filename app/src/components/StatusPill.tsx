import type { CSSProperties } from 'react'

const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  Draft: { bg: 'rgba(156,163,175,0.2)', color: '#9ca3af' },
  Finalized: { bg: 'rgba(59,130,246,0.2)', color: '#60a5fa' },
  Sent: { bg: 'rgba(234,179,8,0.2)', color: '#facc15' },
  Awarded: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  'Not awarded': { bg: 'rgba(239,68,68,0.2)', color: '#f87171' },
  Expired: { bg: 'rgba(249,115,22,0.2)', color: '#fb923c' },
  Superseded: { bg: 'rgba(168,85,247,0.2)', color: '#c084fc' },
  Issued: { bg: 'rgba(59,130,246,0.2)', color: '#60a5fa' },
  Delivered: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  Pending: { bg: 'rgba(234,179,8,0.2)', color: '#facc15' },
  Partial: { bg: 'rgba(249,115,22,0.2)', color: '#fb923c' },
  'Partly paid': { bg: 'rgba(249,115,22,0.2)', color: '#fb923c' },
  'Credit note': { bg: 'rgba(148,163,184,0.2)', color: '#94a3b8' },
  Credited: { bg: 'rgba(148,163,184,0.2)', color: '#94a3b8' },
  Paid: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  Overdue: { bg: 'rgba(239,68,68,0.2)', color: '#f87171' },
  // Client POs
  Open: { bg: 'rgba(59,130,246,0.2)', color: '#60a5fa' },
  Fulfilled: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  Canceled: { bg: 'rgba(239,68,68,0.2)', color: '#f87171' },
  // Supplier advances (Open shares the Client PO colour)
  'Part applied': { bg: 'rgba(249,115,22,0.2)', color: '#fb923c' },
  Applied: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  // Service contracts (Draft shares the colour above)
  Active: { bg: 'rgba(34,197,94,0.2)', color: '#4ade80' },
  'On hold': { bg: 'rgba(249,115,22,0.2)', color: '#fb923c' },
  Ended: { bg: 'rgba(156,163,175,0.2)', color: '#9ca3af' },
}

const pillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '3px 10px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  lineHeight: 1.4,
}

interface StatusPillProps {
  status: string
}

export default function StatusPill({ status }: StatusPillProps) {
  const colors = STATUS_COLORS[status] ?? {
    bg: 'rgba(156,163,175,0.2)',
    color: '#9ca3af',
  }

  return (
    <span style={{ ...pillStyle, background: colors.bg, color: colors.color }}>
      {status || '—'}
    </span>
  )
}
