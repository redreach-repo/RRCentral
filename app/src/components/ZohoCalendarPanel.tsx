import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { addDays, format, parseISO, startOfDay } from 'date-fns'
import { CalendarClock, ExternalLink, Loader2, Plus, RefreshCw, Settings } from 'lucide-react'
import type { AppUser, CrmEntry } from '../lib/types'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { db } from '../lib/db'
import { csvRowsToObjects, exportListCsv, parseCsv } from '../lib/listIo'
import { hydrateContacts, primaryContact } from '../lib/contacts'
import { getCalendarProvider } from '../lib/mailCalendar'
import { enrichCalendarEvents, type CalendarEventRow } from '../lib/zohoCalendarMatch'
import { buildScheduleRows, type ScheduleKind, type ScheduleRow } from '../lib/scheduleBoard'
import { useCompactCrm } from '../hooks/useMediaQuery'
import ScheduleMeetingModal from './ScheduleMeetingModal'
import CalendarSettingsModal from './CalendarSettingsModal'
import EmptyState from './EmptyState'
import resp from '../styles/crmResponsive.module.css'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  sectionTitleStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../lib/uiStyles'
import { errorMessage } from '../lib/errors'

type Props = {
  crmEntries: CrmEntry[]
}

type Filter = 'all' | 'follow_up' | 'meeting'

const SCHEDULE_CSV_COLUMNS = [
  'when',
  'kind',
  'title',
  'detail',
  'owner',
  'crm',
  'quote_ref',
  'attendees',
  'overdue',
] as const

function formatWhen(row: ScheduleRow): string {
  try {
    if (row.kind === 'follow_up') {
      const d = parseISO(row.whenLabel.slice(0, 10))
      return format(d, 'EEE d MMM')
    }
    const start = parseISO(row.whenLabel.slice(0, 19))
    return `${format(start, 'EEE d MMM')} · ${format(start, 'HH:mm')}`
  } catch {
    return row.whenLabel || '-'
  }
}

function kindBadge(kind: ScheduleKind): { label: string; color: string } {
  if (kind === 'follow_up') return { label: 'Follow-up', color: '#fb923c' }
  if (kind === 'meeting') return { label: 'Meeting', color: '#60a5fa' }
  return { label: 'Calendar', color: '#a78bfa' }
}

function parseScheduleKind(raw: string): ScheduleKind {
  const k = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_')
  if (k === 'follow_up' || k === 'followup') return 'follow_up'
  if (k === 'meeting') return 'meeting'
  return 'calendar'
}

function scheduleMatchKey(when: string, kind: string, title: string, crm: string): string {
  return `${when.trim()}|${kind.trim().toLowerCase()}|${title.trim().toLowerCase()}|${crm.trim().toLowerCase()}`
}

