import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BellRing } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { listInAppAlerts, markAlertsRead, type InAppAlert } from '../../lib/alerts'
import { buttonSecondaryStyle, cardStyle, colors, sectionTitleStyle } from '../../lib/uiStyles'

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString()
}

/** In-app alerts (quote approvals, client messages, overdue invoices) on Approvals and tasks. */
export default function InAppAlertsPanel() {
  const { isLocalMode } = useAuth()
  const [rows, setRows] = useState<InAppAlert[] | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await listInAppAlerts(20))
    } catch {
      setRows(null)
    }
  }, [])

  useEffect(() => {
    if (!isLocalMode) void load()
  }, [isLocalMode, load])

  if (isLocalMode || !rows || rows.length === 0) return null
  const unread = rows.filter((r) => !r.read).length

  return (
    <section style={{ ...cardStyle, marginBottom: 16 }} aria-label="Alerts">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ ...sectionTitleStyle, display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
          <BellRing size={18} aria-hidden /> Alerts {unread ? <span style={{ color: colors.warn, fontSize: 13 }}>{unread} new</span> : null}
        </h2>
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {unread ? (
            <button type="button" style={buttonSecondaryStyle} onClick={() => void markAlertsRead().then(load)}>
              Mark all read
            </button>
          ) : null}
          <Link to="/settings#alert-settings" style={{ ...buttonSecondaryStyle, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
            Alert choices
          </Link>
        </span>
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }}>
        {rows.map((a) => (
          <li key={a.id} style={{ borderTop: '1px solid var(--border)', padding: '10px 0', fontSize: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontWeight: a.read ? 500 : 700, overflowWrap: 'anywhere' }}>{a.title}</strong>
              <span style={{ color: colors.muted2, fontSize: 12 }}>{when(a.createdAt)}</span>
            </div>
            {a.body ? <p style={{ margin: '2px 0 0', color: colors.muted, fontSize: 13, overflowWrap: 'anywhere' }}>{a.body}</p> : null}
            {a.link ? (
              <Link to={a.link} onClick={() => void markAlertsRead([a.id])} style={{ fontSize: 13, display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>
                Open
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
