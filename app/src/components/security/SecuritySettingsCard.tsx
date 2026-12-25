import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { can } from '../../lib/permissions'
import { parseOrMessage, securitySettingsSchema, type SensitiveScope } from '../../lib/schemas/security'
import {
  canEnableMakerChecker,
  getSecuritySettings,
  saveSecuritySettings,
  type SecuritySettings,
} from '../../lib/securitySettings'
import { buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle, sectionTitleStyle, selectStyle } from '../../lib/uiStyles'

/**
 * Admin card: maker-checker (off by default), credit note limit, who sees
 * salaries / IBANs / ID numbers, and two step checked by the database.
 * Hidden until migration 20261358090000 is applied.
 */
export default function SecuritySettingsCard() {
  const { userRole, isLocalMode } = useAuth()
  const { showToast } = useToast()
  const [s, setS] = useState<SecuritySettings | null>(null)
  const [makerChecker, setMakerChecker] = useState(false)
  const [threshold, setThreshold] = useState('5000')
  const [scope, setScope] = useState<SensitiveScope>('manager_admin')
  const [requireAal2, setRequireAal2] = useState(true)
  const [busy, setBusy] = useState(false)
  const isAdmin = can(userRole, 'settings.manage')

  useEffect(() => {
    if (!isAdmin || isLocalMode) return
    let live = true
    getSecuritySettings()
      .then((r) => {
        if (!live || !r) return
        setS(r)
        setMakerChecker(r.makerChecker)
        setThreshold(String(r.creditNoteThresholdAed))
        setScope(r.sensitiveScope)
        setRequireAal2(r.requireAal2)
      })
      .catch(() => live && setS(null))
    return () => {
      live = false
    }
  }, [isAdmin, isLocalMode])

  if (!isAdmin || isLocalMode || !s) return null
  const enableBlocked = !canEnableMakerChecker(s)

  async function save() {
    const parsed = parseOrMessage(securitySettingsSchema, {
      makerChecker,
      creditNoteThresholdAed: Number(threshold),
      sensitiveScope: scope,
      requireAal2,
    })
    if (!parsed.ok) {
      showToast(parsed.message, 'error')
      return
    }
    if (!parsed.value.requireAal2 && s?.requireAal2 &&
      !window.confirm('Turn off two step checks in the database? The app still asks for the code, but a stolen password would be enough to read HR and payroll through the API.')) return
    setBusy(true)
    try {
      await saveSecuritySettings(parsed.value)
      const fresh = await getSecuritySettings()
      if (fresh) setS(fresh)
      showToast('Security settings saved', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save security settings'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={cardStyle} id="security-settings">
      <h2 style={sectionTitleStyle}>Approvals and sensitive data</h2>
      <p style={{ color: colors.muted, fontSize: 13, marginTop: 0, lineHeight: 1.5 }}>
        These rules are checked by the database, so they also apply to the AI connector and the API.
      </p>

      <label style={{ ...labelStyle, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <input
          type="checkbox"
          checked={makerChecker}
          disabled={busy || (enableBlocked && !makerChecker)}
          onChange={(e) => setMakerChecker(e.target.checked)}
        />
        Maker-checker: payroll, payment reversals and large credit notes need a second person to approve
      </label>
      <p style={{ color: colors.muted2, fontSize: 12, margin: '4px 0 10px 26px' }}>
        {enableBlocked
          ? `Needs at least two active managers or admins (you have ${s.eligibleApprovers}).`
          : s.makerChecker && !s.makerCheckerActive
            ? 'Paused: fewer than two active managers or admins, so nobody is locked out.'
            : `${s.eligibleApprovers} people can approve. Nobody can approve their own request.`}
      </p>

      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        <label style={labelStyle}>
          Credit notes need a checker from (AED)
          <input style={inputStyle} type="number" min={0} step="0.01" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </label>
        <label style={labelStyle}>
          Who sees salaries, IBANs and ID numbers
          <select style={selectStyle} value={scope} onChange={(e) => setScope(e.target.value as SensitiveScope)}>
            <option value="manager_admin">Managers and admins</option>
            <option value="admin_only">Admins only</option>
          </select>
        </label>
      </div>

      <label style={{ ...labelStyle, flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
        <input type="checkbox" checked={requireAal2} disabled={busy} onChange={(e) => setRequireAal2(e.target.checked)} />
        Database requires finished two step sign in for HR, payroll, ledger, API keys and webhooks
      </label>

      <button type="button" style={{ ...buttonPrimaryStyle, marginTop: 12 }} disabled={busy} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save security settings'}
      </button>
    </div>
  )
}
