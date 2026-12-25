import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BellRing } from 'lucide-react'
import { StatusTag } from '../myspace/shared'
import type { MorningBriefing } from '../../lib/phase4/alerts'
import { invokeFn } from '../../lib/phase4/invoke'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'
import { cardStyle, colors } from '../../lib/uiStyles'

const TONE = { critical: 'rejected', warning: 'pending', info: 'draft' } as const

/**
 * Proactive alerts (Phase 4C): expiries in 90/60/30/7 days, overdue invoices and
 * quotes waiting over 5 days, read with the person's own access. Read only.
 */
export default function BriefingCard({ max = 6 }: { max?: number }) {
  const [b, setB] = useState<MorningBriefing | null>(null)

  useEffect(() => {
    if (!isSupabaseConfigured()) return
    let live = true
    invokeFn<{ briefing: MorningBriefing }>('morning-briefing', {})
      .then((r) => {
        if (live) setB(r.briefing)
      })
      .catch(() => {
        // Quiet when the function is not deployed yet: the inbox still works.
      })
    return () => {
      live = false
    }
  }, [])

  if (!b || !b.alerts.length) return null
  return (
    <section aria-label="Coming up" style={{ ...cardStyle, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <BellRing size={18} aria-hidden />
        <strong>Coming up</strong>
        <span style={{ color: colors.muted, fontSize: 13 }}>{b.headline}</span>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {b.alerts.slice(0, max).map((a, i) => (
          <li key={`${a.kind}-${i}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 14 }}>
            <StatusTag status={TONE[a.severity]} label={a.severity === 'critical' ? 'Urgent' : a.severity === 'warning' ? 'Soon' : 'Note'} />
            <Link to={a.href}>{a.title}</Link>
            <span style={{ color: colors.muted, fontSize: 13 }}>{a.detail}</span>
          </li>
        ))}
      </ul>
      {b.suggestedFirstAction ? <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>First: {b.suggestedFirstAction}</p> : null}
    </section>
  )
}
