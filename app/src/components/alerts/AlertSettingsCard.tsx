import { useEffect, useState, type CSSProperties } from 'react'
import { BellRing } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import {
  ALERT_CHANNELS,
  eventsForRole,
  loadAlertPrefs,
  recentDeliveries,
  saveAlertPrefs,
  sendQueuedAlertsNow,
  type AlertChannel,
  type AlertPrefs,
  type DeliveryStatusRow,
} from '../../lib/alerts'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, inputStyle, labelStyle, sectionTitleStyle } from '../../lib/uiStyles'

const grid: CSSProperties = { display: 'grid', gap: 10 }
const row: CSSProperties = { borderTop: '1px solid var(--border)', paddingTop: 10 }
const chips: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '2px 14px' }
const chip: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, fontSize: 14, cursor: 'pointer' }

/**
 * Settings, Alerts (notification router): how each alert reaches me. Sales see
 * quote approvals only. Delivery is idempotent in the database (one row per
 * person, alert and channel), so changing these never sends an alert twice.
 */
export default function AlertSettingsCard() {
  const { appUserId, userRole, isLocalMode } = useAuth()
  const { showToast } = useToast()
  const [prefs, setPrefs] = useState<AlertPrefs | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState<DeliveryStatusRow[]>([])
  const events = eventsForRole(userRole)
  const canRunNow = userRole === 'admin' || userRole === 'manager'

  useEffect(() => {
    if (isLocalMode || !appUserId) return
    let live = true
    loadAlertPrefs(appUserId)
      .then((p) => {
        if (!live) return
        setMissing(p === null)
        setPrefs(p)
      })
      .catch(() => live && setMissing(true))
    void recentDeliveries(appUserId).then((r) => live && setRecent(r))
    return () => {
      live = false
    }
  }, [appUserId, isLocalMode])

  if (isLocalMode || !appUserId || events.length === 0) return null

  function toggle(event: keyof AlertPrefs, channel: AlertChannel, on: boolean) {
    setPrefs((p) => {
      if (!p || event === 'whatsappPhone') return p
      const cur = p[event]
      return { ...p, [event]: on ? [...cur.filter((c) => c !== channel), channel] : cur.filter((c) => c !== channel) }
    })
  }

  async function save() {
    if (!prefs || !appUserId) return
    setBusy(true)
    try {
      await saveAlertPrefs(appUserId, prefs)
      showToast('Alert choices saved', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save alert choices'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function runNow() {
    setBusy(true)
    try {
      const r = await sendQueuedAlertsNow()
      showToast(`Alerts: ${r.sent} sent, ${r.skipped} skipped, ${r.failed} failed`, r.failed ? 'error' : 'success')
      if (appUserId) setRecent(await recentDeliveries(appUserId))
    } catch (e) {
      showToast(errorMessage(e, 'Could not run the alert sender (is alert-router deployed?)'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ ...cardStyle, marginBottom: 20 }} id="alert-settings">
      <h2 style={{ ...sectionTitleStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
        <BellRing size={18} aria-hidden /> Alerts
      </h2>
      <p style={{ color: colors.muted, fontSize: 13, marginTop: 0, lineHeight: 1.5 }}>
        Choose how each alert reaches you. Each alert is sent once per channel, never twice. Telegram needs your account
        paired in My Space; email goes to your sign in address.
      </p>
      {missing ? (
        <p role="status" style={{ color: colors.warn, fontSize: 12 }}>Alerts need the Phase 1B SQL (alert router) in Supabase.</p>
      ) : null}
      {prefs ? (
        <div style={grid}>
          {events.map((e) => (
            <fieldset key={e.id} style={{ ...row, border: 0, borderTop: '1px solid var(--border)', margin: 0, padding: '10px 0 0' }}>
              <legend style={{ fontWeight: 600, fontSize: 14, padding: 0 }}>{e.label}</legend>
              <p style={{ color: colors.muted2, fontSize: 12, margin: '2px 0 4px' }}>{e.hint}</p>
              <div style={chips}>
                {ALERT_CHANNELS.map((c) => (
                  <label key={c.id} style={chip}>
                    <input
                      type="checkbox"
                      checked={prefs[e.id].includes(c.id)}
                      disabled={busy}
                      onChange={(ev) => toggle(e.id, c.id, ev.target.checked)}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label style={{ ...labelStyle, maxWidth: 320 }}>
            My WhatsApp number (for WhatsApp alerts)
            <input
              style={inputStyle}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+971501234567"
              value={prefs.whatsappPhone}
              onChange={(ev) => setPrefs((p) => (p ? { ...p, whatsappPhone: ev.target.value } : p))}
            />
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save alert choices'}
            </button>
            {canRunNow ? (
              <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void runNow()}>
                Send queued alerts now
              </button>
            ) : null}
          </div>
          {recent.length ? (
            <div>
              <h3 style={{ fontSize: 13, margin: '6px 0 4px' }}>My last alerts outside the app</h3>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: colors.muted }}>
                {recent.map((r, i) => (
                  <li key={`${r.createdAt}-${i}`} style={{ overflowWrap: 'anywhere' }}>
                    {ALERT_CHANNELS.find((c) => c.id === r.channel)?.label}: {r.title} · {r.status}
                    {r.error ? ` (${r.error})` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
