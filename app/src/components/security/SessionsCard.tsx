import { useCallback, useEffect, useState } from 'react'
import { MonitorSmartphone } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import {
  listMySessions,
  revokeMySession,
  signOutEverywhere,
  signOutOtherDevices,
  type DeviceSession,
} from '../../lib/accountTrust'
import { buttonSecondaryStyle, cardStyle, colors, sectionTitleStyle } from '../../lib/uiStyles'

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString()
}

/**
 * Settings, Security: the devices signed in to your account. Sign one out, or
 * every other device at once (Supabase revokes their refresh tokens; the page
 * there stops working within the hour, at the next token refresh).
 */
export default function SessionsCard() {
  const { isLocalMode } = useAuth()
  const { showToast } = useToast()
  const [rows, setRows] = useState<DeviceSession[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await listMySessions()
      setMissing(r === null)
      setRows(r || [])
    } catch {
      setRows([])
    }
  }, [])

  useEffect(() => {
    if (!isLocalMode) void load()
  }, [isLocalMode, load])

  if (isLocalMode) return null

  async function revoke(s: DeviceSession) {
    if (!window.confirm(`Sign out ${s.device}${s.ip ? ` (${s.ip})` : ''}?`)) return
    setBusy(true)
    try {
      const ok = await revokeMySession(s.id)
      showToast(ok ? 'That device is signed out' : 'That device was already signed out', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not sign that device out'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function others() {
    if (!window.confirm('Sign out every other device? This one stays signed in.')) return
    setBusy(true)
    try {
      await signOutOtherDevices()
      showToast('Every other device is signed out', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not sign out the other devices'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function everywhere() {
    if (!window.confirm('Sign out everywhere, this device too?')) return
    setBusy(true)
    try {
      await signOutEverywhere()
    } catch (e) {
      showToast(errorMessage(e, 'Could not sign out'), 'error')
      setBusy(false)
    }
  }

  return (
    <div style={{ ...cardStyle, marginBottom: 20 }} id="sessions">
      <h2 style={{ ...sectionTitleStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
        <MonitorSmartphone size={18} aria-hidden /> Signed-in devices
      </h2>
      <p style={{ color: colors.muted, fontSize: 13, marginTop: 0, lineHeight: 1.5 }}>
        Lost a phone or used a shared computer? Sign that device out here. Each sign out is kept in the audit log.
      </p>
      {missing ? (
        <p role="status" style={{ color: colors.warn, fontSize: 12 }}>
          The device list needs the Phase 1B SQL (account trust). You can still sign out every other device.
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 12px', fontSize: 13 }} aria-label="Signed-in devices">
          {rows.map((s) => (
            <li
              key={s.id}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border)' }}
            >
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>{s.device}</strong>
                {s.current ? <span style={{ color: colors.success }}> · this device</span> : null}
                <br />
                <span style={{ color: colors.muted2, fontSize: 12 }}>
                  {[s.ip, s.lastActiveAt ? `last active ${when(s.lastActiveAt)}` : '', s.twoStep ? 'two step' : 'password only'].filter(Boolean).join(' · ')}
                </span>
              </span>
              {!s.current ? (
                <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void revoke(s)}>
                  Sign out
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : rows && !missing ? (
        <p style={{ color: colors.muted, fontSize: 13 }}>Only this device.</p>
      ) : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void others()}>
          Sign out all other devices
        </button>
        <button type="button" style={{ ...buttonSecondaryStyle, color: colors.warn }} disabled={busy} onClick={() => void everywhere()}>
          Sign out everywhere
        </button>
      </div>
    </div>
  )
}
