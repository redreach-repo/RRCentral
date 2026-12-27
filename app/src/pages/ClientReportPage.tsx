import { roundTo } from '../lib/numberFormat'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { addMonths, format, parseISO } from 'date-fns'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { getAccount } from '../lib/accountsStore'
import {
  BUILD_STAGE_STATUSES,
  TIME_CATEGORIES,
  buildProgress,
  calculateOverage,
  hoursInMonth,
  monthKey,
  monthLabel,
  orderedStages,
  ratesFromSettings,
  stageLabel,
} from '../lib/delivery'
import {
  addTimeEntry,
  currentContract,
  listContracts,
  listPackages,
  listRequirements,
  listStages,
  listTimeEntries,
  listUsage,
} from '../lib/deliveryStore'
import { errorMessage } from '../lib/errors'
import { reportFacts } from '../lib/aiAssist'
import { runAi } from '../lib/aiAssistStore'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../lib/listIo'
import { resolvedInMonth } from '../lib/support'
import { listTickets } from '../lib/supportStore'
import { formatAED } from '../lib/money'
import { useToast } from '../contexts/ToastContext'
import type {
  Account,
  BuildStage,
  Contract,
  DeliveryPackage,
  Requirement,
  Ticket,
  TimeCategory,
  TimeEntry,
  UsageRecord,
} from '../lib/types'
import styles from './ClientReportPage.module.css'
import { companyNameOf } from '../lib/companyIdentity'

const HOURS_CSV_HEADERS = ['date', 'category', 'hours', 'notes'] as const
const TIME_CATEGORY_VALUES = new Set(TIME_CATEGORIES.map((c) => c.value))

function parseTimeCategory(raw: string): TimeCategory | null {
  const token = raw.trim().toLowerCase()
  if (!token) return null
  if (TIME_CATEGORY_VALUES.has(token as TimeCategory)) return token as TimeCategory
  const byLabel = TIME_CATEGORIES.find((c) => c.label.toLowerCase() === token)
  return byLabel?.value ?? null
}

