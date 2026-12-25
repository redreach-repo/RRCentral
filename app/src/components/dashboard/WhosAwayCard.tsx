import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import { addDays } from '../../lib/timesheets'
import { leaveTypeLabel, whoIsAway, type AwayRow } from '../../lib/mySpace'
import { loadTeamAway } from '../../lib/mySpaceStore'
import { cardStyle, colors, sectionTitleStyle } from '../../lib/uiStyles'

const SHOW = 6

function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/**
 * Home: who is away today and in the next two weeks (approved leave only).
 * Hidden until the My Space SQL is on the database or when nobody is away.
 * Managers see the leave type; everyone else just sees "Away".
 */
export default function WhosAwayCard() {
  const [rows, setRows] = useState<AwayRow[] | null>(null)

  useEffect(() => {
    let live = true
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
    loadTeamAway(today, addDays(today, 14))
      .then((r) => live && setRows(r))
      .catch(() => live && setRows(null))
    return () => {
      live = false
    }
  }, [])

  if (!rows || rows.length === 0) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
  const { today: now, soon } = whoIsAway(rows, today)

  return (
    <section style={cardStyle} aria-labelledby="whos-away-title">
      <h2 id="whos-away-title" style={{ ...sectionTitleStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
        <CalendarDays size={18} aria-hidden="true" /> Who&apos;s away
      </h2>
      <div style={{ display: 'grid', gap: 8 }}>
        <div>
          <div style={{ color: colors.muted, fontSize: 12 }}>Today</div>
          {now.length === 0 ? <div>Everyone is in.</div> : null}
          {now.slice(0, SHOW).map((r) => (
            <div key={`${r.employee_id}-${r.starts_on}`}>
              {r.full_name} <span style={{ color: colors.muted, fontSize: 12 }}>{leaveTypeLabel(r.leave_type)}, back after {shortDate(r.ends_on)}</span>
            </div>
          ))}
        </div>
        {soon.length ? (
          <div>
            <div style={{ color: colors.muted, fontSize: 12 }}>Next two weeks</div>
            {soon.slice(0, SHOW).map((r) => (
              <div key={`${r.employee_id}-${r.starts_on}`}>
                {r.full_name}{' '}
                <span style={{ color: colors.muted, fontSize: 12 }}>
                  {shortDate(r.starts_on)} to {shortDate(r.ends_on)}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <Link to="/my-space?tab=time-off" style={{ fontSize: 13 }}>
          Team calendar and my time off
        </Link>
      </div>
    </section>
  )
}
