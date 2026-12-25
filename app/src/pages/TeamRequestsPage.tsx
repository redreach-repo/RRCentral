import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import Modal from '../components/Modal'
import { Notice, Section, StatusTag, chip, fmtDate, grid2, loadErrorText, meta, smallBtn, todayIso } from '../components/myspace/shared'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { db } from '../lib/db'
import { errorMessage } from '../lib/errors'
import { CLAIM_STATUS_LABEL, DEAL_KIND_LABEL, claimCategoryLabel, isImageReceipt, type ExpenseClaim } from '../lib/expenseClaims'
import { EXPENSE_RECEIPTS_BUCKET, decideClaim, loadClaims, markClaimPaid } from '../lib/expenseClaimsStore'
import { docLabel, type HrDocument } from '../lib/hrDocuments'
import { MY_LEAVE_TYPES, formatDays, leaveTypeLabel, moneyText, type LeaveBalance } from '../lib/mySpace'
import {
  HR_SELF_SERVICE_BUCKET,
  decideOvertime,
  decideRenewal,
  loadHrLeaveBalances,
  loadOvertime,
  loadRenewals,
  setLeaveAllowance,
  signedFileUrl,
  type OvertimeRow,
  type RenewalRow,
} from '../lib/mySpaceStore'
import { add, moneyOrZero, zero } from '../lib/money/index'
import { receiptFileProblem } from '../lib/schemas/mySpace'
import { TIMESHEET_STATUS_LABEL, dayLabel, addDays, type Timesheet } from '../lib/timesheets'
import {
  decideTimesheet,
  loadCostRates,
  loadDeliveryMargins,
  loadProspectingCosts,
  loadTimesheetsToApprove,
  setCostRate,
  type ClientMargin,
  type CostRate,
  type DealCost,
} from '../lib/timesheetsStore'
import { buttonPrimaryStyle, inputStyle, kpiGridStyle, labelStyle, tableStyle, tdStyle, thStyle } from '../lib/uiStyles'

/**
 * Team requests (HighMast Phase 3): one queue for managers and admins.
 * Expense claims, overtime, document renewals, timesheets, leave allowances
 * and staff cost rates. Every decision runs in a database function that
 * checks two step sign in and stops people deciding their own requests.
 */

const TABS = [
  { id: 'claims', label: 'Expense claims' },
  { id: 'overtime', label: 'Overtime' },
  { id: 'renewals', label: 'Document renewals' },
  { id: 'timesheets', label: 'Timesheets' },
  { id: 'allowances', label: 'Leave allowances' },
  { id: 'costs', label: 'Cost rates and margins' },
] as const
type TabId = (typeof TABS)[number]['id']

async function openFile(bucket: string, path: string) {
  const url = await signedFileUrl(bucket, path)
  if (url) window.open(url, '_blank', 'noopener')
}

export default function TeamRequestsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as TabId | null
  const tab: TabId = TABS.some((t) => t.id === requested) ? (requested as TabId) : 'claims'
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="Team requests" subtitle="Approve claims, overtime, document renewals and timesheets, and set leave days and staff cost rates." />
      <div role="tablist" aria-label="Request types" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} style={chip(tab === t.id)} onClick={() => setParams({ tab: t.id }, { replace: true })}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'claims' ? <ClaimsQueue /> : null}
        {tab === 'overtime' ? <OvertimeQueue /> : null}
        {tab === 'renewals' ? <RenewalsQueue /> : null}
        {tab === 'timesheets' ? <TimesheetQueue /> : null}
        {tab === 'allowances' ? <Allowances /> : null}
        {tab === 'costs' ? <CostsAndMargins /> : null}
      </div>
    </div>
  )
}

/* ---------------- Expense claims ---------------- */

