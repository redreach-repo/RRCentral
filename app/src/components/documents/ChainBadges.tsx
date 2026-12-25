import type { CSSProperties } from 'react'
import type { ChainBadge } from '../../lib/documentChain'
import { colors } from '../../lib/uiStyles'

const TONE: Record<ChainBadge['tone'], CSSProperties> = {
  done: { borderColor: colors.success, color: colors.success },
  open: { borderColor: colors.warn, color: colors.warn },
  missing: { borderColor: colors.border, color: colors.muted },
}

/** Quote, Agreement, Signed PDF, Obligations, Contract, Invoiced: one line, steps that apply only. */
export default function ChainBadges({ badges }: { badges: ChainBadge[] }) {
  if (!badges.length) return null
  return (
    <ul aria-label="Revenue chain" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', listStyle: 'none', margin: 0, padding: 0 }}>
      {badges.map((b, i) => (
        <li
          key={b.key}
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '2px 8px',
            borderRadius: 999,
            border: '1px solid',
            ...TONE[b.tone],
          }}
        >
          {i > 0 ? <span aria-hidden="true" style={{ color: colors.muted, marginRight: 4 }}>›</span> : null}
          {b.label}
        </li>
      ))}
    </ul>
  )
}