export default function ZohoCalendarPanel({ crmEntries }: Props) {
  const navigate = useNavigate()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const compact = useCompactCrm()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventRow[]>([])
  const [team, setTeam] = useState<AppUser[]>([])
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [daysAhead, setDaysAhead] = useState(14)
  const [filter, setFilter] = useState<Filter>('all')
  const [importing, setImporting] = useState(false)
  const [csvFiltered, setCsvFiltered] = useState(false)
  const [importedRows, setImportedRows] = useState<ScheduleRow[] | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  const calendar = getCalendarProvider(settings)
  const enabled = calendar.isEnabled(settings)
  const configured = calendar.isConfigured(settings)

  const loadTeam = useCallback(async () => {
    const { data, error: teamErr } = await db
      .from('app_users')
      .select('*')
      .eq('active', true)
      .order('name')
    if (!teamErr && data) setTeam(data as AppUser[])
  }, [])

  const load = useCallback(async () => {
    setCsvFiltered(false)
    setImportedRows(null)
    if (!enabled) {
      setCalendarEvents([])
      setError('')
      return
    }
    setLoading(true)
    setError('')
    try {
      const start = startOfDay(new Date())
      const end = addDays(start, daysAhead)
      const events = await calendar.listEvents(settings, { start, end })
      setCalendarEvents(enrichCalendarEvents(events, crmEntries))
    } catch (e) {
      setCalendarEvents([])
      setError(errorMessage(e, 'Could not load Zoho Calendar'))
    } finally {
      setLoading(false)
    }
  }, [enabled, settings, crmEntries, daysAhead, calendar])

  useEffect(() => {
    void loadTeam()
  }, [loadTeam])

  useEffect(() => {
    void load()
  }, [load])

  const scheduleRows = useMemo(
    () =>
      buildScheduleRows({
        crmEntries,
        calendarEvents,
        daysAhead,
      }),
    [crmEntries, calendarEvents, daysAhead],
  )

  const boardRows = csvFiltered && importedRows ? importedRows : scheduleRows

  const visible = useMemo(() => {
    if (filter === 'all') return boardRows
    if (filter === 'follow_up') return boardRows.filter((r) => r.kind === 'follow_up')
    return boardRows.filter((r) => r.kind === 'meeting' || r.kind === 'calendar')
  }, [boardRows, filter])

  const counts = useMemo(() => {
    const followUps = boardRows.filter((r) => r.kind === 'follow_up').length
    const meetings = boardRows.filter((r) => r.kind !== 'follow_up').length
    return { all: boardRows.length, followUps, meetings }
  }, [boardRows])

  async function importScheduleCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows: csvRows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, csvRows)
      const byKey = new Map(
        scheduleRows.map(
          (r) => [scheduleMatchKey(formatWhen(r), r.kind, r.title, r.crmName), r] as const,
        ),
      )
      const next: ScheduleRow[] = []
      const seen = new Set<string>()
      let matched = 0
      let softLoaded = 0
      let skipped = 0

      objects.forEach((row, idx) => {
        const when = String(row.when || '').trim()
        const title = String(row.title || '').trim()
        if (!when && !title) {
          skipped += 1
          return
        }
        const kind = parseScheduleKind(String(row.kind || ''))
        const crm = String(row.crm || '').trim()
        const matchKey = scheduleMatchKey(when, kind, title, crm)
        if (seen.has(matchKey)) {
          skipped += 1
          return
        }
        seen.add(matchKey)
        const existing = byKey.get(matchKey)
        if (existing) {
          next.push(existing)
          matched += 1
          return
        }
        next.push({
          id: `import-${idx}`,
          kind,
          sortKey: when || `import-${idx}`,
          whenLabel: when || '-',
          title: title || '-',
          detail: String(row.detail || '').trim(),
          owner: String(row.owner || '').trim() || '-',
          crmId: '',
          crmName: crm,
          quoteRef: String(row.quote_ref || '').trim(),
          attendees: String(row.attendees || '').trim(),
          overdue:
            String(row.overdue || '')
              .trim()
              .toLowerCase() === 'yes',
        })
        softLoaded += 1
      })

      if (!next.length) {
        showToast('No matching schedule rows in CSV', 'error')
        return
      }
      setImportedRows(next)
      setCsvFiltered(true)
      const parts = [matched ? `${matched} matched` : '', softLoaded ? `${softLoaded} soft-loaded` : '']
        .filter(Boolean)
        .join(', ')
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${next.length} schedule row(s) (${parts})${skipNote}`, 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Schedule CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const filterBtn = (key: Filter, label: string) => {
    const active = filter === key
    return (
      <button
        type="button"
        key={key}
        onClick={() => setFilter(key)}
        style={{
          ...buttonSecondaryStyle,
          padding: compact ? '8px 12px' : '5px 10px',
          fontSize: 12,
          minHeight: compact ? 40 : undefined,
          background: active ? 'var(--surface-overlay, var(--card))' : buttonSecondaryStyle.background,
          borderColor: 'transparent',
          boxShadow: active ? 'var(--elevation-low)' : 'none',
          color: colors.text,
        }}
      >
        {label}
      </button>
    )
  }

  const rowCrmBits = (row: ScheduleRow) => {
    const crmEntry = row.crmId ? crmEntries.find((c) => c.id === row.crmId) : null
    const contact = crmEntry
      ? primaryContact(hydrateContacts(crmEntry))?.name || crmEntry.primary_contact
      : ''
    return { crmEntry, contact }
  }

  return (
    <div style={{ ...cardStyle, marginBottom: 16, padding: compact ? 14 : cardStyle.padding }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 10,
        }}
      >
        <h2 style={{ ...sectionTitleStyle, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <CalendarClock size={18} /> Schedule
        </h2>
        <div
          className={compact ? resp.toolbar : undefined}
          style={
            compact
              ? { marginBottom: 0, width: '100%' }
              : { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }
          }
        >
          <select
            style={{
              ...buttonSecondaryStyle,
              padding: compact ? '8px 12px' : '6px 10px',
              minHeight: compact ? 40 : undefined,
              flex: compact ? '1 1 140px' : undefined,
            }}
            value={daysAhead}
            onChange={(e) => setDaysAhead(Number(e.target.value))}
            aria-label="Schedule range"
          >
            <option value={7}>Next 7 days</option>
            <option value={14}>Next 14 days</option>
            <option value={30}>Next 30 days</option>
          </select>
          {configured && enabled ? (
            <a
              href={calendar.webUrl(settings)}
              target="_blank"
              rel="noreferrer"
              style={{
                ...buttonSecondaryStyle,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                minHeight: compact ? 40 : undefined,
                padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
              }}
            >
              <ExternalLink size={14} /> {compact ? 'Zoho' : 'Zoho Calendar'}
            </a>
          ) : null}
          {enabled ? (
            <button
              type="button"
              style={{
                ...buttonSecondaryStyle,
                minHeight: compact ? 40 : undefined,
                padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
              }}
              disabled={loading}
              onClick={() => void load()}
            >
              {loading ? <Loader2 size={14} /> : <RefreshCw size={14} />}
              Refresh
            </button>
          ) : null}
          {enabled ? (
            <button
              type="button"
              style={{
                ...buttonPrimaryStyle,
                minHeight: compact ? 42 : undefined,
                flex: compact ? '1 1 160px' : undefined,
              }}
              onClick={() => setScheduleOpen(true)}
            >
              <Plus size={14} /> {compact ? 'Meeting' : 'Schedule meeting'}
            </button>
          ) : null}
          <button
            type="button"
            style={{
              ...buttonSecondaryStyle,
              minHeight: compact ? 40 : undefined,
              padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
            }}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={14} /> {compact ? 'Settings' : 'Calendar settings'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void importScheduleCsv(file)
            }}
          />
          <button
            type="button"
            style={{
              ...buttonSecondaryStyle,
              minHeight: compact ? 40 : undefined,
              padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
            }}
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            style={{
              ...buttonSecondaryStyle,
              minHeight: compact ? 40 : undefined,
              padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
            }}
            disabled={visible.length === 0}
            onClick={() => {
              exportListCsv(
                'schedule.csv',
                [...SCHEDULE_CSV_COLUMNS],
                visible.map((r) => ({
                  when: formatWhen(r),
                  kind: r.kind,
                  title: r.title,
                  detail: r.detail,
                  owner: r.owner,
                  crm: r.crmName,
                  quote_ref: r.quoteRef,
                  attendees: r.attendees,
                  overdue: r.overdue ? 'yes' : 'no',
                })),
              )
              showToast('Schedule CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
          <Link
            to="/follow-ups"
            style={{
              ...buttonSecondaryStyle,
              textDecoration: 'none',
              minHeight: compact ? 40 : undefined,
              padding: compact ? '8px 12px' : buttonSecondaryStyle.padding,
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            {compact ? 'All FUs' : 'All follow-ups'}
          </Link>
        </div>
      </div>

      <p style={{ color: colors.muted, fontSize: 13, marginTop: 0, lineHeight: 1.45 }}>
        CRM follow-ups and Zoho Calendar meetings in one place
        {!enabled
          ? ' - turn on Calendar sync in Settings to pull Zoho meetings and schedule team invites.'
          : '.'}
      </p>

      {csvFiltered ? (
        <p style={{ color: colors.muted, fontSize: 13, margin: '0 0 12px', lineHeight: 1.45 }}>
          Showing {boardRows.length} schedule row{boardRows.length === 1 ? '' : 's'} from CSV (session only -
          Refresh clears).
        </p>
      ) : null}

      <div className={resp.chipRow} style={{ marginBottom: 12 }}>
        {filterBtn('all', compact ? `All · ${counts.all}` : `All (${counts.all})`)}
        {filterBtn(
          'follow_up',
          compact ? `Follow-ups · ${counts.followUps}` : `Follow-ups (${counts.followUps})`,
        )}
        {filterBtn(
          'meeting',
          compact ? `Meetings · ${counts.meetings}` : `Meetings (${counts.meetings})`,
        )}
      </div>

      {error ? (
        <div style={{ marginBottom: 12 }}>
          <p style={{ color: colors.danger, fontSize: 13, margin: '0 0 4px' }}>{error}</p>
          <p style={{ color: colors.muted, fontSize: 12, margin: 0 }}>
            Follow-ups from CRM still show below. Scheduling may still work.
          </p>
        </div>
      ) : null}

      {loading && enabled && calendarEvents.length === 0 && !error ? (
        <p style={{ color: colors.muted, fontSize: 13 }}>Loading calendar…</p>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<CalendarClock size={22} />}
          title="Nothing scheduled"
          subtitle="Set a follow-up date on a CRM company, or schedule a team meeting."
          actionLabel={enabled ? 'Schedule meeting' : 'Open CRM'}
          onAction={enabled ? () => setScheduleOpen(true) : () => navigate('/crm')}
        />
      ) : compact ? (
        <div className={resp.listStack}>
          {visible.map((row) => {
            const badge = kindBadge(row.kind)
            const { contact } = rowCrmBits(row)
            return (
              <article key={row.id} className={resp.card}>
                <div className={resp.cardTop}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: row.overdue ? colors.danger : colors.muted,
                        marginBottom: 4,
                      }}
                    >
                      {formatWhen(row)}
                      {row.overdue ? ' · Overdue' : ''}
                    </div>
                    <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3 }}>{row.title}</div>
                  </div>
                  <span
                    style={{
                      flexShrink: 0,
                      fontSize: 11,
                      fontWeight: 600,
                      color: badge.color,
                      background: `${badge.color}22`,
                      padding: '4px 8px',
                      borderRadius: 999,
                      alignSelf: 'flex-start',
                    }}
                  >
                    {badge.label}
                  </span>
                </div>
                {row.detail ? <div className={resp.cardMeta}>{row.detail}</div> : null}
                {row.attendees ? <div className={resp.cardMeta}>With {row.attendees}</div> : null}
                <div className={resp.cardGrid}>
                  <div className={resp.cardField}>
                    <label>CRM</label>
                    {row.crmId ? (
                      <Link
                        to={`/crm?edit=${row.crmId}`}
                        style={{ color: colors.accentText, textDecoration: 'none', fontWeight: 600 }}
                      >
                        {row.crmName}
                      </Link>
                    ) : (
                      <span style={{ color: colors.muted2 }}>-</span>
                    )}
                    {contact ? <div className={resp.cardMeta}>{contact}</div> : null}
                  </div>
                  <div className={resp.cardField}>
                    <label>Owner</label>
                    <div style={{ fontSize: 13 }}>{row.owner || '-'}</div>
                  </div>
                  {row.quoteRef ? (
                    <div className={resp.cardField}>
                      <label>Quote</label>
                      <Link
                        to={`/quotations?ref=${encodeURIComponent(row.quoteRef)}`}
                        style={{ color: colors.accentText, textDecoration: 'none' }}
                      >
                        {row.quoteRef}
                      </Link>
                    </div>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <div style={{ ...tableWrapStyle, maxHeight: 420, overflow: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>When</th>
                <th style={thStyle}>Type</th>
                <th style={thStyle}>Item</th>
                <th style={thStyle}>CRM / detail</th>
                <th style={thStyle}>Owner</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const badge = kindBadge(row.kind)
                const { contact } = rowCrmBits(row)
                return (
                  <tr key={row.id}>
                    <td style={tdStyle}>
                      <span style={{ color: row.overdue ? colors.danger : colors.text }}>
                        {formatWhen(row)}
                      </span>
                      {row.overdue ? (
                        <div style={{ fontSize: 11, color: colors.danger }}>Overdue</div>
                      ) : null}
                    </td>
                    <td style={tdStyle}>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: badge.color,
                          background: `${badge.color}22`,
                          padding: '2px 8px',
                          borderRadius: 999,
                        }}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 600 }}>{row.title}</div>
                      {row.detail ? (
                        <div style={{ fontSize: 11, color: colors.muted2 }}>{row.detail}</div>
                      ) : null}
                      {row.attendees ? (
                        <div style={{ fontSize: 11, color: colors.muted2 }}>With {row.attendees}</div>
                      ) : null}
                    </td>
                    <td style={tdStyle}>
                      {row.crmId ? (
                        <>
                          <Link
                            to={`/crm?edit=${row.crmId}`}
                            style={{ color: colors.accentText, textDecoration: 'none' }}
                          >
                            {row.crmName}
                          </Link>
                          {contact ? (
                            <div style={{ fontSize: 11, color: colors.muted2 }}>{contact}</div>
                          ) : null}
                          {row.quoteRef ? (
                            <div style={{ fontSize: 11 }}>
                              <Link
                                to={`/quotations?ref=${encodeURIComponent(row.quoteRef)}`}
                                style={{ color: colors.accentText, textDecoration: 'none' }}
                              >
                                {row.quoteRef}
                              </Link>
                            </div>
                          ) : null}
                        </>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td style={tdStyle}>{row.owner}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {enabled ? (
        <ScheduleMeetingModal
          open={scheduleOpen}
          onClose={() => setScheduleOpen(false)}
          settings={settings}
          team={team}
          crmEntries={crmEntries}
          onCreated={() => void load()}
        />
      ) : null}

      <CalendarSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  )
}