function ClaimsQueue() {
  const { tenantId } = useAuth()
  const { showToast } = useToast()
  const [claims, setClaims] = useState<ExpenseClaim[]>([])
  const [error, setError] = useState('')
  const [view, setView] = useState<'submitted' | 'approved' | 'done'>('submitted')
  const [paying, setPaying] = useState<ExpenseClaim | null>(null)
  const [pay, setPay] = useState({ paidOn: todayIso(), reference: '' })
  const [proof, setProof] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const status = view === 'done' ? ['paid', 'rejected'] : [view]
      setClaims(await loadClaims({ status }))
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'expense claims'))
    }
  }, [view])
  useEffect(() => {
    void load()
  }, [load])

  async function decide(c: ExpenseClaim, decision: 'approve' | 'reject') {
    let note = ''
    if (decision === 'reject') {
      note = window.prompt('Why is this claim rejected? The employee will see this.') || ''
      if (!note.trim()) return
    }
    try {
      await decideClaim(c.id, decision, note)
      showToast(decision === 'approve' ? 'Claim approved' : 'Claim rejected', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not decide the claim'), 'error')
    }
  }

  async function markPaid() {
    if (!paying || !tenantId) return
    if (!pay.reference.trim()) return showToast('Add the bank or cash reference', 'error')
    if (proof) {
      const p = receiptFileProblem(proof)
      if (p) return showToast(p, 'error')
    }
    setBusy(true)
    try {
      let proofPath = ''
      if (proof) {
        const ext = proof.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf'
        proofPath = `${tenantId}/${paying.employee_id}/proof/${paying.id}-${Date.now()}.${ext}`
        const up = await db.storage.from(EXPENSE_RECEIPTS_BUCKET).upload(proofPath, proof, { upsert: false, contentType: proof.type })
        if (up.error) throw up.error
      }
      await markClaimPaid(paying.id, pay.paidOn, pay.reference.trim(), proofPath)
      showToast('Claim marked paid and posted to the ledger', 'success')
      setPaying(null)
      setProof(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not mark the claim paid'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      title="Expense claims"
      actions={
        <div style={{ display: 'flex', gap: 6 }}>
          {(
            [
              ['submitted', 'To approve'],
              ['approved', 'To pay'],
              ['done', 'Paid or rejected'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" style={chip(view === v)} onClick={() => setView(v)}>
              {l}
            </button>
          ))}
        </div>
      }
    >
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!error && claims.length === 0 ? <Notice>Nothing here.</Notice> : null}
      {claims.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Claim</th>
                <th style={thStyle}>Employee</th>
                <th style={thStyle}>Category and charge to</th>
                <th style={thStyle}>Amount (AED)</th>
                <th style={thStyle}>Status</th>
                <th style={thStyle}>
                  <span className="rr-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td style={tdStyle}>
                    {c.claim_number}
                    <div style={meta}>
                      {fmtDate(c.claim_date)} {c.merchant ? `, ${c.merchant}` : ''}
                    </div>
                    {c.description ? <div style={meta}>{c.description}</div> : null}
                  </td>
                  <td style={tdStyle}>{c.hr_employees?.full_name || 'Employee'}</td>
                  <td style={tdStyle}>
                    {claimCategoryLabel(c.category)}
                    <div style={meta}>
                      {c.link_type === 'deal' && c.deal_kind ? `Deal (${DEAL_KIND_LABEL[c.deal_kind]})` : c.link_type === 'project' ? 'Project' : 'Overhead'}
                    </div>
                  </td>
                  <td style={tdStyle}>
                    {moneyText(moneyOrZero(c.amount_aed, 'AED'))}
                    {Number(c.vat_aed) ? <div style={meta}>VAT {moneyText(moneyOrZero(c.vat_aed, 'AED'))}</div> : null}
                  </td>
                  <td style={tdStyle}>
                    <StatusTag status={c.status} label={CLAIM_STATUS_LABEL[c.status]} />
                    {c.ledger_note ? <div style={meta}>{c.ledger_note}</div> : null}
                  </td>
                  <td style={tdStyle}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.receipt_path ? (
                        <button type="button" style={smallBtn} onClick={() => void openFile(EXPENSE_RECEIPTS_BUCKET, c.receipt_path)}>
                          {isImageReceipt(c.receipt_path) ? 'Receipt photo' : 'Receipt'}
                        </button>
                      ) : null}
                      {c.status === 'submitted' ? (
                        <>
                          <button type="button" style={smallBtn} onClick={() => void decide(c, 'approve')}>
                            Approve
                          </button>
                          <button type="button" style={smallBtn} onClick={() => void decide(c, 'reject')}>
                            Reject
                          </button>
                        </>
                      ) : null}
                      {c.status === 'approved' ? (
                        <button
                          type="button"
                          style={smallBtn}
                          onClick={() => {
                            setPaying(c)
                            setPay({ paidOn: todayIso(), reference: '' })
                            setProof(null)
                          }}
                        >
                          Mark paid
                        </button>
                      ) : null}
                      {c.status === 'paid' && c.payment_proof_path ? (
                        <button type="button" style={smallBtn} onClick={() => void openFile(EXPENSE_RECEIPTS_BUCKET, c.payment_proof_path)}>
                          Proof of payment
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {paying ? (
        <Modal open title={`Mark ${paying.claim_number} paid`} onClose={() => setPaying(null)} width={520}>
          <div style={{ display: 'grid', gap: 10 }}>
            <p style={{ margin: 0 }}>
              {paying.hr_employees?.full_name || 'Employee'} is owed {moneyText(moneyOrZero(paying.amount_aed, 'AED'))}. Marking it paid posts the payment to the
              ledger and adds it to Expenses.
            </p>
            <label style={labelStyle}>
              Paid on
              <input type="date" style={inputStyle} value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Bank or cash reference
              <input style={inputStyle} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Proof of payment (optional, PDF or image)
              <input type="file" accept="application/pdf,image/*" style={inputStyle} onChange={(e) => setProof(e.target.files?.[0] || null)} />
            </label>
            <button type="button" style={{ ...buttonPrimaryStyle, justifySelf: 'start' }} disabled={busy} onClick={() => void markPaid()}>
              {busy ? 'Saving...' : 'Mark paid'}
            </button>
          </div>
        </Modal>
      ) : null}
    </Section>
  )
}

/* ---------------- Overtime ---------------- */

function OvertimeQueue() {
  const { showToast } = useToast()
  const [rows, setRows] = useState<OvertimeRow[]>([])
  const [error, setError] = useState('')
  const [pendingOnly, setPendingOnly] = useState(true)
  const [rates, setRates] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      setRows(await loadOvertime({ pendingOnly }))
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'overtime requests'))
    }
  }, [pendingOnly])
  useEffect(() => {
    void load()
  }, [load])

  async function decide(r: OvertimeRow, decision: 'approve' | 'reject') {
    let note = ''
    if (decision === 'reject') {
      note = window.prompt('Why is this overtime rejected?') || ''
      if (!note.trim()) return
    }
    const rateText = rates[r.id]
    const rate = rateText ? Number(rateText) : undefined
    if (rate !== undefined && (!Number.isFinite(rate) || rate < 1 || rate > 3)) return showToast('Overtime rate: between 1 and 3 (1.25 is the usual rate)', 'error')
    try {
      await decideOvertime(r.id, decision, note, rate)
      showToast(decision === 'approve' ? 'Overtime approved' : 'Overtime rejected', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not decide the overtime'), 'error')
    }
  }

  return (
    <Section
      title="Overtime"
      actions={
        <button type="button" style={chip(!pendingOnly)} onClick={() => setPendingOnly(!pendingOnly)}>
          {pendingOnly ? 'Show all' : 'Waiting only'}
        </button>
      }
    >
      <p style={{ ...meta, margin: 0 }}>
        Paid overtime is worked out as basic salary / 30 / 8 x rate x hours and is added to that month&apos;s payroll. Leave in lieu adds hours / 8 days to the
        employee&apos;s lieu balance.
      </p>
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!error && rows.length === 0 ? <Notice>Nothing waiting.</Notice> : null}
      {rows.length ? (
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Employee</th>
              <th style={thStyle}>Date and hours</th>
              <th style={thStyle}>Compensation</th>
              <th style={thStyle}>Status</th>
              <th style={thStyle}>
                <span className="rr-sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={tdStyle}>
                  {r.hr_employees?.full_name || 'Employee'}
                  {r.reason ? <div style={meta}>{r.reason}</div> : null}
                </td>
                <td style={tdStyle}>
                  {fmtDate(r.work_date)}
                  <div style={meta}>{r.hours} hours</div>
                </td>
                <td style={tdStyle}>
                  {r.compensation === 'pay' ? 'Paid in payroll' : 'Leave in lieu'}
                  {r.status === 'approved' && r.compensation === 'pay' ? <div style={meta}>{moneyText(moneyOrZero(r.amount, 'AED'))}</div> : null}
                  {r.status === 'approved' && r.compensation === 'leave' ? <div style={meta}>{formatDays(r.lieu_days)} days</div> : null}
                </td>
                <td style={tdStyle}>
                  <StatusTag status={r.status} />
                  {r.decision_note ? <div style={meta}>{r.decision_note}</div> : null}
                </td>
                <td style={tdStyle}>
                  {r.status === 'pending' ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {r.compensation === 'pay' ? (
                        <input
                          aria-label="Overtime rate"
                          placeholder="1.25"
                          inputMode="decimal"
                          style={{ ...inputStyle, width: 70 }}
                          value={rates[r.id] || ''}
                          onChange={(e) => setRates({ ...rates, [r.id]: e.target.value })}
                        />
                      ) : null}
                      <button type="button" style={smallBtn} onClick={() => void decide(r, 'approve')}>
                        Approve
                      </button>
                      <button type="button" style={smallBtn} onClick={() => void decide(r, 'reject')}>
                        Reject
                      </button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  )
}

/* ---------------- Document renewals ---------------- */

function RenewalsQueue() {
  const { showToast } = useToast()
  const [rows, setRows] = useState<RenewalRow[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setRows(await loadRenewals({ pendingOnly: true }))
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'document renewals'))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function decide(r: RenewalRow, decision: 'approve' | 'reject') {
    let note = ''
    if (decision === 'reject') {
      note = window.prompt('What is wrong with this scan?') || ''
      if (!note.trim()) return
    }
    try {
      await decideRenewal(r.id, decision, note)
      showToast(decision === 'approve' ? 'Renewal approved and expiry date updated' : 'Renewal sent back', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not decide the renewal'), 'error')
    }
  }

  return (
    <Section title="Document renewals">
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!error && rows.length === 0 ? <Notice>No renewal scans waiting.</Notice> : null}
      {rows.length ? (
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Employee</th>
              <th style={thStyle}>Document</th>
              <th style={thStyle}>New expiry</th>
              <th style={thStyle}>
                <span className="rr-sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={tdStyle}>{r.hr_employees?.full_name || 'Employee'}</td>
                <td style={tdStyle}>
                  {docLabel({ doc_type: r.doc_type as HrDocument['doc_type'], title: '' })}
                  {r.note ? <div style={meta}>{r.note}</div> : null}
                </td>
                <td style={tdStyle}>{fmtDate(r.new_expires_on)}</td>
                <td style={tdStyle}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" style={smallBtn} onClick={() => void openFile(HR_SELF_SERVICE_BUCKET, r.file_path)}>
                      View scan
                    </button>
                    <button type="button" style={smallBtn} onClick={() => void decide(r, 'approve')}>
                      Approve
                    </button>
                    <button type="button" style={smallBtn} onClick={() => void decide(r, 'reject')}>
                      Send back
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  )
}

/* ---------------- Timesheets ---------------- */

function TimesheetQueue() {
  const { showToast } = useToast()
  const [rows, setRows] = useState<Timesheet[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setRows(await loadTimesheetsToApprove())
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'timesheets'))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function decide(t: Timesheet, decision: 'approve' | 'reject') {
    let note = ''
    if (decision === 'reject') {
      note = window.prompt('What needs changing?') || ''
      if (!note.trim()) return
    }
    try {
      await decideTimesheet(t.id, decision, note)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not decide the timesheet'), 'error')
    }
  }

  return (
    <Section title="Timesheets waiting for approval">
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {!error && rows.length === 0 ? <Notice>No timesheets waiting.</Notice> : null}
      {rows.length ? (
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Person</th>
              <th style={thStyle}>Week</th>
              <th style={thStyle}>Hours</th>
              <th style={thStyle}>Status</th>
              <th style={thStyle}>
                <span className="rr-sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td style={tdStyle}>{t.app_users?.name || t.app_users?.email || 'Team member'}</td>
                <td style={tdStyle}>
                  {dayLabel(t.week_start)} to {dayLabel(addDays(t.week_start, 6))}
                </td>
                <td style={tdStyle}>{t.total_hours}</td>
                <td style={tdStyle}>
                  <StatusTag status={t.status} label={TIMESHEET_STATUS_LABEL[t.status]} />
                </td>
                <td style={tdStyle}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" style={smallBtn} onClick={() => void decide(t, 'approve')}>
                      Approve
                    </button>
                    <button type="button" style={smallBtn} onClick={() => void decide(t, 'reject')}>
                      Send back
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  )
}

/* ---------------- Leave allowances ---------------- */

function Allowances() {
  const { showToast } = useToast()
  const [people, setPeople] = useState<{ id: string; full_name: string }[]>([])
  const [employeeId, setEmployeeId] = useState('')
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [balances, setBalances] = useState<LeaveBalance[]>([])
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    void (async () => {
      const res = await db.from('hr_employees').select('id, full_name').neq('employment_status', 'exited').order('full_name')
      if (res.error) setError(loadErrorText(res.error, 'employees'))
      else setPeople((res.data || []) as { id: string; full_name: string }[])
    })()
  }, [])

  const load = useCallback(async () => {
    if (!employeeId) return setBalances([])
    try {
      setBalances(await loadHrLeaveBalances(employeeId, year))
      setEdits({})
      setError('')
    } catch (e) {
      setError(loadErrorText(e, 'leave balances'))
    }
  }, [employeeId, year])
  useEffect(() => {
    void load()
  }, [load])

  async function save(leaveType: string) {
    const days = (edits[leaveType] || '').trim()
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(days)) return showToast('Days: a number like 30 or 2.5', 'error')
    try {
      await setLeaveAllowance({ employeeId, year, leaveType, days })
      showToast('Leave days saved', 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the leave days'), 'error')
    }
  }

  return (
    <Section title="Leave allowances">
      <p style={{ ...meta, margin: 0 }}>Company defaults apply until you set days for a person. Leave in lieu comes from approved overtime.</p>
      <div style={grid2}>
        <label style={labelStyle}>
          Employee
          <select style={inputStyle} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Pick an employee</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label style={labelStyle}>
          Year
          <input type="number" style={inputStyle} value={year} onChange={(e) => setYear(Number(e.target.value) || new Date().getFullYear())} />
        </label>
      </div>
      {error ? <Notice tone="warn">{error}</Notice> : null}
      {employeeId && balances.length ? (
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Type</th>
              <th style={thStyle}>Allocated</th>
              <th style={thStyle}>Taken</th>
              <th style={thStyle}>Pending</th>
              <th style={thStyle}>Remaining</th>
              <th style={thStyle}>Set days</th>
            </tr>
          </thead>
          <tbody>
            {balances.map((b) => (
              <tr key={b.leave_type}>
                <td style={tdStyle}>{leaveTypeLabel(b.leave_type)}</td>
                <td style={tdStyle}>{formatDays(b.allocated)}</td>
                <td style={tdStyle}>{formatDays(b.taken)}</td>
                <td style={tdStyle}>{formatDays(b.pending)}</td>
                <td style={tdStyle}>{formatDays(b.remaining)}</td>
                <td style={tdStyle}>
                  {b.leave_type === 'lieu' || !MY_LEAVE_TYPES.some((t) => t.value === b.leave_type) ? (
                    <span style={meta}>From overtime</span>
                  ) : (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        aria-label={`${leaveTypeLabel(b.leave_type)} days`}
                        inputMode="decimal"
                        style={{ ...inputStyle, width: 80 }}
                        value={edits[b.leave_type] ?? ''}
                        placeholder={String(b.allocated)}
                        onChange={(e) => setEdits({ ...edits, [b.leave_type]: e.target.value })}
                      />
                      <button type="button" style={smallBtn} onClick={() => void save(b.leave_type)}>
                        Save
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  )
}

/* ---------------- Cost rates, prospecting cost, delivery margin ---------------- */

function CostsAndMargins() {
  const { showToast } = useToast()
  const [rates, setRates] = useState<CostRate[]>([])
  const [rateError, setRateError] = useState('')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [from, setFrom] = useState(() => `${new Date().getFullYear()}-01-01`)
  const [to, setTo] = useState(todayIso)
  const [deals, setDeals] = useState<DealCost[]>([])
  const [margins, setMargins] = useState<ClientMargin[]>([])
  const [reportError, setReportError] = useState('')

  const loadRates = useCallback(async () => {
    try {
      setRates(await loadCostRates())
      setRateError('')
    } catch (e) {
      setRateError(loadErrorText(e, 'cost rates'))
    }
  }, [])
  const loadReports = useCallback(async () => {
    try {
      const [d, m] = await Promise.all([loadProspectingCosts(from, to), loadDeliveryMargins(from, to)])
      setDeals(d)
      setMargins(m)
      setReportError('')
    } catch (e) {
      setReportError(loadErrorText(e, 'cost reports'))
    }
  }, [from, to])
  useEffect(() => {
    void loadRates()
  }, [loadRates])
  useEffect(() => {
    void loadReports()
  }, [loadReports])

  async function saveRate(r: CostRate) {
    const v = (edits[r.employee_id] ?? '').trim()
    if (v !== '' && !/^\d{1,6}(\.\d{1,2})?$/.test(v)) return showToast('Rate: AED per hour, like 85 or 112.50', 'error')
    try {
      await setCostRate(r.employee_id, v === '' ? null : v)
      showToast('Cost rate saved', 'success')
      await loadRates()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the rate'), 'error')
    }
  }

  const byOutcome = useMemo(() => {
    const out = { open: { n: 0, cost: zero('AED') }, won: { n: 0, cost: zero('AED') }, lost: { n: 0, cost: zero('AED') } }
    for (const d of deals) {
      const o = out[d.outcome]
      o.n += 1
      o.cost = add(o.cost, moneyOrZero(d.total_cost, 'AED'))
    }
    return out
  }, [deals])

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Section title="Staff hourly cost rates">
        <p style={{ ...meta, margin: 0 }}>
          Used to cost timesheet hours. Rates are stored encrypted, only managers and admins with pay access can see them, and every view is logged.
        </p>
        {rateError ? <Notice tone="warn">{rateError}</Notice> : null}
        {rates.length ? (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Employee</th>
                <th style={thStyle}>Rate (AED per hour)</th>
                <th style={thStyle}>Change</th>
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.employee_id}>
                  <td style={tdStyle}>
                    {r.full_name}
                    <div style={meta}>{r.department || ''}</div>
                  </td>
                  <td style={tdStyle}>{r.hourly_cost_rate === null ? <span style={meta}>Not set</span> : moneyText(moneyOrZero(r.hourly_cost_rate, 'AED'))}</td>
                  <td style={tdStyle}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        aria-label={`Rate for ${r.full_name}`}
                        inputMode="decimal"
                        style={{ ...inputStyle, width: 100 }}
                        value={edits[r.employee_id] ?? ''}
                        onChange={(e) => setEdits({ ...edits, [r.employee_id]: e.target.value })}
                      />
                      <button type="button" style={smallBtn} onClick={() => void saveRate(r)}>
                        Save
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      <Section title="Prospecting cost and delivery margin">
        <div style={grid2}>
          <label style={labelStyle}>
            From
            <input type="date" style={inputStyle} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label style={labelStyle}>
            To
            <input type="date" style={inputStyle} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {reportError ? <Notice tone="warn">{reportError}</Notice> : null}
        <div style={kpiGridStyle}>
          {(['open', 'won', 'lost'] as const).map((o) => (
            <div key={o} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
              <div style={meta}>{o === 'open' ? 'Open deals' : o === 'won' ? 'Won deals' : 'Lost deals'}</div>
              <div style={{ fontSize: 20, fontWeight: 600 }}>{moneyText(byOutcome[o].cost)}</div>
              <div style={meta}>{byOutcome[o].n} deals with logged time or claims</div>
            </div>
          ))}
        </div>
        {deals.length ? (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Deal</th>
                <th style={thStyle}>Outcome</th>
                <th style={thStyle}>Hours</th>
                <th style={thStyle}>Time cost</th>
                <th style={thStyle}>Claims</th>
                <th style={thStyle}>Total</th>
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => (
                <tr key={`${d.deal_kind}:${d.deal_id}`}>
                  <td style={tdStyle}>
                    {d.deal_name}
                    <div style={meta}>
                      {DEAL_KIND_LABEL[d.deal_kind]}, {d.stage}
                    </div>
                  </td>
                  <td style={tdStyle}>
                    <StatusTag status={d.outcome} label={d.outcome === 'open' ? 'Open' : d.outcome === 'won' ? 'Won' : 'Lost'} />
                  </td>
                  <td style={tdStyle}>
                    {d.hours}
                    {d.hours_without_rate ? <div style={meta}>{d.hours_without_rate} without a rate</div> : null}
                  </td>
                  <td style={tdStyle}>{moneyText(moneyOrZero(d.time_cost, 'AED'))}</td>
                  <td style={tdStyle}>{moneyText(moneyOrZero(d.expense_cost, 'AED'))}</td>
                  <td style={{ ...tdStyle, fontWeight: 600 }}>{moneyText(moneyOrZero(d.total_cost, 'AED'))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <h3 style={{ margin: '8px 0 0', fontSize: 15 }}>Client delivery margin</h3>
        <p style={{ ...meta, margin: 0 }}>Invoiced revenue (before VAT, less credit notes) minus delivery time at cost rates and project costs.</p>
        {margins.length ? (
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Client</th>
                <th style={thStyle}>Revenue</th>
                <th style={thStyle}>Delivery cost</th>
                <th style={thStyle}>Margin</th>
              </tr>
            </thead>
            <tbody>
              {margins.map((m) => (
                <tr key={m.client_id}>
                  <td style={tdStyle}>{m.client_name}</td>
                  <td style={tdStyle}>{moneyText(moneyOrZero(m.revenue, 'AED'))}</td>
                  <td style={tdStyle}>
                    {moneyText(moneyOrZero(m.delivery_cost, 'AED'))}
                    <div style={meta}>{m.time_hours} hours</div>
                  </td>
                  <td style={{ ...tdStyle, fontWeight: 600 }}>
                    {moneyText(moneyOrZero(m.margin, 'AED'))}
                    {m.margin_percent !== null ? <div style={meta}>{m.margin_percent}%</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Notice>No invoiced clients in this period.</Notice>
        )}
      </Section>
    </div>
  )
}
