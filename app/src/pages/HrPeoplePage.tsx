import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import HrProtectedPanel from '../components/sensitive/HrProtectedPanel'
import SavedViewsBar from '../components/SavedViewsBar'
import { errorMessage } from '../lib/errors'
import {
  createHrEmployee,
  listHrEmployees,
  restoreHrEmployee,
  softDeleteHrEmployee,
  updateHrEmployee,
  type HrEmployee,
} from '../lib/featureSliceStores'
import EndOfServicePanel from '../components/hr/EndOfServicePanel'
import { countryRule, uaeGratuity, unpaidDays } from '../lib/endOfService'
import { loadHrAbsence, type HrAbsence } from '../lib/hrServiceStore'
import { toNumber } from '../lib/money/index'
import { useSettings } from '../contexts/SettingsContext'
import { HR_PEOPLE_CSV_COLUMNS } from '../lib/hrPeopleCsv'
import {
  getHrPeoplePay,
  listHrPeopleMasked,
  type HrPay,
  type HrPeopleMasked,
} from '../lib/fieldEncryption/fieldEncryption'
import { ibanLabel, payFromRows, salaryLabel, visibleSalary } from '../lib/hrPayView'
import { loadHrDeployments, type HrDeploymentsLoad } from '../lib/hrDeploymentsStore'
import { billedTotals, type BilledRow, type Deployment } from '../lib/hrDeployments'
import { formatMoneyAmount } from '../lib/currency'
import EmployeeDocumentsPanel, { ExpiryBadge } from '../components/hr/EmployeeDocumentsPanel'
import { currentDocs, expiringDocs, type HrDocument } from '../lib/hrDocuments'
import { loadHrDocuments, type HrDocumentsLoad } from '../lib/hrDocumentsStore'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  inputStyle,
  labelStyle,
  selectStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const STATUSES = ['active', 'onboarding', 'leave', 'exited'] as const

