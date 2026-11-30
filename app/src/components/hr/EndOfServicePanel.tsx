/**
 * Days worked and end of service for one employee: a what-if on a leaving
 * date and reason, the working, and what HR or a lawyer should confirm.
 * Shown on HR People (managers and admins only). Rules: lib/endOfService.ts.
 */
import { useMemo, useState } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { errorMessage } from '../../lib/errors'
import { updateHrEmployee, type HrEmployee } from '../../lib/featureSliceStores'
import {
  CONTRACT_TYPES,
  EXIT_REASONS,
  EXIT_REASON_LABELS,
  countryRule,
  uaeGratuity,
  unpaidDays,
  type AttendanceDay,
  type ContractType,
  type ExitReason,
  type UnpaidLeave,
} from '../../lib/endOfService'
import { formatMoneyAmount } from '../../lib/currency'
import { toNumber } from '../../lib/money/index'
import { buttonPrimaryStyle, buttonSecondaryStyle, colors, inputStyle, labelStyle, selectStyle } from '../../lib/uiStyles'

function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function EndOfServicePanel({
  employee,
  leave,
  absent,
  registeredCountry,
  columnsReady,
  onSaved,
}: {
  employee: HrEmployee
  leave: UnpaidLeave[]
  absent: AttendanceDay[]
  registeredCountry: string
  /** false until hr-end-of-service.sql is run (contract type and reason cannot be saved). */
  columnsReady: boolean
  onSaved: () => void | Promise<void>
}) {
  const { showToast } = useToast()
  const [endDate, setEndDate] = useState(employee.end_date || todayIso())
  const [reason, setReason] = useState<ExitReason | ''>((employee.exit_reason as ExitReason) || '')
  const [contractType, setContractType] = useState<ContractType>((employee.contract_type as ContractType) || 'limited')
  const [saving, setSaving] = useState(false)
  const country = countryRule(registeredCountry)

  const result = useMemo(() => {
    if (!employee.start_date) return null
    const unpaid = unpaidDays(employee.start_date, endDate, leave, absent)
    return uaeGratuity({
      startDate: employee.start_date,
      endDate,
      basicMonthly: employee.basic_salary_aed,
      unpaidDays: unpaid,
      reason,
      contractType,
    })
  }, [employee.start_date, employee.basic_salary_aed, endDate, leave, absent, reason, contractType])

  async function saveLeaving() {
    if (!reason) {
      showToast('Pick the reason for leaving first.', 'error')
      return
    }
    if (!window.confirm(`Record ${employee.full_name} as leaving on ${endDate} (${EXIT_REASON_LABELS[reason]}) and mark them exited?`)) return
    setSaving(true)
    try {
      await updateHrEmployee(employee.id, {
        end_date: endDate,
        employment_status: 'exited',
        ...(columnsReady ? { exit_reason: reason, contract_type: contractType } : {}),
      })
      showToast('Leaving date saved', 'success')
      await onSaved()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the leaving date'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function saveContractType(next: ContractType) {
    setContractType(next)
    if (!columnsReady) return
    try {
      await updateHrEmployee(employee.id, { contract_type: next })
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the contract type'), 'error')
    }
  }

  return (
    <div style={{ marginTop: 8, padding: 10, border: `1px solid ${colors.border}`, borderRadius: 8, maxWidth: 720 }} aria-label="End of service">
      <div style={{ fontSize: 12, fontWeight: 600 }}>Days worked and end of service</div>
      {!country.supported ? (
        <p style={{ fontSize: 12, color: colors.danger, margin: '4px 0 0' }}>
          The registered country in Settings is {country.name}. RR Central only has the UAE end of service rules, so no
          figure is shown. Set it to AE, or ask for that country's rules to be added.
        </p>
      ) : !employee.start_date ? (
        <p style={{ fontSize: 12, color: colors.muted, margin: '4px 0 0' }}>Add the start date (Edit) to work out days worked.</p>
      ) : (
        <>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', marginTop: 6 }}>
            <label style={labelStyle}>
              Last working day
              <input style={inputStyle} type="date" value={endDate} min={employee.start_date} onChange={(e) => setEndDate(e.target.value || todayIso())} />
            </label>
            <label style={labelStyle}>
              Reason for leaving
              <select style={selectStyle} value={reason} onChange={(e) => setReason(e.target.value as ExitReason | '')}>
                <option value="">Not leaving (what if)</option>
                {EXIT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {EXIT_REASON_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Contract
              <select style={selectStyle} value={contractType} onChange={(e) => void saveContractType(e.target.value as ContractType)}>
                {CONTRACT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === 'limited' ? 'Limited (fixed term)' : 'Unlimited (old contract)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {result ? (
            <div style={{ marginTop: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ color: colors.muted, fontSize: 11 }}>Days worked</div>
                  <strong>{result.serviceDays.toLocaleString('en-GB')}</strong>{' '}
                  <span style={{ color: colors.muted, fontSize: 12 }}>
                    ({result.serviceYears} years{result.unpaidDays ? `, ${result.unpaidDays} unpaid days not counted` : ''})
                  </span>
                </div>
                <div>
                  <div style={{ color: colors.muted, fontSize: 11 }}>End of service gratuity</div>
                  <strong>{formatMoneyAmount(toNumber(result.amount), 'AED')}</strong>
                  {result.capped ? <span style={{ color: colors.muted, fontSize: 12 }}> (two year cap)</span> : null}
                </div>
              </div>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
                {result.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6 }}>Rule used</div>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: colors.muted }}>
                UAE Labour Law, Federal Decree-Law 33 of 2021, Article 51 (registered country: {country.name}). No gratuity
                under one year; 21 days' basic wage a year for the first five years, 30 days a year after; part years pro
                rata; unpaid absence not counted; capped at two years' wage; last basic wage, allowances not included.
              </p>
              <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6 }}>For HR or legal to confirm</div>
              <ul style={{ margin: '2px 0 0', paddingLeft: 18, fontSize: 12, color: colors.muted }}>
                {result.checks.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              {reason && employee.employment_status !== 'exited' ? (
                <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                  <button type="button" style={buttonPrimaryStyle} disabled={saving} onClick={() => void saveLeaving()}>
                    {saving ? 'Saving…' : 'Record leaving date'}
                  </button>
                  <button type="button" style={buttonSecondaryStyle} disabled={saving} onClick={() => setReason('')}>
                    Clear
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
