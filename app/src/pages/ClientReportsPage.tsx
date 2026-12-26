import { decimalText } from '../lib/money/index'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addMonths, format, startOfMonth } from 'date-fns'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useToast } from '../contexts/ToastContext'
import SavedViewsBar from '../components/SavedViewsBar'
import { CLIENT_REPORT_STATUSES, CLIENT_REPORT_SUMMARY_MAX, monthLabelOf, reportMonthFor, reportRecipients } from '../lib/clientReports'
import { buildReportDrafts, loadReportQueue, saveReportSummary, sendReport, setReportSkipped, type ReportContact, type ReportQueue } from '../lib/clientReportsStore'
import { errorMessage } from '../lib/errors'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../lib/listIo'
import { roleAtLeast } from '../lib/permissions'
import type { ClientReportDraft } from '../lib/types'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  inputStyle,
  selectStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const smallBtn = { ...buttonSecondaryStyle, padding: '6px 10px', fontSize: 13 }
const muted = { color: colors.muted, fontSize: 13 }

/**
 * The Approve queue for monthly client reports. On the 1st each AI CRM client
 * gets a draft with an AI written summary; nothing goes to the client until
 * someone checks it here and presses Send.
 */
export default function ClientReportsPage() {
  const { t } = useI18n()
  const { userRole, appUserId } = useAuth()
  const { showToast } = useToast()
  const months = useMemo(() => {
    const latest = reportMonthFor(new Date())
    return Array.from({ length: 6 }, (_, i) => format(addMonths(startOfMonth(new Date(`${latest}T12:00:00`)), -i), 'yyyy-MM-01'))
  }, [])
  const [month, setMonth] = useState(months[0])
  const [queue, setQueue] = useState<ReportQueue | null>(null)
  const [building, setBuilding] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const reportsViewFilters = useMemo(
    () => ({ status: statusFilter, month }),
    [statusFilter, month],
  )
  const canImport = userRole !== 'viewer'

  const load = useCallback(async () => {
    try {
      setQueue(await loadReportQueue(month))
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the reports'), 'error')
      setQueue({ drafts: [], contacts: [], missingTable: false })
    }
  }, [month, showToast])

  useEffect(() => {
    void load()
  }, [load])

  async function build() {
    setBuilding(true)
    const r = await buildReportDrafts(month)
    setBuilding(false)
    if (!r.ok) return showToast(r.message, 'error')
    const n = r.data.drafted.length
    showToast(n ? `${n} new ${n === 1 ? 'draft' : 'drafts'} to check` : 'Every client already has a draft for this month', 'success')
    if (r.data.problems.length) showToast(`Not drafted: ${r.data.problems.join('; ')}`, 'error')
    await load()
  }

  function normalizeReportMonth(raw: string): string {
    const value = raw.trim()
    if (!value) return ''
    if (/^\d{4}-\d{2}$/.test(value)) return `${value}-01`
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
    return value
  }

  function parseReportStatus(raw: string): 'draft' | 'skipped' | null {
    const token = raw.trim().toLowerCase()
    if (!token) return null
    if (token === 'skipped' || token === 'skip') return 'skipped'
    if (token === 'draft' || token === 'waiting for approval' || token === 'waiting') return 'draft'
    const byLabel = CLIENT_REPORT_STATUSES.find((s) => s.label.toLowerCase() === token)
    if (byLabel?.value === 'skipped' || byLabel?.value === 'draft') return byLabel.value
    return null
  }

  async function importReportsCsv(file: File) {
    if (!canImport) return
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const drafts = queue?.drafts || []
      const byAccount = new Map(drafts.map((d) => [d.accountName.trim().toLowerCase(), d] as const))
      let applied = 0
      let skipped = 0
      for (const row of objects) {
        const account = String(row.account || '').trim()
        if (!account) {
          skipped += 1
          continue
        }
        const draft = byAccount.get(account.toLowerCase())
        if (!draft || draft.status === 'sent') {
          skipped += 1
          continue
        }
        const monthRaw = normalizeReportMonth(String(row.month || ''))
        if (monthRaw && monthRaw !== draft.month && monthRaw !== month) {
          skipped += 1
          continue
        }

        let changed = false
        const summary = String(row.summary ?? '')
        if (Object.prototype.hasOwnProperty.call(row, 'summary') && summary.trim() !== draft.summary.trim()) {
          if (summary.trim().length > CLIENT_REPORT_SUMMARY_MAX) {
            skipped += 1
            continue
          }
          await saveReportSummary(draft.id, summary)
          changed = true
        }

        const nextStatus = parseReportStatus(String(row.status || ''))
        if (nextStatus === 'skipped' && draft.status !== 'skipped') {
          await setReportSkipped(draft.id, true)
          changed = true
        } else if (nextStatus === 'draft' && draft.status === 'skipped') {
          await setReportSkipped(draft.id, false)
          changed = true
        }

        if (changed) applied += 1
        else skipped += 1
      }

      if (!applied) {
        showToast(skipped ? 'No matching client report rows to import' : 'CSV has no data rows', 'error')
        return
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Updated ${applied} client report(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Client reports CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const waiting = queue?.drafts.filter((d) => d.status === 'draft').length ?? 0
  const sent = queue?.drafts.filter((d) => d.status === 'sent').length ?? 0
  const visibleDrafts = useMemo(() => {
    const rows = queue?.drafts || []
    if (statusFilter === 'all') return rows
    return rows.filter((d) => d.status === statusFilter)
  }, [queue, statusFilter])

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.clients.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.clientReports.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.clientReports.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importReportsCsv(file)
            }}
          />
          {canImport ? (
            <button
              type="button"
              className={docsStyles.newBtn}
              style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
              disabled={importing || !queue?.drafts.length}
              onClick={() => importInputRef.current?.click()}
            >
              {importing ? 'Importing…' : 'Import CSV'}
            </button>
          ) : null}
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!queue?.drafts.length}
            onClick={() => {
              if (!queue?.drafts.length) return
              exportListCsv(
                `client-reports-${month.slice(0, 7)}.csv`,
                ['account', 'status', 'month', 'summary', 'sent_email_to', 'sent_whatsapp_to', 'sent_at', 'sent_by'],
                queue.drafts.map((d) => ({
                  account: d.accountName,
                  status: d.status,
                  month: d.month || month,
                  summary: d.summary || '',
                  sent_email_to: d.sent_email_to || '',
                  sent_whatsapp_to: d.sent_whatsapp_to || '',
                  sent_at: d.sent_at || '',
                  sent_by: d.sent_by || '',
                })),
              )
              showToast('Client reports CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        </div>
      </header>

      <SavedViewsBar
        moduleId="client_reports"
        filters={reportsViewFilters}
        ownerUserId={appUserId}
        canWrite={userRole !== 'viewer'}
        applyDefaultOnLoad={false}
        onApply={(f) => {
          const nextMonth = String(f.month || '')
          if (nextMonth && months.includes(nextMonth)) setMonth(nextMonth)
          setStatusFilter(String(f.status || 'all'))
        }}
        onToast={showToast}
        filtersEqual={(a, b) =>
          String(a.status || 'all') === String(b.status || 'all') &&
          String(a.month || '') === String(b.month || '')
        }
      />

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '12px 0 16px' }}>
        <select aria-label="Report month" style={{ ...selectStyle, width: 'auto' }} value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabelOf(m)}
            </option>
          ))}
        </select>
        <select
          aria-label="Status filter"
          style={{ ...selectStyle, width: 'auto' }}
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All statuses</option>
          {CLIENT_REPORT_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <span style={muted}>
          {queue
            ? t('page.clientReports.queueStatus')
                .replace('{waiting}', String(waiting))
                .replace('{sent}', String(sent))
            : t('page.clientReports.loading')}
        </span>
        {roleAtLeast(userRole, 'manager') && !queue?.missingTable ? (
          <button type="button" style={smallBtn} disabled={building} onClick={() => void build()}>
            {building ? t('page.clientReports.building') : t('page.clientReports.buildDrafts')}
          </button>
        ) : null}
      </div>

      {queue?.missingTable ? (
        <p style={{ color: colors.warn }}>{t('page.clientReports.missingTable')}</p>
      ) : queue && queue.drafts.length === 0 ? (
        <section style={cardStyle}>
          <p style={{ ...muted, margin: 0 }}>
            {t('page.clientReports.empty').replace('{month}', monthLabelOf(month))}
          </p>
        </section>
      ) : visibleDrafts.length === 0 ? (
        <section style={cardStyle}>
          <p style={{ ...muted, margin: 0 }}>No reports match this status filter.</p>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {visibleDrafts.map((d) => (
            <DraftCard
              key={d.id}
              draft={d}
              contacts={queue!.contacts.filter((c) => c.account_id === d.account_id)}
              canSend={roleAtLeast(userRole, 'sales')}
              canEdit={userRole !== 'viewer'}
              onChanged={load}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function DraftCard({
  draft,
  contacts,
  canSend,
  canEdit,
  onChanged,
}: {
  draft: ClientReportDraft & { accountName: string }
  contacts: ReportContact[]
  canSend: boolean
  canEdit: boolean
  onChanged: () => Promise<void>
}) {
  const { t } = useI18n()
  const { showToast } = useToast()
  const [summary, setSummary] = useState(draft.summary)
  const [busy, setBusy] = useState('')
  const [showFacts, setShowFacts] = useState(false)
  const to = reportRecipients(contacts)
  const status = CLIENT_REPORT_STATUSES.find((s) => s.value === draft.status)?.label ?? draft.status
  const open = draft.status === 'draft'
  const changed = summary.trim() !== draft.summary.trim()

  async function save() {
    setBusy('save')
    try {
      await saveReportSummary(draft.id, summary)
      showToast('Summary saved', 'success')
      await onChanged()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save the summary'), 'error')
    } finally {
      setBusy('')
    }
  }

  async function send(channels: ('email' | 'whatsapp')[]) {
    const where = channels.map((c) => (c === 'email' ? `email to ${to.email?.to}` : `WhatsApp to ${to.whatsapp?.to}`)).join(' and ')
    if (!window.confirm(`Send the ${monthLabelOf(draft.month)} report to ${draft.accountName} by ${where}?`)) return
    setBusy('send')
    const r = await sendReport(draft.id, channels, summary)
    setBusy('')
    if (!r.ok) {
      showToast(r.message, 'error')
    } else {
      showToast(`Sent by ${r.data.sent.map((s) => (s.channel === 'email' ? 'email' : 'WhatsApp')).join(' and ')}`, 'success')
      if (r.data.failed.length) showToast(`Not sent: ${r.data.failed.join('; ')}`, 'error')
    }
    await onChanged()
  }

  async function skip(skipped: boolean) {
    setBusy('skip')
    try {
      await setReportSkipped(draft.id, skipped)
      await onChanged()
    } catch (e) {
      showToast(errorMessage(e, 'Could not change the report'), 'error')
    } finally {
      setBusy('')
    }
  }

  const both: ('email' | 'whatsapp')[] = [...(to.email ? ['email' as const] : []), ...(to.whatsapp ? ['whatsapp' as const] : [])]

  return (
    <section style={cardStyle} aria-label={`${draft.accountName} report`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <h2 style={{ fontSize: 16, margin: 0 }}>
          <Link to={`/accounts/${draft.account_id}`} style={{ color: colors.text }}>
            {draft.accountName}
          </Link>
        </h2>
        <span style={{ fontSize: 13, color: draft.status === 'sent' ? colors.success : draft.status === 'skipped' ? colors.muted : colors.warn }}>
          {status}
          {draft.status === 'sent' && draft.sent_at ? `, ${format(new Date(draft.sent_at), 'd MMM HH:mm')} by ${draft.sent_by}` : ''}
        </span>
      </div>
      <p style={{ ...muted, margin: '4px 0 10px' }}>
        {draft.status === 'sent'
          ? [draft.sent_email_to && `Email: ${draft.sent_email_to}`, draft.sent_whatsapp_to && `WhatsApp: ${draft.sent_whatsapp_to}`].filter(Boolean).join(', ')
          : `To ${to.email ? to.email.contact.name || to.email.to : 'nobody by email'}${to.whatsapp ? `, WhatsApp ${to.whatsapp.to}` : ', no WhatsApp number'}`}
        {' · '}
        <Link to={`/accounts/${draft.account_id}/report?month=${draft.month.slice(0, 7)}`} style={{ color: colors.accentText }}>
          {t('page.clientReports.fullReport')}
        </Link>
        {draft.ai_cost_usd ? ` · AI draft $${decimalText(draft.ai_cost_usd, 4)}` : ''}
      </p>

      {draft.error ? <p style={{ color: colors.warn, fontSize: 13, margin: '0 0 8px' }}>{draft.error}</p> : null}

      {open && canEdit ? (
        <textarea
          aria-label={t('page.clientReports.summary')}
          style={{ ...inputStyle, minHeight: 130, resize: 'vertical', lineHeight: 1.5 }}
          maxLength={CLIENT_REPORT_SUMMARY_MAX}
          value={summary}
          placeholder={t('page.clientReports.summaryPlaceholder')}
          onChange={(e) => setSummary(e.target.value)}
        />
      ) : (
        <p style={{ fontSize: 14, whiteSpace: 'pre-wrap', margin: 0 }}>
          {draft.summary || t('page.clientReports.noSummary')}
        </p>
      )}

      <button type="button" onClick={() => setShowFacts((v) => !v)} style={{ ...smallBtn, marginTop: 8, border: 'none', paddingLeft: 0 }}>
        {showFacts ? t('page.clientReports.hideFacts') : t('page.clientReports.showFacts')}
      </button>
      {showFacts ? (
        <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
          {(draft.facts || []).map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : null}

      {open && canEdit ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {canSend ? (
            <>
              <button
                type="button"
                style={buttonPrimaryStyle}
                disabled={!!busy || !both.length || !summary.trim()}
                onClick={() => void send(both)}
              >
                {busy === 'send'
                  ? t('page.clientReports.sending')
                  : both.length === 2
                    ? t('page.clientReports.approveBoth')
                    : both[0] === 'whatsapp'
                      ? t('page.clientReports.approveWhatsApp')
                      : t('page.clientReports.approveEmail')}
              </button>
              {both.length === 2 ? (
                <>
                  <button type="button" style={smallBtn} disabled={!!busy} onClick={() => void send(['email'])}>
                    {t('page.clientReports.emailOnly')}
                  </button>
                  <button type="button" style={smallBtn} disabled={!!busy} onClick={() => void send(['whatsapp'])}>
                    {t('page.clientReports.whatsappOnly')}
                  </button>
                </>
              ) : null}
            </>
          ) : (
            <span style={muted}>{t('page.clientReports.sendRestricted')}</span>
          )}
          {changed ? (
            <button type="button" style={smallBtn} disabled={!!busy} onClick={() => void save()}>
              {t('page.clientReports.saveSummary')}
            </button>
          ) : null}
          <button type="button" style={smallBtn} disabled={!!busy} onClick={() => void skip(true)}>
            {t('page.clientReports.skipMonth')}
          </button>
        </div>
      ) : null}
      {draft.status === 'skipped' && canEdit ? (
        <button type="button" style={{ ...smallBtn, marginTop: 10 }} disabled={!!busy} onClick={() => void skip(false)}>
          {t('page.clientReports.putBack')}
        </button>
      ) : null}
    </section>
  )
}
