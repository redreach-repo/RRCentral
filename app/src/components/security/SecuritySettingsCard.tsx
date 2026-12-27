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
import { ALL_ROLES, TWO_STEP_ROLE_LABELS, getTwoStepRoles, saveTwoStepRoles, weakerTwoStepWarning } from '../../lib/accountTrust'
import type { UserRole } from '../../lib/types'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, inputStyle, labelStyle, sectionTitleStyle, selectStyle } from '../../lib/uiStyles'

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
  const [twoStepRoles, setTwoStepRoles] = useState<UserRole[] | null>(null)
  const [savedRoles, setSavedRoles] = useState<UserRole[]>([])
  const isAdmin = can(userRole, 'settings.manage')

  useEffect(() => {
    if (!isAdmin || isLocalMode) return
    let live = true
    void getTwoStepRoles().then((r) => {
      if (!live) return
      setTwoStepRoles(r)
      setSavedRoles(r)
    })
    return () => {
      live = false
    }
  }, [isAdmin, isLocalMode])

  async function saveRoles() {
    if (!twoStepRoles) return
    const warn = weakerTwoStepWarning(savedRoles, twoStepRoles)
    if (warn && !window.confirm(warn)) return
    setBusy(true)
    try {
      const r = await saveTwoStepRoles(twoStepRoles)
      if (r === null) {
        showToast('Needs the Phase 1B SQL (account trust) in Supabase first', 'error')
        return
      }
      setTwoStepRoles(r)
      setSavedRoles(r)
      showToast('Two step rule saved. It applies at each person\'s next page load.', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the two step rule'), 'error')
    } finally {
      setBusy(false)
    }
  }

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

      {twoStepRoles ? (
        <fieldset style={{ border: '1px solid var(--border)', borderRadius: 12, padding: '10px 14px', marginTop: 16 }} id="two-step-roles">
          <legend style={{ fontSize: 14, fontWeight: 600, padding: '0 6px' }}>Who must use two step sign in</legend>
          <p style={{ color: colors.muted, fontSize: 12, margin: '0 0 8px', lineHeight: 1.5 }}>
            Admins and Finance (managers) are on by default and should stay on. Everyone ticked here must enter a code from an
            authenticator app at each sign in, and the database blocks their sensitive data until they do.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
            {ALL_ROLES.map((r) => (
              <label key={r} style={{ ...labelStyle, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
                <input
                  type="checkbox"
                  checked={twoStepRoles.includes(r)}
                  disabled={busy}
                  onChange={(e) =>
                    setTwoStepRoles((cur) => {
                      const list = cur || []
                      return e.target.checked ? [...list, r] : list.filter((x) => x !== r)
                    })
                  }
                />
                {TWO_STEP_ROLE_LABELS[r]}
              </label>
            ))}
          </div>
          <button type="button" style={{ ...buttonSecondaryStyle, marginTop: 8 }} disabled={busy} onClick={() => void saveRoles()}>
            Save two step rule
          </button>
        </fieldset>
      ) : null}
    </div>
  )
}