function shortDate(d: string | null): string {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Today plus n days, as YYYY-MM-DD (local). */
function addDaysIso(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
}

/** What was invoiced for this employee's work: one row per invoice line, credit notes negative. */
function Invoiced({ rows }: { rows: BilledRow[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, 6)
  const totals = billedTotals(rows)
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 600 }}>
        Invoiced for their work:{' '}
        {totals.map((t) => formatMoneyAmount(t.net, t.currency)).join(' + ')}{' '}
        <span style={{ fontWeight: 400, color: colors.muted }}>before VAT, credit notes taken off</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ fontSize: 12, borderCollapse: 'collapse', marginTop: 4 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: colors.muted }}>
              <th style={{ padding: '2px 8px 2px 0' }}>Month</th>
              <th style={{ padding: '2px 8px' }}>Client</th>
              <th style={{ padding: '2px 8px' }}>Document</th>
              <th style={{ padding: '2px 0 2px 8px', textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.ref}-${r.personnelId}-${r.net}-${r.date}`}>
                <td style={{ padding: '2px 8px 2px 0' }}>{monthLabel(r.month)}</td>
                <td style={{ padding: '2px 8px' }}>{r.clientName}</td>
                <td style={{ padding: '2px 8px' }}>
                  <Link to={`/invoices?ref=${encodeURIComponent(r.ref)}`}>{r.ref}</Link>
                  {r.kind === 'credit_note' ? ' (credit note)' : ''}
                </td>
                <td style={{ padding: '2px 0 2px 8px', textAlign: 'right' }}>{formatMoneyAmount(r.net, r.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 6 ? (
        <button type="button" style={{ ...buttonSecondaryStyle, padding: '2px 8px', fontSize: 12, marginTop: 4 }} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      ) : null}
    </div>
  )
}

/** Client work: the service contracts this employee is nominated under. */
function ClientWork({ list }: { list: Deployment[] }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 600 }}>Client work</div>
      <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, display: 'grid', gap: 2 }}>
        {list.map((d) => (
          <li key={d.personnelId} style={{ fontSize: 12, color: d.status === 'Active' ? undefined : colors.muted }}>
            <Link to={d.clientId ? `/clients/${d.clientId}` : '/service-contracts'}>{d.clientName}</Link>
            {' · '}
            {[
              d.contractNumber || d.contractTitle,
              d.role,
              d.monthlyRate != null ? `${formatMoneyAmount(d.monthlyRate, d.currency || 'AED')} a month` : '',
              `${shortDate(d.start)} to ${d.end ? shortDate(d.end) : 'ongoing'}`,
              d.status,
            ]
              .filter(Boolean)
              .join(' · ')}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** M6: employee directory with edit + gratuity draft preview. */
export default function HrPeoplePage() {
  const { appUserId } = useAuth()
  const { showToast } = useToast()
  const [rows, setRows] = useState<HrEmployee[]>([])
  // Salary and IBAN are masked until "Show pay" (read through the database, logged).
  const [masked, setMasked] = useState<Map<string, HrPeopleMasked> | null>(null)
  const [pay, setPay] = useState<Map<string, HrPay> | null>(null)
  const [payBusy, setPayBusy] = useState(false)
  const [directory, setDirectory] = useState<HrEmployee[]>([])
  const [filter, setFilter] = useState('active')
  const [editing, setEditing] = useState<HrEmployee | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [title, setTitle] = useState('')
  const [department, setDepartment] = useState('')
  const [code, setCode] = useState('')
  const [salary, setSalary] = useState('')
  const [allowances, setAllowances] = useState('')
  const [iban, setIban] = useState('')
  const [labourCard, setLabourCard] = useState('')
  const [routing, setRouting] = useState('')
  const [startDate, setStartDate] = useState('')
  const [reportsToId, setReportsToId] = useState('')
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [deployments, setDeployments] = useState<HrDeploymentsLoad | null>(null)
  const [documents, setDocuments] = useState<HrDocumentsLoad | null>(null)
  const [openFile, setOpenFile] = useState<Set<string>>(new Set())
  const [openEos, setOpenEos] = useState<Set<string>>(new Set())
  const [absence, setAbsence] = useState<HrAbsence | null>(null)
  const { settings } = useSettings()
  const registeredCountry = settings.registeredCountry || ''
  const country = countryRule(registeredCountry)
  const peopleViewFilters = useMemo(
    () => ({ status: filter, archived: showArchived ? '1' : '0' }),
    [filter, showArchived],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const listOpts = { includeDeleted: showArchived }
      const [filtered, all] = await Promise.all([
        listHrEmployees(filter, listOpts),
        listHrEmployees('all', listOpts),
      ])
      setRows(filtered)
      setDirectory(all)
      setMasked(await listHrPeopleMasked().catch(() => null))
    } catch (e) {
      showToast(errorMessage(e, 'Could not load people'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast, filter, showArchived])

  useEffect(() => {
    void load()
  }, [load])

  const loadDocuments = useCallback(async () => {
    try {
      setDocuments(await loadHrDocuments())
    } catch (e) {
      setDocuments(null)
      showToast(errorMessage(e, 'Could not load employee documents'), 'error')
    }
  }, [showToast])

  useEffect(() => {
    void loadDocuments()
  }, [loadDocuments])

  useEffect(() => {
    loadHrAbsence()
      .then(setAbsence)
      .catch(() => setAbsence(null))
  }, [])

  // The contract type and reason columns come with hr-end-of-service.sql.
  const eosColumnsReady = directory.length > 0 && 'exit_reason' in directory[0]

  const docsByEmployee = useMemo(() => {
    const m = new Map<string, HrDocument[]>()
    for (const d of documents?.docs || []) {
      const list = m.get(d.employee_id) || []
      list.push(d)
      m.set(d.employee_id, list)
    }
    return m
  }, [documents])

  const expiring = useMemo(() => expiringDocs(documents?.docs || [], directory), [documents, directory])

  function toggleEos(id: string) {
    setOpenEos((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  function toggleFile(id: string) {
    setOpenFile((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  useEffect(() => {
    loadHrDeployments()
      .then(setDeployments)
      .catch(() => setDeployments(null))
  }, [])

  function resetForm() {
    setEditing(null)
    setName('')
    setEmail('')
    setTitle('')
    setDepartment('')
    setCode('')
    setSalary('')
    setAllowances('')
    setIban('')
    setLabourCard('')
    setRouting('')
    setStartDate('')
    setReportsToId('')
  }

  function startEdit(r: HrEmployee) {
    setEditing(r)
    setName(r.full_name)
    setEmail(r.email)
    setTitle(r.job_title)
    setDepartment(r.department)
    setCode(r.employee_code)
    // With fle.enforce.hr on, the plain columns are blank: use the shown pay, or leave
    // the box empty (saving an empty box keeps the stored, encrypted value).
    const shown = pay?.get(r.id)
    const basic = shown ? shown.basic_salary_aed : r.basic_salary_aed
    setSalary(basic != null ? String(basic) : '')
    setAllowances(String(r.allowances_aed || ''))
    setIban(shown ? shown.iban : r.iban || '')
    setLabourCard(r.labour_card_no || '')
    setRouting(r.bank_routing_code || '')
    setStartDate(r.start_date || '')
    setReportsToId(r.reports_to_id || '')
  }

  /** Plain salary and IBAN for everyone: role checked, rate limited and logged by the database. */
  async function loadPay(reason: string): Promise<Map<string, HrPay> | null> {
    const res = await getHrPeoplePay(reason)
    if (res.outcome === 'revealed') return res.pay
    if (res.outcome === 'not_applied') return payFromRows(directory)
    showToast(
      res.outcome === 'rate_limited'
        ? 'Too many pay views in the last 10 minutes. Try again shortly.'
        : 'Only managers and admins can see pay.',
      'error',
    )
    return null
  }

  async function togglePay() {
    if (pay) {
      setPay(null)
      return
    }
    setPayBusy(true)
    try {
      setPay(await loadPay('Show pay on People page'))
    } catch (err) {
      showToast(errorMessage(err, 'Could not load pay'), 'error')
    } finally {
      setPayBusy(false)
    }
  }

  const fmtAed = (n: number) => formatMoneyAmount(n, 'AED')
  const hiddenSaved = (key: 'has_salary' | 'has_iban') =>
    Boolean(editing && !pay && masked?.get(editing.id)?.[key])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    const payload = {
      full_name: name,
      email,
      job_title: title,
      department,
      employee_code: code || undefined,
      basic_salary_aed: salary ? Number(salary) : null,
      allowances_aed: allowances ? Number(allowances) : 0,
      iban,
      labour_card_no: labourCard,
      bank_routing_code: routing,
      start_date: startDate || null,
      reports_to_id: reportsToId || null,
    }
    try {
      if (editing) {
        await updateHrEmployee(editing.id, {
          ...payload,
          employee_code: code || editing.employee_code,
        })
        showToast('Person updated', 'success')
      } else {
        await createHrEmployee(payload)
        showToast('Person added', 'success')
      }
      resetForm()
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Could not save person'), 'error')
    }
  }

  async function setStatus(r: HrEmployee, employment_status: string) {
    try {
      await updateHrEmployee(r.id, { employment_status })
      showToast(`Marked ${employment_status}`, 'success')
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Could not update status'), 'error')
    }
  }

  async function importPeopleCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      const objects = csvRowsToObjects(headers, csvRows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of HR_PEOPLE_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, HR_PEOPLE_CSV_COLUMNS)
      if (!ok.length && errors.length) {
        showToast(errors[0] || 'No valid people rows', 'error')
        return
      }
      const byCode = new Map(
        directory
          .filter((p) => p.employee_code)
          .map((p) => [p.employee_code.toLowerCase(), p] as const),
      )
      let saved = 0
      let skipped = errors.length
      for (const row of ok) {
        const status = (STATUSES as readonly string[]).includes(row.employment_status)
          ? row.employment_status
          : 'active'
        const salary = row.basic_salary_aed ? Number(row.basic_salary_aed) : null
        const code = (row.employee_code || '').trim()
        const existing = code ? byCode.get(code.toLowerCase()) : undefined
        if (existing) {
          await updateHrEmployee(existing.id, {
            full_name: row.full_name,
            email: row.email || existing.email,
            job_title: row.job_title || existing.job_title,
            department: row.department || existing.department,
            employment_status: status,
            start_date: row.start_date || existing.start_date,
            basic_salary_aed: salary != null && Number.isFinite(salary) ? salary : existing.basic_salary_aed,
            reports_to_id: row.reports_to_id || existing.reports_to_id,
          })
        } else {
          await createHrEmployee({
            full_name: row.full_name,
            email: row.email || '',
            job_title: row.job_title || '',
            department: row.department || '',
            employee_code: code || undefined,
            employment_status: status,
            start_date: row.start_date || null,
            basic_salary_aed: salary != null && Number.isFinite(salary) ? salary : null,
            reports_to_id: row.reports_to_id || null,
          })
        }
        saved += 1
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${saved} person(s)${skipNote}`, 'success')
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'People CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>HR</p>
          <h1 className={docsStyles.title}>People</h1>
          <p className={docsStyles.subtitle}>
            Directory, pay, employee files, days worked and end of service (UAE Labour Law). Planning figures, not legal advice.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importPeopleCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!rows.length || payBusy}
            onClick={async () => {
              let exportPay: Map<string, HrPay> | null = null
              try {
                exportPay = pay ?? (await loadPay('People CSV export'))
              } catch (err) {
                showToast(errorMessage(err, 'Could not load pay'), 'error')
              }
              exportListCsv(
                'hr-people.csv',
                [
                  'employee_code',
                  'full_name',
                  'email',
                  'job_title',
                  'department',
                  'employment_status',
                  'start_date',
                  'basic_salary_aed',
                  'reports_to_id',
                ],
                rows.map((r) => ({
                  employee_code: r.employee_code,
                  full_name: r.full_name,
                  email: r.email,
                  job_title: r.job_title,
                  department: r.department,
                  employment_status: r.employment_status,
                  start_date: r.start_date || '',
                  basic_salary_aed: visibleSalary(r, exportPay) ?? '',
                  reports_to_id: r.reports_to_id || '',
                })),
              )
              showToast(exportPay ? 'People CSV downloaded' : 'People CSV downloaded without salaries', 'success')
            }}
          >
            Export CSV
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={payBusy}
            aria-pressed={Boolean(pay)}
            onClick={() => void togglePay()}
          >
            {payBusy ? 'Loading pay…' : pay ? 'Hide pay' : 'Show pay'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? 'Hide archived' : 'Show archived'}
          </button>
        </div>
      </header>

      <SavedViewsBar
        moduleId="hr_people"
        filters={peopleViewFilters}
        ownerUserId={appUserId}
        canWrite
        applyDefaultOnLoad={false}
        onApply={(f) => {
          setFilter(String(f.status || 'active'))
          setShowArchived(String(f.archived || '0') === '1')
        }}
        onToast={showToast}
        filtersEqual={(a, b) =>
          String(a.status || 'active') === String(b.status || 'active') &&
          String(a.archived || '0') === String(b.archived || '0')
        }
      />

      {deployments?.ready && deployments.unlinked > 0 ? (
        <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
          {deployments.unlinked === 1 ? 'One person' : `${deployments.unlinked} people`} on service contracts{' '}
          {deployments.unlinked === 1 ? 'is' : 'are'} not linked to an employee here yet. Link them in{' '}
          <Link to="/service-contracts">Service contracts</Link>, People, Edit.
        </p>
      ) : null}

      {documents && !documents.ready ? (
        <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
          Employee files (ID, passport, visa, labour card) are switched off until the SQL{' '}
          <code>hr-employee-documents.sql</code> is run in Supabase.
        </p>
      ) : null}

      {expiring.length ? (
        <section style={{ ...cardStyle, marginBottom: 12 }} aria-label="Documents expiring">
          <strong style={{ fontSize: 14 }}>Documents expiring in the next 60 days or already expired</strong>
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 4 }}>
            {expiring.map((x) => (
              <li key={`${x.employeeId}-${x.label}-${x.expiresOn}`} style={{ fontSize: 13, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => {
                    setOpenFile((s) => new Set(s).add(x.employeeId))
                    document.getElementById(`hr-person-${x.employeeId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }}
                  style={{ background: 'none', border: 0, padding: 0, color: colors.accentText, cursor: 'pointer', fontSize: 13 }}
                >
                  {x.employeeName}
                </button>
                <span>{x.label}</span>
                <ExpiryBadge expiresOn={x.expiresOn} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div style={{ marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={labelStyle}>
          Filter
          <select style={selectStyle} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      <form
        onSubmit={(e) => void onSubmit(e)}
        style={{ ...cardStyle, marginBottom: 16, display: 'grid', gap: 10, maxWidth: 640 }}
      >
        <strong>{editing ? 'Edit person' : 'Add person'}</strong>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          <label style={labelStyle}>
            Full name
            <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label style={labelStyle}>
            Code
            <input style={inputStyle} value={code} onChange={(e) => setCode(e.target.value)} placeholder="auto" />
          </label>
          <label style={labelStyle}>
            Email
            <input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Job title
            <input style={inputStyle} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Department
            <input style={inputStyle} value={department} onChange={(e) => setDepartment(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Start date
            <input style={inputStyle} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Basic (AED)
            <input
              style={inputStyle}
              type="number"
              min={0}
              step="0.01"
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
              placeholder={hiddenSaved('has_salary') ? 'Saved, hidden. Type to change' : undefined}
            />
          </label>
          <label style={labelStyle}>
            Allowances (AED)
            <input
              style={inputStyle}
              type="number"
              min={0}
              step="0.01"
              value={allowances}
              onChange={(e) => setAllowances(e.target.value)}
            />
          </label>
          <label style={{ ...labelStyle, gridColumn: '1 / -1' }}>
            IBAN (WPS draft)
            <input
              style={inputStyle}
              value={iban}
              onChange={(e) => setIban(e.target.value)}
              placeholder={hiddenSaved('has_iban') ? 'Saved, hidden. Type to change' : 'AE…'}
            />
          </label>
          {editing ? (
            <div style={{ gridColumn: '1 / -1' }}>
              <HrProtectedPanel employeeId={editing.id} />
            </div>
          ) : null}
          <label style={labelStyle}>
            Labour / MoL number
            <input style={inputStyle} value={labourCard} onChange={(e) => setLabourCard(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Bank routing (9 digits)
            <input style={inputStyle} value={routing} onChange={(e) => setRouting(e.target.value)} />
          </label>
          <label style={labelStyle}>
            Reports to
            <select
              style={selectStyle}
              value={reportsToId}
              onChange={(e) => setReportsToId(e.target.value)}
              aria-label="Reports to"
            >
              <option value="">-</option>
              {directory
                .filter((r) => r.id !== editing?.id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" style={buttonPrimaryStyle}>
            {editing ? 'Save changes' : 'Add person'}
          </button>
          {editing ? (
            <button type="button" style={buttonSecondaryStyle} onClick={resetForm}>
              Cancel
            </button>
          ) : null}
        </div>
      </form>

      {loading ? (
        <p style={{ color: colors.muted }}>Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Users size={22} />} title="No people yet" subtitle="Add the first employee to start HR." />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {rows.map((r) => {
            const myLeave = absence?.leave.get(r.id) || []
            const myAbsent = absence?.absent.get(r.id) || []
            const asOf = r.end_date || addDaysIso(0)
            const basicShown = visibleSalary(r, pay)
            const eos =
              r.start_date && country.supported && pay
                ? uaeGratuity({
                    startDate: r.start_date,
                    endDate: asOf,
                    basicMonthly: basicShown,
                    unpaidDays: unpaidDays(r.start_date, asOf, myLeave, myAbsent),
                  })
                : null
            const archived = Boolean(r.deleted_at)
            const myDocs = docsByEmployee.get(r.id) || []
            const flagged = currentDocs(myDocs).filter((d) => d.expires_on && d.expires_on <= addDaysIso(60)).length
            return (
              <article key={r.id} id={`hr-person-${r.id}`} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <strong>
                      {r.full_name}{' '}
                      <span style={{ color: colors.muted, fontWeight: 400, fontSize: 13 }}>{r.employee_code}</span>
                      {archived ? (
                        <span style={{ color: colors.muted, fontWeight: 400, fontSize: 13 }}> · archived</span>
                      ) : null}
                    </strong>
                    <div style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>
                      {[r.job_title, r.department, r.email, r.employment_status].filter(Boolean).join(' · ')}
                      {r.reports_to_id
                        ? ` · reports to ${directory.find((m) => m.id === r.reports_to_id)?.full_name || '…'}`
                        : ''}
                    </div>
                    <div style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
                      Basic {salaryLabel(r, pay, masked, fmtAed)} · Allowances {fmtAed(Number(r.allowances_aed) || 0)}
                      {ibanLabel(r, pay, masked) ? ` · ${ibanLabel(r, pay, masked)}` : ' · no IBAN'}
                      {r.labour_card_no ? ` · MoL ${r.labour_card_no}` : ''}
                      {r.bank_routing_code ? ` · routing ${r.bank_routing_code}` : ''}
                    </div>
                    <div style={{ color: colors.muted2, fontSize: 12, marginTop: 4 }}>
                      {eos
                        ? `Days worked: ${eos.serviceDays.toLocaleString('en-GB')}${
                            eos.unpaidDays ? ` (${eos.unpaidDays} unpaid not counted)` : ''
                          } · End of service ${r.end_date ? `at ${r.end_date}` : 'if leaving today'}: ${formatMoneyAmount(toNumber(eos.amount), 'AED')}`
                        : !r.start_date
                          ? 'Add a start date to see days worked and end of service.'
                          : country.supported && !pay
                            ? 'Show pay to see days worked and end of service.'
                          : `No end of service rules for ${country.name} (Settings, Registered country).`}
                    </div>
                    {deployments?.byEmployee.get(r.id)?.length ? (
                      <ClientWork list={deployments.byEmployee.get(r.id) || []} />
                    ) : null}
                    {deployments?.billed.get(r.id)?.length ? <Invoiced rows={deployments.billed.get(r.id) || []} /> : null}
                    {openEos.has(r.id) && !pay ? (
                      <div style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>
                        Show pay first to work out end of service.
                      </div>
                    ) : null}
                    {openEos.has(r.id) && pay ? (
                      <EndOfServicePanel
                        employee={{ ...r, basic_salary_aed: basicShown }}
                        leave={myLeave}
                        absent={myAbsent}
                        registeredCountry={registeredCountry}
                        columnsReady={eosColumnsReady}
                        onSaved={load}
                      />
                    ) : null}
                    {documents?.ready && openFile.has(r.id) ? (
                      <EmployeeDocumentsPanel
                        employeeId={r.id}
                        docs={myDocs}
                        driveFolderUrl={r.drive_folder_url}
                        onChanged={async () => {
                          await Promise.all([loadDocuments(), load()])
                        }}
                      />
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'start' }}>
                    <button type="button" style={buttonSecondaryStyle} onClick={() => startEdit(r)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      style={buttonSecondaryStyle}
                      aria-expanded={openEos.has(r.id)}
                      onClick={() => toggleEos(r.id)}
                    >
                      {openEos.has(r.id) ? 'Hide end of service' : 'End of service'}
                    </button>
                    {documents?.ready ? (
                      <button
                        type="button"
                        style={buttonSecondaryStyle}
                        aria-expanded={openFile.has(r.id)}
                        onClick={() => toggleFile(r.id)}
                      >
                        {openFile.has(r.id) ? 'Hide file' : `File (${myDocs.length})`}
                        {flagged ? <span style={{ color: colors.danger }}>{` · ${flagged} expiring`}</span> : null}
                      </button>
                    ) : null}
                    <select
                      style={selectStyle}
                      value={r.employment_status}
                      onChange={(e) => void setStatus(r, e.target.value)}
                      aria-label={`Status for ${r.full_name}`}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      style={buttonSecondaryStyle}
                      onClick={() => {
                        if (
                          !window.confirm(
                            archived ? `Restore ${r.full_name}?` : `Archive ${r.full_name}?`,
                          )
                        ) {
                          return
                        }
                        void (archived ? restoreHrEmployee(r.id) : softDeleteHrEmployee(r.id))
                          .then(() => {
                            showToast(archived ? 'Person restored' : 'Person archived', 'success')
                            if (editing?.id === r.id) resetForm()
                            return load()
                          })
                          .catch((err) => showToast(errorMessage(err, 'Archive failed'), 'error'))
                      }}
                    >
                      {archived ? 'Restore' : 'Archive'}
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
