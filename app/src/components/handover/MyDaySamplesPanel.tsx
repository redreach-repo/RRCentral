import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FlaskConical } from 'lucide-react'
import {
  daysBetween,
  dubaiToday,
  itemsSummary,
  myDaySamples,
  pickupReminderMessage,
  salesCheckInMessage,
  waLink,
} from '../../lib/handover/fieldHandover'
import { clientName, listSamples, type SampleLoan } from '../../lib/handover/handoverStore'
import { useAuth } from '../../contexts/AuthContext'
import { roleAtLeast } from '../../lib/permissions'
import { colors } from '../../lib/pageStyles'

const ACTION_LABEL: Record<string, string> = {
  approved_for_quote: 'Client approved: send a quote',
  ready_for_pickup: 'Client says ready for pickup',
}

/**
 * My Day: overdue samples and samples the client acted on from the receipt,
 * each with one-tap Sales Check-in and Pickup Reminder WhatsApp messages.
 * Shows nothing until the Field Handover SQL is run or when all is clear.
 */
export default function MyDaySamplesPanel() {
  const { userRole } = useAuth()
  const [rows, setRows] = useState<{ overdue: SampleLoan[]; actions: SampleLoan[] }>({ overdue: [], actions: [] })
  const allowed = roleAtLeast(userRole, 'sales')

  useEffect(() => {
    if (!allowed) return
    let live = true
    listSamples()
      .then((list) => {
        if (live) setRows(myDaySamples(list))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [allowed])

  const total = rows.overdue.length + rows.actions.length
  if (!allowed || !total) return null
  const today = dubaiToday()

  const btn = {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 44,
    padding: '0 12px',
    borderRadius: 10,
    fontSize: 13,
    fontWeight: 600,
    textDecoration: 'none',
  } as const

  function row(s: SampleLoan, note: string) {
    const summary = itemsSummary(s.sample_loan_items || [], 3)
    const who = s.contact_name || s.recipient_name
    return (
      <li key={s.id} style={{ display: 'grid', gap: 6, padding: '10px 0', borderTop: `1px solid ${colors.border}` }}>
        <Link to={`/samples?id=${encodeURIComponent(s.id)}`} style={{ color: colors.text, textDecoration: 'none' }}>
          <strong>{clientName(s)}</strong> <span style={{ color: colors.muted }}>{s.sample_code}</span>
          <div style={{ fontSize: 13, color: colors.muted }}>
            {summary} · {note}
          </div>
        </Link>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a
            href={waLink(s.contact_phone, salesCheckInMessage(who, summary, s.given_at))}
            target="_blank"
            rel="noopener noreferrer"
            style={{ ...btn, background: '#1f8f4e', color: '#fff' }}
          >
            Sales Check-in
          </a>
          <a
            href={waLink(s.contact_phone, pickupReminderMessage(who, summary, s.given_at))}
            target="_blank"
            rel="noopener noreferrer"
            style={{ ...btn, border: `1px solid ${colors.border}`, color: colors.text }}
          >
            Pickup Reminder
          </a>
        </div>
      </li>
    )
  }

  return (
    <section
      aria-label="Samples to follow up"
      style={{ border: `1px solid ${colors.border}`, background: colors.card, borderRadius: 14, padding: '12px 14px' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FlaskConical size={16} style={{ color: colors.warn }} aria-hidden /> Samples to follow up ({total})
        </strong>
        <Link to="/samples?f=overdue" style={{ fontSize: 13, color: colors.accentText }}>
          Open Samples
        </Link>
      </div>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
        {rows.actions.map((s) => row(s, ACTION_LABEL[s.client_action_status || ''] || 'Client replied'))}
        {rows.overdue.slice(0, 8).map((s) => row(s, `${daysBetween(s.return_due_date, today)} day${daysBetween(s.return_due_date, today) === 1 ? '' : 's'} overdue`))}
      </ul>
    </section>
  )
}
