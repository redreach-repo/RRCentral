import type { CSSProperties } from 'react'
import { statusFamily } from '../lib/statusFamily'

const pillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '2px 9px',
  borderRadius: 'var(--radius-pill, 999px)',
  fontSize: 'var(--text-caption, 0.75rem)',
  fontWeight: 600,
  whiteSpace: 'nowrap',
  lineHeight: 1.5,
}

interface StatusPillProps {
  status: string
}

export default function StatusPill({ status }: StatusPillProps) {
  const family = statusFamily(status)

  return (
    <span
      data-status-family={family}
      style={{
        ...pillStyle,
        background: `var(--status-${family}-bg)`,
        color: `var(--status-${family}-fg)`,
      }}
    >
      {status || '-'}
    </span>
  )
}
