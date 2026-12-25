import { formatAmount, moneyOrZero, sumAmounts, toDecimalString } from '../lib/money/index'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Wallet } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import { errorMessage } from '../lib/errors'
import {
  createPayrollRun,
  generatePayrollLinesFromHr,
  listPayrollLines,
  listPayrollRuns,
  setPayrollRunStatus,
  submitPayrollForApproval,
  type PayrollLine,
  type PayrollRun,
} from '../lib/featureSliceStores'
import {
  buildWpsCsvDraft,
  buildWpsSifDraft,
  periodBoundsFromYyyyMm,
  wpsFileReadiness,
  type WpsLine,
} from '../lib/wpsGratuity'
import { logPayrollExport } from '../lib/opsSliceStores'
import { PAYROLL_CSV_COLUMNS } from '../lib/payrollCsv'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const EMPLOYER_KEY = 'highmast.wpsEmployerId'

/** M8: payroll runs, lines from HR, WPS/SIF draft export, maker-checker submit. */
export default function PayrollPage() {
  const { appUserId } = useAuth()
  const { showToast } = useToast()
  const [rows, setRows] = useState<PayrollRun[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lines, setLines] = useState<PayrollLine[]>([])
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7))
  const [employerId, setEmployerId] = useState(() => {
    try {
      return localStorage.getItem(EMPLOYER_KEY) || ''
    } catch {
      return ''
    }
  })
  const [loading, setLoading] = useState(true)
  const [linesLoading, setLinesLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const runs = await listPayrollRuns()
      setRows(runs)
      if (selectedId && !runs.some((r) => r.id === selectedId)) setSelectedId(null)
    } catch (e) {
      showToast(errorMessage(e, 'Could not load payroll'), 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast, selectedId])

  const loadLines = useCallback(
    async (runId: string) => {
      setLinesLoading(true)
      try {
        setLines(await listPayrollLines(runId))
      } catch (e) {
        showToast(errorMessage(e, 'Could not load lines'), 'error')
      } finally {
        setLinesLoading(false)
      }
    },
    [showToast],
  )

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (selectedId) void loadLines(selectedId)
    else setLines([])
  }, [selectedId, loadLines])

  async function onCreate(e: React.FormEvent) {
    e.preventDefault()
    try {
      const id = await createPayrollRun(period, appUserId)
      showToast('Payroll run created', 'success')
      setSelectedId(id)
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Could not create run'), 'error')
    }
  }

  async function importPayrollCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      const objects = csvRowsToObjects(headers, csvRows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of PAYROLL_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, PAYROLL_CSV_COLUMNS)
      if (!ok.length && errors.length) {
        showToast(errors[0] || 'No valid payroll rows', 'error')
        return
      }
      const existing = new Set(rows.map((r) => r.period_yyyy_mm))
      let saved = 0
      let skipped = errors.length
      for (const row of ok) {
        const periodKey = row.period_yyyy_mm.slice(0, 7)
        if (!/^\d{4}-\d{2}$/.test(periodKey) || existing.has(periodKey)) {
          skipped += 1
          continue
        }
        await createPayrollRun(periodKey, appUserId)
        existing.add(periodKey)
        saved += 1
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${saved} payroll run(s)${skipNote}`, 'success')
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Payroll CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  async function onGenerate() {
    if (!selectedId) return
    try {
      const n = await generatePayrollLinesFromHr(selectedId)
      showToast(n ? `Generated ${n} line(s) from active people` : 'No active people to generate', n ? 'success' : 'info')
      await loadLines(selectedId)
    } catch (err) {
      showToast(errorMessage(err, 'Could not generate lines'), 'error')
    }
  }

  async function onSubmitApproval() {
    if (!selectedId) return
    try {
      const result = await submitPayrollForApproval(selectedId, appUserId)
      showToast(
        result.needsApproval
          ? `Submitted for approval (AED ${formatAmount(moneyOrZero(result.totalNet, "AED"))})`
          : `Auto-approved under threshold (AED ${formatAmount(moneyOrZero(result.totalNet, "AED"))})`,
        'success',
      )
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Could not submit'), 'error')
    }
  }

  async function onMarkPaid() {
    if (!selectedId) return
    try {
      await setPayrollRunStatus(selectedId, 'paid', appUserId)
      showToast('Marked paid', 'success')
      await load()
    } catch (err) {
      showToast(errorMessage(err, 'Could not mark paid'), 'error')
    }
  }

  function toWpsLines(): WpsLine[] {
    return lines.map((l) => ({
      employeeCode: l.hr_employees?.employee_code || l.employee_id.slice(0, 8),
      employeeName: l.hr_employees?.full_name || 'Employee',
      iban: l.hr_employees?.iban || '',
      labourCardNo: l.hr_employees?.labour_card_no || '',
      routingCode: l.hr_employees?.bank_routing_code || '',
      amountAed: Number(l.net_aed || 0),
      fixedIncomeAed: Number(l.basic_aed || 0) + Number(l.allowances_aed || 0),
      variableIncomeAed: 0,
    }))
  }

  function downloadWpsCsv() {
    const selected = rows.find((r) => r.id === selectedId)
    if (!selected) return
    const bounds = periodBoundsFromYyyyMm(selected.period_yyyy_mm || period)
    const wpsLines = toWpsLines()
    const csv = buildWpsCsvDraft(wpsLines, bounds.payEndIso)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `wps-draft-${selected.period_yyyy_mm || period}.csv`
    a.click()
    URL.revokeObjectURL(url)
    void logPayrollExport({
      runId: selected.id,
      kind: 'wps_csv',
      lineCount: wpsLines.length,
      employerId,
      exportedBy: appUserId,
    }).catch(() => {
      /* audit is best-effort */
    })
  }

  function downloadWpsSif() {
    const selected = rows.find((r) => r.id === selectedId)
    if (!selected) return
    const periodKey = selected.period_yyyy_mm || period
    const bounds = periodBoundsFromYyyyMm(periodKey)
    const wpsLines = toWpsLines()
    const employer = { employerUniqueId: employerId, bankLabel: 'DRAFT' }
    const check = wpsFileReadiness(employer, wpsLines)
    if (!employerId.trim()) {
      showToast('Enter employer MoL / establishment ID before SIF export', 'error')
      return
    }
    try {
      localStorage.setItem(EMPLOYER_KEY, employerId.trim())
    } catch {
      /* ignore */
    }
    if (!check.ready) {
      showToast(`SIF draft has ${check.issues.length} issue(s) - file still downloads as DRAFT`, 'info')
    }
    const body = buildWpsSifDraft(employer, bounds, wpsLines)
    const blob = new Blob([body], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `wps-sif-DRAFT-${periodKey}.txt`
    a.click()
    URL.revokeObjectURL(url)
    void logPayrollExport({
      runId: selected.id,
      kind: 'wps_sif',
      lineCount: wpsLines.length,
      employerId,
      exportedBy: appUserId,
    }).catch(() => {
      /* audit is best-effort */
    })
  }

  const selected = rows.find((r) => r.id === selectedId) || null
  const totalNet = sumAmounts(lines.map((l) => l.net_aed))
  const totalGratuity = sumAmounts(lines.map((l) => l.gratuity_accrual_aed))
  const readiness = selected
    ? wpsFileReadiness({ employerUniqueId: employerId }, toWpsLines())
    : null

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>Payroll</p>
          <h1 className={docsStyles.title}>Payroll runs</h1>
          <p className={docsStyles.subtitle}>
            Generate lines from HR, export WPS CSV / SIF drafts, and route large runs through Approvals. SIF is a draft
            scaffold - not bank-certified and not legal advice.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void importPayrollCsv(f)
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
            disabled={!rows.length}
            onClick={() => {
              exportListCsv(
                'payroll-runs.csv',
                ['period_yyyy_mm', 'status', 'currency', 'notes'],
                rows.map((r) => ({
                  period_yyyy_mm: r.period_yyyy_mm,
                  status: r.status,
                  currency: r.currency,
                  notes: r.notes,
                })),
              )
              showToast('Payroll runs CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        </div>
      </header>

      <form
        onSubmit={(e) => void onCreate(e)}
        style={{ ...cardStyle, marginBottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}
      >
        <label style={labelStyle}>
          Period (YYYY-MM)
          <input style={inputStyle} value={period} onChange={(e) => setPeriod(e.target.value)} required pattern="\d{4}-\d{2}" />
        </label>
        <label style={labelStyle}>
          Employer MoL / establishment ID
          <input
            style={inputStyle}
            value={employerId}
            onChange={(e) => setEmployerId(e.target.value)}
            placeholder="digits only"
          />
        </label>
        <button type="submit" style={buttonPrimaryStyle}>
          Create draft run
        </button>
      </form>

      {loading ? (
        <p style={{ color: colors.muted }}>Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Wallet size={22} />} title="No payroll runs" subtitle="Create a draft for this month." />
      ) : (
        <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
          {rows.map((r) => (
            <article
              key={r.id}
              style={{
                ...cardStyle,
                cursor: 'pointer',
                borderColor: selectedId === r.id ? colors.accent : undefined,
              }}
              onClick={() => setSelectedId(r.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setSelectedId(r.id)
              }}
              role="button"
              tabIndex={0}
            >
              <strong>{r.period_yyyy_mm}</strong>
              <span style={{ marginLeft: 8, color: colors.muted, fontSize: 13 }}>{r.status}</span>
            </article>
          ))}
        </div>
      )}

      {selected ? (
        <section style={{ ...cardStyle, display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong>
                {selected.period_yyyy_mm} · {selected.status}
              </strong>
              <div style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>
                Net AED {formatAmount(moneyOrZero(totalNet, 'AED'))} · Draft gratuity AED {formatAmount(moneyOrZero(totalGratuity, 'AED'))} · {lines.length} line(s)
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {selected.status === 'draft' ? (
                <>
                  <button type="button" style={buttonSecondaryStyle} onClick={() => void onGenerate()}>
                    Generate from HR
                  </button>
                  <button type="button" style={buttonPrimaryStyle} onClick={() => void onSubmitApproval()} disabled={!lines.length}>
                    Submit / approve
                  </button>
                </>
              ) : null}
              {selected.status === 'approved' ? (
                <button type="button" style={buttonPrimaryStyle} onClick={() => void onMarkPaid()}>
                  Mark paid
                </button>
              ) : null}
              <button type="button" style={buttonSecondaryStyle} onClick={downloadWpsCsv} disabled={!lines.length}>
                Download WPS CSV
              </button>
              <button type="button" style={buttonSecondaryStyle} onClick={downloadWpsSif} disabled={!lines.length}>
                Download SIF draft
              </button>
            </div>
          </div>

          {readiness && lines.length ? (
            <p style={{ margin: 0, fontSize: 12, color: readiness.ready ? colors.muted : colors.warn }}>
              {readiness.ready
                ? 'SIF draft readiness: all required fields present (still not bank-certified).'
                : `SIF draft issues (${readiness.issues.length}): ${readiness.issues.slice(0, 3).join(' · ')}${
                    readiness.issues.length > 3 ? '…' : ''
                  }`}
            </p>
          ) : null}

          {linesLoading ? (
            <p style={{ color: colors.muted, margin: 0 }}>Loading lines…</p>
          ) : lines.length === 0 ? (
            <p style={{ color: colors.muted, margin: 0 }}>No lines yet - generate from active people.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: colors.muted }}>
                    <th style={{ padding: '6px 8px' }}>Employee</th>
                    <th style={{ padding: '6px 8px' }}>Basic</th>
                    <th style={{ padding: '6px 8px' }}>Allow.</th>
                    <th style={{ padding: '6px 8px' }}>Deduct.</th>
                    <th style={{ padding: '6px 8px' }}>Net</th>
                    <th style={{ padding: '6px 8px' }}>Gratuity</th>
                    <th style={{ padding: '6px 8px' }}>WPS</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} style={{ borderTop: `1px solid ${colors.border}` }}>
                      <td style={{ padding: '6px 8px' }}>
                        {l.hr_employees?.full_name || l.employee_id.slice(0, 8)}
                        <div style={{ color: colors.muted, fontSize: 11 }}>{l.hr_employees?.employee_code}</div>
                      </td>
                      <td style={{ padding: '6px 8px' }}>{toDecimalString(moneyOrZero(l.basic_aed, 'AED'))}</td>
                      <td style={{ padding: '6px 8px' }}>{toDecimalString(moneyOrZero(l.allowances_aed, 'AED'))}</td>
                      <td style={{ padding: '6px 8px' }}>{toDecimalString(moneyOrZero(l.deductions_aed, 'AED'))}</td>
                      <td style={{ padding: '6px 8px' }}>{toDecimalString(moneyOrZero(l.net_aed, 'AED'))}</td>
                      <td style={{ padding: '6px 8px' }}>{toDecimalString(moneyOrZero(l.gratuity_accrual_aed, 'AED'))}</td>
                      <td style={{ padding: '6px 8px' }}>{l.wps_ready ? 'ready' : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}