/** Printable monthly client report: hours, usage, tickets, build status, next month plan. */
export default function ClientReportPage() {
  const { id = '' } = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const { t } = useI18n()
  const { settings } = useSettings()
  const { user, appUserId } = useAuth()
  const { showToast } = useToast()
  const rates = useMemo(() => ratesFromSettings(settings), [settings])
  const month = monthKey(searchParams.get('month') ? `${searchParams.get('month')}-01` : new Date())
  const [account, setAccount] = useState<Account | null>(null)
  const [contract, setContract] = useState<Contract | null>(null)
  const [pkg, setPkg] = useState<DeliveryPackage | null>(null)
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [usage, setUsage] = useState<UsageRecord[]>([])
  const [stages, setStages] = useState<BuildStage[]>([])
  const [requirements, setRequirements] = useState<Requirement[]>([])
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [planEdits, setPlanEdits] = useState<Record<string, string>>({})
  const [summaries, setSummaries] = useState<Record<string, string>>({})
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const acc = await getAccount(id)
        if (!alive) return
        setAccount(acc)
        if (!acc) return
        const [c, p, t, u, s, r, tk] = await Promise.all([
          listContracts(id),
          listPackages(),
          listTimeEntries(id),
          listUsage(id),
          listStages(id),
          listRequirements(id),
          listTickets(id),
        ])
        if (!alive) return
        const cur = currentContract(c)
        setContract(cur)
        setPkg(p.find((x) => x.id === cur?.package_id) ?? null)
        setEntries(t)
        setUsage(u)
        setStages(s)
        setRequirements(r)
        setTickets(tk)
      } catch (e) {
        setError(errorMessage(e, 'Could not load the report'))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [id])

  async function importHoursCsv(file: File) {
    if (!account) return
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const author = { appUserId, email: user?.email || '' }
      let added = 0
      let skipped = 0
      for (const row of objects) {
        const dateRaw = String(row.date || '').trim()
        const date = /^\d{4}-\d{2}-\d{2}/.test(dateRaw) ? dateRaw.slice(0, 10) : ''
        const category = parseTimeCategory(String(row.category || ''))
        const hours = Number(row.hours)
        const note = String(row.notes ?? row.note ?? '').trim().slice(0, 500)
        if (!date || !category || !Number.isFinite(hours) || hours <= 0) {
          skipped += 1
          continue
        }
        try {
          await addTimeEntry(account.id, { date, hours, category, note }, author)
          added += 1
        } catch {
          skipped += 1
        }
      }
      if (!added) {
        showToast(skipped ? 'No valid hours rows to import' : 'CSV has no data rows', 'error')
        return
      }
      const nextEntries = await listTimeEntries(account.id)
      setEntries(nextEntries)
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${added} hour entr${added === 1 ? 'y' : 'ies'}${skipNote}`, 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Client report CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const monthEntries = entries.filter((e) => monthKey(e.date) === month)
  const totalHours = hoursInMonth(entries, month)
  const usageRow = usage.find((u) => monthKey(u.month) === month)
  const overage = pkg && usageRow ? calculateOverage(usageRow, pkg, rates) : null
  const progress = buildProgress(stages)
  const openItems = requirements.filter((r) => r.status === 'open' || r.status === 'agreed')
  const nextMonth = monthLabel(monthKey(addMonths(parseISO(month), 1)))

  const defaultPlan = [
    ...(progress.done < progress.total ? [`Move the build forward: ${progress.current}.`] : []),
    ...openItems.slice(0, 6).map((r) => `${r.title}${r.is_change_request ? ' (change request)' : ''}`),
  ]
    .map((l) => `- ${l}`)
    .join('\n')
  const plan = planEdits[month] ?? defaultPlan

  if (loading) return <div className={styles.page}>{t('page.clientReport.loading')}</div>
  if (error || !account) {
    return (
      <div className={styles.page}>
        <div className={styles.sheet}>
          {error || t('page.clientReport.notFound')}{' '}
          <Link to="/accounts">{t('page.clientReport.backToAccounts')}</Link>
        </div>
      </div>
    )
  }

  const byCategory = TIME_CATEGORIES.map((c) => ({
    ...c,
    hours: roundTo(monthEntries.filter((e) => e.category === c.value).reduce((s, e) => s + Number(e.hours), 0), 2),
  })).filter((c) => c.hours > 0)
  const summary = summaries[month] ?? ''

  async function writeSummary() {
    if (!account) return
    if (summary.trim() && !window.confirm('Replace the summary with a new AI draft?')) return
    const resolved = resolvedInMonth(tickets, month)
    const answered = resolved.filter((t) => t.first_response_at && t.sla_due_at)
    setAiBusy(true)
    setAiError('')
    try {
      const r = await runAi(account.id, {
        feature: 'report_summary',
        accountName: account.name,
        monthLabel: monthLabel(month),
        facts: reportFacts({
          hours: totalHours,
          targetHours: pkg ? pkg.target_hours : null,
          hoursByWork: byCategory.map((c) => ({ label: c.label, hours: c.hours })),
          ticketsResolved: resolved.length,
          ticketsOpened: tickets.filter((t) => monthKey(t.created_at) === month).length,
          answered: answered.length,
          answeredOnTime: answered.filter((t) => String(t.first_response_at) <= String(t.sla_due_at)).length,
          whatsappUsed: usageRow ? usageRow.whatsapp_marketing_count + usageRow.whatsapp_service_count : null,
          whatsappIncluded: overage ? overage.includedWhatsapp : null,
          aboveAed: overage ? overage.totalAed : null,
          buildDone: progress.done,
          buildTotal: progress.total,
          buildCurrent: progress.current,
          comingNext: plan
            .split('\n')
            .map((l) => l.replace(/^[-*]\s*/, '').trim())
            .filter(Boolean),
        }),
      })
      setSummaries((p) => ({ ...p, [month]: r.text }))
    } catch (e) {
      setAiError(errorMessage(e, 'AI help is not available right now.'))
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        <Link to={`/accounts/${account.id}`}>
          {t('page.clientReport.backTo').replace('{name}', account.name)}
        </Link>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input
            type="month"
            aria-label="Report month"
            value={month.slice(0, 7)}
            onChange={(e) => e.target.value && setSearchParams({ month: e.target.value }, { replace: true })}
          />
          <button type="button" disabled={aiBusy} onClick={() => void writeSummary()}>
            {aiBusy ? t('page.clientReport.writing') : t('page.clientReport.writeSummary')}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importHoursCsv(file)
            }}
          />
          <button
            type="button"
            disabled={importing || aiBusy}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            onClick={() => {
              const stamp = month.slice(0, 7)
              const slug = account.name.replace(/\s+/g, '-').toLowerCase()
              exportListCsv(
                `client-report-${slug}-${stamp}-hours.csv`,
                [...HOURS_CSV_HEADERS],
                monthEntries.map((e) => ({
                  date: e.date,
                  category: e.category,
                  hours: e.hours,
                  notes: e.note || '',
                })),
              )
              const monthTickets = tickets.filter(
                (tk) => monthKey(tk.created_at) === month || (tk.resolved_at && monthKey(tk.resolved_at) === month),
              )
              if (monthTickets.length) {
                exportListCsv(
                  `client-report-${slug}-${stamp}-tickets.csv`,
                  ['subject', 'status', 'created_at', 'resolved_at'],
                  monthTickets.map((tk) => ({
                    subject: tk.subject || '',
                    status: tk.status,
                    created_at: tk.created_at,
                    resolved_at: tk.resolved_at || '',
                  })),
                )
              }
              showToast('Client report CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
          <button type="button" onClick={() => window.print()}>
            {t('page.clientReport.print')}
          </button>
        </div>
      </div>

      <article className={styles.sheet}>
        <div className={styles.muted} style={{ fontSize: 12, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          {t('page.clientReport.kicker').replace(
            '{company}',
            companyNameOf(settings),
          )}
        </div>
        <h1>{account.name}</h1>
        <div className={styles.muted}>
          {monthLabel(month)}
          {pkg ? t('page.clientReport.package').replace('{name}', pkg.name) : ''}
          {account.reference ? `, ${account.reference}` : ''}
        </div>

        {aiError ? <p className={styles.screenOnly} style={{ color: '#b42318', fontSize: 13 }}>{aiError}</p> : null}
        {summary || aiBusy ? (
          <>
            <h2>{t('page.clientReport.summary')}</h2>
            <textarea
              className={styles.plan}
              aria-label={t('page.clientReport.summary')}
              value={summary}
              placeholder={aiBusy ? t('page.clientReport.writingPlaceholder') : ''}
              onChange={(e) => setSummaries((p) => ({ ...p, [month]: e.target.value }))}
            />
            <div className={styles.planPrint}>{summary}</div>
          </>
        ) : null}

        <h2>{t('page.clientReport.hours')}</h2>
        <p style={{ margin: '0 0 8px' }}>
          <strong>{totalHours}h</strong> worked this month
          {pkg ? ` against a ${pkg.target_hours}h monthly target.` : '.'}
        </p>
        {byCategory.length ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Work</th>
                <th className={styles.num}>Hours</th>
              </tr>
            </thead>
            <tbody>
              {byCategory.map((c) => (
                <tr key={c.value}>
                  <td>{c.label}</td>
                  <td className={styles.num}>{c.hours}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.muted}>No hours logged for this month.</p>
        )}

        <h2>Usage</h2>
        {usageRow ? (
          <table className={styles.table}>
            <tbody>
              <tr>
                <td>WhatsApp marketing conversations</td>
                <td className={styles.num}>{usageRow.whatsapp_marketing_count.toLocaleString('en-AE')}</td>
              </tr>
              <tr>
                <td>WhatsApp service and utility conversations</td>
                <td className={styles.num}>{usageRow.whatsapp_service_count.toLocaleString('en-AE')}</td>
              </tr>
              {overage ? (
                <tr>
                  <td>Included in your plan</td>
                  <td className={styles.num}>{overage.includedWhatsapp.toLocaleString('en-AE')}</td>
                </tr>
              ) : null}
              {overage ? (
                <tr>
                  <td>
                    <strong>Usage above plan (excl. VAT)</strong>
                  </td>
                  <td className={styles.num}>
                    <strong>{formatAED(overage.totalAed)}</strong>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : (
          <p className={styles.muted}>No usage recorded for this month.</p>
        )}

        <h2>Support</h2>
        {(() => {
          const resolved = resolvedInMonth(tickets, month)
          const opened = tickets.filter((t) => monthKey(t.created_at) === month).length
          const answered = resolved.filter((t) => t.first_response_at && t.sla_due_at)
          const onTime = answered.filter((t) => String(t.first_response_at) <= String(t.sla_due_at)).length
          return resolved.length || opened ? (
            <>
              <p style={{ margin: '0 0 8px' }}>
                <strong>{resolved.length}</strong> {resolved.length === 1 ? 'request' : 'requests'} resolved this month,{' '}
                {opened} opened.
                {answered.length ? ` ${onTime} of ${answered.length} answered within the agreed response time.` : ''}
              </p>
              {resolved.length ? (
                <table className={styles.table}>
                  <tbody>
                    {resolved.map((t) => (
                      <tr key={t.id}>
                        <td>{t.subject}</td>
                        <td className={styles.num}>{t.resolved_at ? format(parseISO(t.resolved_at), 'd MMM') : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </>
          ) : (
            <p className={styles.muted}>No support requests this month.</p>
          )
        })()}

        <h2>Build status</h2>
        <p style={{ margin: '0 0 8px' }}>
          {progress.done === progress.total
            ? 'Your system is live.'
            : `${progress.done} of ${progress.total} stages done. Current stage: ${progress.current}.`}
        </p>
        <table className={styles.table}>
          <tbody>
            {orderedStages(stages).map((s) => (
              <tr key={s.stage}>
                <td>{stageLabel(s.stage)}</td>
                <td className={styles.num}>{BUILD_STAGE_STATUSES.find((o) => o.value === s.status)?.label}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2>Plan for {nextMonth}</h2>
        <textarea
          className={styles.plan}
          aria-label="Next month plan"
          value={plan}
          onChange={(e) => setPlanEdits((p) => ({ ...p, [month]: e.target.value }))}
        />
        <div className={styles.planPrint}>{plan || 'To be agreed at the monthly check in.'}</div>

        {contract ? (
          <p className={styles.muted} style={{ fontSize: 12, marginTop: 28 }}>
            Contract term {contract.term_start ? format(parseISO(contract.term_start), 'd MMM yyyy') : ''} to{' '}
            {contract.term_end ? format(parseISO(contract.term_end), 'd MMM yyyy') : ''}. Prices exclude 5% VAT.
          </p>
        ) : null}
      </article>
    </div>
  )
}
