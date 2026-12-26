import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { ArrowRight, Briefcase, Columns3, List } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import { useCompactCrm } from '../hooks/useMediaQuery'
import Modal from '../components/Modal'
import { DIVISIONS } from '../lib/config'
import {
  applyUniqueCrmAccountLinks,
  type CrmLinkPlan,
} from '../lib/crmAccountLink'
import { LOST_REASONS } from '../lib/dealRules'
import { errorMessage } from '../lib/errors'
import { formatAED } from '../lib/money'
import {
  BOARD_COLUMNS,
  PIPELINE_LABELS,
  columnCounts,
  dealAccess,
  dealSources,
  dealTotals,
  dealTotalsLine,
  filterDeals,
  nextOpenStage,
  sortDeals,
  stageOptionsForDeal,
  targetStageForColumn,
  type BoardColumn,
  type DealFilters,
  type DealPipeline,
  type DealRow,
} from '../lib/myDeals'
import {
  MY_DEALS_CSV_COLUMNS,
  MY_DEALS_CSV_HEADERS,
  buildMyDealCsvPatch,
  isTerminalDealStage,
  resolveDealStage,
  resolvePipeline,
  takeMatchingDeal,
} from '../lib/myDealsCsv'
import { loadMyDeals, moveMyDeal, patchMyDeal } from '../lib/myDealsStore'
import { stageWorkflowNote } from '../lib/workflowRunner'
import {
  crmAccountCoverage,
  formatInventoryDigest,
  openDealInvariantSummary,
} from '../lib/pipelineInventory'
import { recordVisible } from '../lib/recordRules'
import { listRecordRules } from '../lib/recordRulesStore'
import { parseMyDealPatchForm } from '../lib/schemas/myDealPatch'
import { can } from '../lib/permissions'
import type { AppUser } from '../lib/types'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  inputStyle,
  labelStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'

const VIEW_KEY = 'rr.myDeals.view'

const chip = (bg: string, color: string): CSSProperties => ({
  display: 'inline-flex',
  padding: '2px 8px',
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 600,
  background: bg,
  color,
  whiteSpace: 'nowrap',
})

const PIPELINE_CHIPS: Record<DealPipeline, CSSProperties> = {
  crm: chip('var(--status-info-bg)', 'var(--status-info-fg)'),
  sales: chip('var(--status-success-bg)', 'var(--status-success-fg)'),
  ctrm: chip('var(--status-neutral-bg)', 'var(--status-neutral-fg)'),
}

const filterSelectStyle: CSSProperties = { ...selectStyle, width: 'auto', minWidth: 150, flex: '0 1 auto', borderRadius: 999 }

const money = (n: number | null) => (n === null ? '-' : formatAED(n))
const nice = (iso: string | null) => (iso ? format(parseISO(iso), 'd MMM') : '-')

/** At least 44px tall on touch screens (Apple's minimum tap size). */
const TOUCH_MIN = 44

function readView(): 'table' | 'board' {
  try {
    const stored = localStorage.getItem(VIEW_KEY)
    if (stored === 'table' || stored === 'board') return stored
  } catch {
    // ignore
  }
  return 'board'
}

/** Unticking "Won and lost too" while the stage filter is Won or Lost would show nothing. */
function closedColumnReset(f: DealFilters): Partial<DealFilters> | null {
  return f.column === 'won' || f.column === 'lost' ? { column: 'all' } : null
}

function pipelineFromQuery(raw: string | null, allowed: DealPipeline[]): DealFilters['pipeline'] {
  if (raw === 'crm' || raw === 'sales' || raw === 'ctrm') {
    return allowed.includes(raw) ? raw : 'all'
  }
  return 'all'
}

type PendingMove = {
  deal: DealRow
  stage: string
  kind: 'won' | 'lost'
}

type PendingPatch = {
  deal: DealRow
  next_action: string
  next_action_date: string
  owner_user_id: string
  notes: string
  quote_ref: string
  source: string
}

/**
 * One pipeline board for CRM, AI CRM sales, and CTRM Next.
 * Drag a card (or pick a stage) to move it; Won/Lost asks for a reason.
 */
export default function MyDealsPage() {
  const { t } = useI18n()
  const { user, userRole, appUserId } = useAuth()
  const { settings } = useSettings()
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const access = dealAccess(userRole)
  const compact = useCompactCrm()
  const canLinkAccounts = can(userRole, 'accounts.write')
  const emptyLinkPlan: CrmLinkPlan = { unique: [], ambiguous: [], none: [] }
  const [deals, setDeals] = useState<DealRow[]>([])
  const [team, setTeam] = useState<AppUser[]>([])
  const [linkPlan, setLinkPlan] = useState<CrmLinkPlan>(emptyLinkPlan)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [dropColumn, setDropColumn] = useState<BoardColumn | null>(null)
  const [focusColumn, setFocusColumn] = useState<BoardColumn | null>(null)
  const [crmStages, setCrmStages] = useState<string[]>([])
  const [pending, setPending] = useState<PendingMove | null>(null)
  const [pendingPatch, setPendingPatch] = useState<PendingPatch | null>(null)
  const [outcomeReason, setOutcomeReason] = useState('')
  const [lostNote, setLostNote] = useState('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [view, setView] = useState<'table' | 'board'>(() => {
    const q = searchParams.get('view')
    if (q === 'board' || q === 'table') return q
    return readView()
  })
  const [filters, setFilters] = useState<DealFilters>(() => ({
    owner: appUserId || 'all',
    pipeline: pipelineFromQuery(searchParams.get('pipeline'), access.pipelines),
    source: 'all',
    division: 'all',
    showClosed: false,
    column: 'all',
  }))

  const author = useMemo(
    () => ({ appUserId: appUserId || null, email: user?.email || '' }),
    [appUserId, user?.email],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [result, rules] = await Promise.all([
        loadMyDeals(userRole, settings),
        listRecordRules('deal').catch(() => []),
      ])
      const viewer = {
        userId: appUserId || null,
        email: user?.email || null,
        role: userRole,
      }
      const visible = result.deals.filter((d) =>
        recordVisible(rules, 'deal', { owner_user_id: d.owner_user_id }, viewer),
      )
      setDeals(visible)
      setTeam(result.team)
      setLinkPlan(result.linkPlan)
      setCrmStages(result.crmStages)
      setError('')
    } catch (e) {
      setError(errorMessage(e, 'Could not load the deals'))
    } finally {
      setLoading(false)
    }
  }, [userRole, settings, appUserId, user?.email])

  async function linkUniqueMatches() {
    if (!linkPlan.unique.length || linkBusy) return
    setLinkBusy(true)
    try {
      const n = await applyUniqueCrmAccountLinks(linkPlan.unique)
      showToast(
        n === 1 ? 'Linked 1 CRM deal to its Account' : `Linked ${n} CRM deals to Accounts`,
        'success',
      )
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not link CRM deals'), 'error')
    } finally {
      setLinkBusy(false)
    }
  }

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (appUserId) setFilters((f) => (f.owner === 'all' ? { ...f, owner: appUserId } : f))
  }, [appUserId])

  useEffect(() => {
    const nextPipeline = pipelineFromQuery(searchParams.get('pipeline'), access.pipelines)
    const nextView = searchParams.get('view')
    setFilters((f) => (f.pipeline === nextPipeline ? f : { ...f, pipeline: nextPipeline }))
    if (nextView === 'board' || nextView === 'table') setView(nextView)
  }, [searchParams, access.pipelines])

  function changeView(nextView: 'table' | 'board') {
    setView(nextView)
    try {
      localStorage.setItem(VIEW_KEY, nextView)
    } catch {
      // Remembering the view is only a convenience.
    }
    const params = new URLSearchParams(searchParams)
    params.set('view', nextView)
    setSearchParams(params, { replace: true })
  }

  const shown = useMemo(() => sortDeals(filterDeals(deals, filters)), [deals, filters])
  const totals = dealTotals(shown)
  const sources = useMemo(() => dealSources(deals), [deals])
  const inventoryDigest = useMemo(() => {
    const crmRows = deals.filter((d) => d.pipeline === 'crm')
    const linkedCount = crmRows.filter((d) => d.account_id).length
    const coverage = crmAccountCoverage(linkedCount, linkPlan)
    const gaps = deals
      .filter((d) => d.open && (!d.next_action.trim() || !d.next_action_date))
      .map((d) => ({ key: d.key }))
    const invariants = openDealInvariantSummary(deals, gaps)
    return formatInventoryDigest(coverage, invariants)
  }, [deals, linkPlan])
  const set = (patch: Partial<DealFilters>) => {
    // Picking Won or Lost as the stage only makes sense with closed deals shown.
    const closing = patch.column === 'won' || patch.column === 'lost'
    setFilters((f) => ({ ...f, ...patch, ...(closing ? { showClosed: true } : null) }))
    if (patch.pipeline !== undefined) {
      const next = new URLSearchParams(searchParams)
      if (patch.pipeline === 'all') next.delete('pipeline')
      else next.set('pipeline', patch.pipeline)
      setSearchParams(next, { replace: true })
    }
  }

  async function applyMove(deal: DealRow, stage: string, opts: { outcomeReason?: string; lostNote?: string } = {}) {
    if (stage === deal.stage) return
    setBusyKey(deal.key)
    try {
      const result = await moveMyDeal(deal, { stage }, author, opts)
      showToast(`${deal.account} moved to ${result.stageLabel}.${stageWorkflowNote(result.workflows)}`, 'success')
      setPending(null)
      setOutcomeReason('')
      setLostNote('')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not move the deal'), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  function requestMove(deal: DealRow, stage: string) {
    if (!stage || stage === deal.stage) return
    const lower = stage.toLowerCase()
    if (lower === 'lost' || stage === 'Lost') {
      setPending({ deal, stage, kind: 'lost' })
      setOutcomeReason('')
      setLostNote('')
      return
    }
    if (stage === 'Won' || (deal.pipeline === 'crm' && lower === 'won')) {
      setPending({ deal, stage: 'Won', kind: 'won' })
      setOutcomeReason('')
      setLostNote('')
      return
    }
    void applyMove(deal, stage)
  }

  function requestColumnMove(deal: DealRow, column: BoardColumn) {
    if (deal.column === column) return
    requestMove(deal, targetStageForColumn(deal.pipeline, column))
  }

  function openPatch(deal: DealRow) {
    setPendingPatch({
      deal,
      next_action: deal.next_action || '',
      next_action_date: deal.next_action_date || '',
      owner_user_id: deal.owner_user_id || '',
      notes: deal.notes || '',
      quote_ref: deal.quote_ref || '',
      source: deal.source || '',
    })
  }

  async function savePatch() {
    if (!pendingPatch) return
    const parsed = parseMyDealPatchForm({
      next_action: pendingPatch.next_action,
      next_action_date: pendingPatch.next_action_date,
      owner_user_id: pendingPatch.owner_user_id,
      notes: pendingPatch.notes,
      quote_ref: pendingPatch.quote_ref,
      source: pendingPatch.source,
      pipeline: pendingPatch.deal.pipeline,
      open: pendingPatch.deal.open,
    })
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusyKey(pendingPatch.deal.key)
    try {
      await patchMyDeal(pendingPatch.deal, parsed.data, author)
      showToast(`Updated ${pendingPatch.deal.account}`, 'success')
      setPendingPatch(null)
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Could not update the deal'), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  async function importMyDealsCsv(file: File) {
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      if (!headers.length) {
        showToast('CSV has no header row', 'error')
        return
      }
      const objects = csvRowsToObjects(headers, rows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of MY_DEALS_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, MY_DEALS_CSV_COLUMNS)
      if (!ok.length && errors.length) {
        showToast(errors[0] || 'No valid deal rows', 'error')
        return
      }
      const remaining = [...deals]
      let saved = 0
      let skipped = errors.length
      for (const row of ok) {
        const pipeline = resolvePipeline(row.pipeline)
        if (!pipeline || !access.pipelines.includes(pipeline)) {
          skipped += 1
          continue
        }
        const deal = takeMatchingDeal(remaining, pipeline, row.account, row.deal || '')
        if (!deal) {
          skipped += 1
          continue
        }
        let changed = false
        const patch = buildMyDealCsvPatch(row, deal, team)
        if (!patch) {
          skipped += 1
          continue
        }
        if (Object.keys(patch).length) {
          try {
            await patchMyDeal(deal, patch, author)
            changed = true
          } catch {
            skipped += 1
            continue
          }
        }
        const nextStage = resolveDealStage(pipeline, row.stage || '', crmStages)
        if (nextStage && nextStage !== deal.stage && !isTerminalDealStage(pipeline, nextStage)) {
          try {
            await moveMyDeal(deal, { stage: nextStage }, author)
            changed = true
          } catch {
            // Keep the patch if the stage move was blocked.
          }
        }
        if (changed) saved += 1
        else skipped += 1
      }
      if (!saved) {
        showToast(skipped ? 'No matching deal rows in CSV' : 'CSV has no data rows', 'error')
        return
      }
      const skipNote = skipped ? ` · ${skipped} row(s) skipped` : ''
      showToast(`Imported ${saved} deal(s)${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Pipeline deals CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const manageStagesHref =
    filters.pipeline === 'sales' ? '/sales' : filters.pipeline === 'ctrm' ? '/ctrm' : null

  const filterBar = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
      <select aria-label="Owner" style={filterSelectStyle} value={filters.owner} onChange={(e) => set({ owner: e.target.value })}>
        {appUserId ? <option value={appUserId}>My deals</option> : null}
        <option value="all">Everyone</option>
        <option value="none">Nobody owns it</option>
        {team
          .filter((u) => u.id !== appUserId)
          .map((u) => (
            <option key={u.id} value={u.id}>
              {u.name || u.email}
            </option>
          ))}
      </select>
      <select
        aria-label="Pipeline"
        style={filterSelectStyle}
        value={filters.pipeline}
        onChange={(e) => set({ pipeline: e.target.value as DealFilters['pipeline'] })}
      >
        <option value="all">All pipelines</option>
        {access.pipelines.map((p) => (
          <option key={p} value={p}>
            {PIPELINE_LABELS[p]}
          </option>
        ))}
      </select>
      <select aria-label="Source" style={filterSelectStyle} value={filters.source} onChange={(e) => set({ source: e.target.value })}>
        <option value="all">Any source</option>
        {sources.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <select aria-label="Division" style={filterSelectStyle} value={filters.division} onChange={(e) => set({ division: e.target.value })}>
        <option value="all">All divisions</option>
        {DIVISIONS.map((d) => (
          <option key={d.code} value={d.code}>
            {d.code} {d.brand}
          </option>
        ))}
        <option value="none">No division</option>
      </select>
      <select
        aria-label="Stage"
        style={filterSelectStyle}
        value={filters.column || 'all'}
        onChange={(e) => set({ column: e.target.value as DealFilters['column'] })}
      >
        <option value="all">Any stage</option>
        {BOARD_COLUMNS.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
      <label
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 13,
          color: colors.muted,
          minHeight: compact ? TOUCH_MIN : undefined,
        }}
      >
        <input
          type="checkbox"
          checked={filters.showClosed}
          onChange={(e) => set({ showClosed: e.target.checked, ...(e.target.checked ? null : closedColumnReset(filters)) })}
          style={compact ? { width: 20, height: 20 } : undefined}
        />
        Won and lost too
      </label>
      <span style={{ flex: 1 }} />
      <div role="group" aria-label="View" style={{ display: 'inline-flex', gap: 4 }}>
        {(['table', 'board'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => changeView(v)}
            style={{
              ...chip(view === v ? 'var(--fill-selected)' : 'transparent', view === v ? colors.text : colors.muted),
              border: `1px solid ${view === v ? colors.text : colors.border}`,
              cursor: 'pointer',
              padding: compact ? '0 14px' : '6px 10px',
              minHeight: compact ? TOUCH_MIN : undefined,
              fontSize: compact ? 13 : 12,
              gap: 4,
              alignItems: 'center',
            }}
          >
            {v === 'table' ? <List size={13} /> : <Columns3 size={13} />} {v === 'table' ? 'Table' : 'Board'}
          </button>
        ))}
      </div>
    </div>
  )

  const nextCell = (d: DealRow) => (
    <button
      type="button"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        openPatch(d)
      }}
      style={{
        display: 'inline',
        padding: 0,
        margin: 0,
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      }}
      title="Edit next step"
    >
      {d.next_action || <span style={{ color: colors.muted2 }}>No next step</span>}
      {d.next_action_date ? (
        <span style={{ color: d.overdue ? colors.danger : colors.muted, marginLeft: 6 }}>{nice(d.next_action_date)}</span>
      ) : null}
    </button>
  )

  const stageSelect = (d: DealRow, style: CSSProperties) => (
    <select
      aria-label={`Stage for ${d.account}`}
      style={style}
      value={d.stage}
      disabled={busyKey === d.key}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => requestMove(d, e.target.value)}
    >
      {stageOptionsForDeal(d, crmStages).map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  )

  /** One deal as a card: the board on every screen, and the list on phones and tablets. */
  const dealCard = (d: DealRow, opts: { draggable: boolean }) => {
    const next = compact ? nextOpenStage(d, crmStages) : null
    const busy = busyKey === d.key
    return (
      <div
        key={d.key}
        data-deal={d.key}
        draggable={opts.draggable && !busy}
        onDragStart={(e: DragEvent) => {
          setDragKey(d.key)
          e.dataTransfer.setData('text/deal-key', d.key)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={() => {
          setDragKey(null)
          setDropColumn(null)
        }}
        style={{
          display: 'grid',
          gap: compact ? 8 : 5,
          padding: compact ? 12 : 9,
          borderRadius: compact ? 12 : 8,
          color: colors.text,
          background: compact ? 'var(--surface)' : 'transparent',
          border: `1px solid ${d.overdue ? 'rgba(240,113,120,0.45)' : colors.border}`,
          borderLeft: `${compact ? 3 : 2}px solid ${d.overdue ? colors.danger : colors.border}`,
          opacity: dragKey === d.key || busy ? 0.55 : 1,
          cursor: opts.draggable ? 'grab' : 'default',
          minWidth: 0,
        }}
      >
        <Link
          to={d.link}
          style={{
            color: colors.text,
            fontWeight: 600,
            fontSize: compact ? 15 : 13,
            textDecoration: 'none',
            letterSpacing: '-0.01em',
            overflowWrap: 'anywhere',
            ...(compact ? { minHeight: 28, display: 'inline-flex', alignItems: 'center' } : null),
          }}
        >
          {d.account}
        </Link>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          <span style={PIPELINE_CHIPS[d.pipeline]}>{PIPELINE_LABELS[d.pipeline]}</span>
          {d.pipeline === 'crm' ? (
            <span style={{ ...PIPELINE_CHIPS.crm, opacity: 0.85 }}>{d.account_id ? 'Linked' : 'Unlinked'}</span>
          ) : null}
          {d.overdue ? <span style={chip('var(--status-danger-bg)', 'var(--status-danger-fg)')}>Overdue</span> : null}
        </span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'stretch', minWidth: 0 }}>
          {stageSelect(d, {
            ...selectStyle,
            width: '100%',
            minWidth: 0,
            flex: 1,
            // 16px keeps iOS Safari from zooming the page when the picker opens.
            fontSize: compact ? 16 : 12,
            minHeight: compact ? TOUCH_MIN : undefined,
          })}
          {next ? (
            <button
              type="button"
              onClick={() => requestMove(d, next.value)}
              disabled={busy}
              aria-label={`Move ${d.account} to ${next.label}`}
              title={`Move to ${next.label}`}
              style={{
                ...buttonSecondaryStyle,
                minHeight: TOUCH_MIN,
                padding: '0 12px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {next.label} <ArrowRight size={14} aria-hidden />
            </button>
          ) : null}
        </div>
        {d.value !== null ? (
          <span style={{ fontSize: 12 }}>
            {formatAED(d.value)} <span style={{ color: colors.muted }}>({money(d.weighted)} weighted)</span>
          </span>
        ) : null}
        <span style={{ fontSize: compact ? 13 : 12, ...(compact ? { minHeight: 32, display: 'flex', alignItems: 'center' } : null) }}>
          {nextCell(d)}
        </span>
        <span style={{ fontSize: 11, color: colors.muted2 }}>
          {d.owner_label || 'Nobody'}, {d.days_in_stage} {d.days_in_stage === 1 ? 'day' : 'days'} in stage
        </span>
      </div>
    )
  }

  const table = (
    <div style={tableWrapStyle}>
      <table style={tableStyle}>
        <thead>
          <tr>
            <th style={thStyle}>Account</th>
            <th style={thStyle}>Deal</th>
            <th style={thStyle}>Stage</th>
            <th style={{ ...thStyle, textAlign: 'right' }}>Value</th>
            <th style={{ ...thStyle, textAlign: 'right' }}>Weighted</th>
            <th style={thStyle}>Next action</th>
            <th style={{ ...thStyle, textAlign: 'right' }}>Days in stage</th>
            <th style={thStyle}>Owner</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.key}>
              <td style={tdStyle}>
                <Link to={d.link} style={{ color: colors.text, fontWeight: 600 }}>
                  {d.account}
                </Link>
                {d.pipeline === 'crm' ? (
                  <div style={{ marginTop: 4, fontSize: 11, color: colors.muted2 }}>
                    {d.account_id ? 'Linked account' : 'CRM only'}
                    {d.account_id ? (
                      <>
                        {' · '}
                        <Link to={`/crm?edit=${d.id}`} style={{ color: colors.accentText }}>
                          Open sheet
                        </Link>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </td>
              <td style={tdStyle}>
                <span style={PIPELINE_CHIPS[d.pipeline]}>{PIPELINE_LABELS[d.pipeline]}</span>{' '}
                <span style={{ color: colors.muted }}>{d.deal}</span>
              </td>
              <td style={tdStyle}>{stageSelect(d, { ...selectStyle, minWidth: 140, maxWidth: 180 })}</td>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{money(d.value)}</td>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{money(d.weighted)}</td>
              <td style={tdStyle}>{nextCell(d)}</td>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{d.days_in_stage}</td>
              <td style={{ ...tdStyle, color: d.owner_label ? colors.text : colors.muted2 }}>{d.owner_label || 'Nobody'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  const columns = BOARD_COLUMNS.filter((c) => filters.showClosed || (c.value !== 'won' && c.value !== 'lost'))
  const counts = columnCounts(shown)

  /*
   * Phones and tablets: drag and drop does not work with a finger, so the
   * board becomes stage chips plus one list. Each card moves with its stage
   * picker or the one tap "Next" button.
   */
  const firstFilled = columns.find((c) => counts[c.value] > 0)?.value ?? columns[0]?.value ?? 'new'
  const activeColumn = focusColumn && columns.some((c) => c.value === focusColumn) ? focusColumn : firstFilled
  const compactBoard = (
    <div>
      <div
        role="tablist"
        aria-label="Stage"
        style={{
          display: 'flex',
          gap: 8,
          overflowX: 'auto',
          padding: '2px 2px 10px',
          margin: '0 -2px 4px',
          scrollbarWidth: 'none',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {columns.map((c) => {
          const on = c.value === activeColumn
          return (
            <button
              key={c.value}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setFocusColumn(c.value)}
              style={{
                flexShrink: 0,
                minHeight: TOUCH_MIN,
                padding: '0 16px',
                borderRadius: 999,
                border: `1px solid ${on ? 'transparent' : colors.border}`,
                background: on ? 'var(--primary)' : 'transparent',
                color: on ? 'var(--on-primary)' : colors.text,
                fontSize: 14,
                fontWeight: on ? 650 : 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {c.label} <span style={{ opacity: 0.75, fontWeight: 400 }}>{counts[c.value]}</span>
            </button>
          )
        })}
      </div>
      {(() => {
        const inColumn = shown.filter((d) => d.column === activeColumn)
        const sum = dealTotals(inColumn)
        const label = BOARD_COLUMNS.find((c) => c.value === activeColumn)?.label || ''
        return (
          <div role="tabpanel" aria-label={label} style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))' }}>
            {sum.weighted ? (
              <div style={{ gridColumn: '1 / -1', fontSize: 12, color: colors.muted }}>{formatAED(sum.weighted)} weighted in {label}</div>
            ) : null}
            {inColumn.length ? (
              inColumn.map((d) => dealCard(d, { draggable: false }))
            ) : (
              <div style={{ gridColumn: '1 / -1', fontSize: 13, color: colors.muted2, padding: '12px 2px' }}>
                No deals in {label}. Move one here with its stage picker.
              </div>
            )}
          </div>
        )
      })()}
    </div>
  )

  /** Table view on phones and tablets: the same cards in one list, sorted like the table. */
  const compactList = (
    <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))' }}>
      {shown.map((d) => dealCard(d, { draggable: false }))}
    </div>
  )

  const board = (
    <div style={{ overflowX: 'auto', paddingBottom: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))`, gap: 8, minWidth: columns.length * 210 }}>
        {columns.map((c) => {
          const inColumn = shown.filter((d) => d.column === c.value)
          const sum = dealTotals(inColumn)
          const target = dragKey !== null && dropColumn === c.value
          return (
            <div
              key={c.value}
              data-column={c.value}
              onDragOver={(e) => {
                e.preventDefault()
                if (dropColumn !== c.value) setDropColumn(c.value)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropColumn(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                const key = e.dataTransfer.getData('text/deal-key') || dragKey
                const deal = shown.find((d) => d.key === key)
                if (deal) requestColumnMove(deal, c.value)
                setDragKey(null)
                setDropColumn(null)
              }}
              style={{
                ...cardStyle,
                padding: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                minHeight: 112,
                outline: target ? `2px dashed ${colors.accent}` : undefined,
                outlineOffset: target ? -2 : undefined,
                transition: 'outline-color var(--duration-fast, 120ms)',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 650, letterSpacing: '-0.01em' }}>
                {c.label} <span style={{ color: colors.muted2, fontWeight: 400 }}>{inColumn.length}</span>
                {sum.weighted ? <div style={{ fontWeight: 400, color: colors.muted, marginTop: 2 }}>{formatAED(sum.weighted)} weighted</div> : null}
              </div>
              {inColumn.map((d) => dealCard(d, { draggable: true }))}
              {inColumn.length === 0 ? (
                <div style={{ fontSize: 12, color: colors.muted2, padding: '8px 2px' }}>
                  {dragKey ? 'Drop here' : 'No deals. Drag one here or pick a stage on its card.'}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.deals.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.deals.title')}</h1>
          <p className={docsStyles.subtitle}>
            {t('page.deals.subtitle')}
            {manageStagesHref ? (
              <>
                {' '}
                <Link to={manageStagesHref} style={{ color: colors.accentText }}>
                  Open {filters.pipeline === 'sales' ? 'AI CRM' : 'CTRM'} detail
                </Link>
              </>
            ) : null}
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
              if (file) void importMyDealsCsv(file)
            }}
          />
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={importing || !deals.length}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? 'Importing…' : 'Import CSV'}
          </button>
          <button
            type="button"
            className={docsStyles.newBtn}
            style={{ background: 'var(--fill-selected)', color: 'var(--text)', border: '1px solid transparent', boxShadow: 'none' }}
            disabled={!shown.length}
            onClick={() => {
              exportListCsv(
                'pipeline-deals.csv',
                MY_DEALS_CSV_HEADERS,
                shown.map((d) => ({
                  pipeline: d.pipeline,
                  account: d.account,
                  deal: d.deal,
                  stage: d.stageLabel || d.stage,
                  value: d.value ?? '',
                  weighted: d.weighted ?? '',
                  next_action: d.next_action || '',
                  next_action_date: d.next_action_date || '',
                  days_in_stage: d.days_in_stage,
                  owner: d.owner_label || '',
                  source: d.source || '',
                  division: d.division || '',
                  quote_ref: d.quote_ref || '',
                })),
              )
              showToast('Pipeline CSV downloaded', 'success')
            }}
          >
            Export CSV
          </button>
        </div>
      </header>

      {filterBar}

      {!loading && deals.length ? (
        <p
          role="status"
          style={{
            margin: '0 0 12px',
            fontSize: 12,
            color: colors.muted,
            lineHeight: 1.45,
          }}
        >
          Inventory: {inventoryDigest}
        </p>
      ) : null}

      {!loading && (linkPlan.unique.length || linkPlan.ambiguous.length || linkPlan.none.length) ? (
        <div
          role="status"
          style={{
            ...cardStyle,
            marginBottom: 12,
            padding: '12px 14px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <div style={{ flex: '1 1 220px', fontSize: 13, color: colors.muted, lineHeight: 1.45 }}>
            {linkPlan.unique.length ? (
              <>
                <strong style={{ color: colors.text }}>
                  {linkPlan.unique.length === 1
                    ? '1 CRM deal'
                    : `${linkPlan.unique.length} CRM deals`}
                </strong>{' '}
                match a single Account by company name and can be linked safely.
              </>
            ) : (
              <>
                <strong style={{ color: colors.text }}>
                  {linkPlan.ambiguous.length + linkPlan.none.length}
                </strong>{' '}
                CRM deal
                {linkPlan.ambiguous.length + linkPlan.none.length === 1 ? '' : 's'} still need an Account
                link
                {linkPlan.ambiguous.length
                  ? ` (${linkPlan.ambiguous.length} match more than one name)`
                  : ''}
                .
              </>
            )}
            {linkPlan.none.length && linkPlan.unique.length ? (
              <>
                {' '}
                {linkPlan.none.length} have no match
                {linkPlan.ambiguous.length ? `; ${linkPlan.ambiguous.length} are ambiguous` : ''}.
              </>
            ) : null}
          </div>
          {canLinkAccounts && linkPlan.unique.length ? (
            <button
              type="button"
              style={buttonPrimaryStyle}
              disabled={linkBusy}
              onClick={() => void linkUniqueMatches()}
            >
              {linkBusy
                ? 'Linking…'
                : linkPlan.unique.length === 1
                  ? 'Link unique match'
                  : `Link ${linkPlan.unique.length} unique matches`}
            </button>
          ) : null}
          {linkPlan.ambiguous.length || linkPlan.none.length ? (
            <Link to="/crm" style={{ ...buttonSecondaryStyle, textDecoration: 'none' }}>
              Open CRM
            </Link>
          ) : null}
        </div>
      ) : null}

      {error ? <div style={{ ...cardStyle, color: colors.danger, marginBottom: 12 }}>{error}</div> : null}

      {!loading && shown.length ? (
        <p style={{ fontSize: 13, color: colors.muted, margin: '0 0 12px' }}>
          {dealTotalsLine(totals, formatAED)}
          {access.commission ? '' : ' CTRM Next commission is not shown for your role.'}
        </p>
      ) : null}

      {loading ? (
        <div className={docsStyles.loading}>Loading the deals…</div>
      ) : deals.length === 0 ? (
        <EmptyState
          icon={<Briefcase size={22} />}
          title="No deals yet"
          subtitle="Deals come from My Day (CRM), AI CRM detail and CTRM detail. Add a company or a deal there and it shows up here."
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<Briefcase size={22} />}
          title="No deals match these filters"
          subtitle={`${deals.length} ${deals.length === 1 ? 'deal is' : 'deals are'} hidden by the filters above.`}
          actionLabel="Show every deal"
          onAction={() => set({ owner: 'all', pipeline: 'all', source: 'all', division: 'all', column: 'all', showClosed: true })}
        />
      ) : view === 'table' ? (
        compact ? compactList : table
      ) : compact ? (
        compactBoard
      ) : (
        board
      )}

      <Modal
        open={Boolean(pending)}
        title={pending?.kind === 'lost' ? 'Mark deal lost' : 'Mark deal won'}
        onClose={() => {
          setPending(null)
          setOutcomeReason('')
          setLostNote('')
        }}
        width={420}
      >
        {pending ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0, color: colors.muted, fontSize: 14, lineHeight: 1.45 }}>
              {pending.deal.account} · {PIPELINE_LABELS[pending.deal.pipeline]}
            </p>
            <div>
              <label style={labelStyle}>{pending.kind === 'lost' ? 'Why lost' : 'Won reason'}</label>
              <select
                style={selectStyle}
                value={outcomeReason}
                onChange={(e) => setOutcomeReason(e.target.value)}
              >
                <option value="">Pick a reason…</option>
                {LOST_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            {pending.kind === 'lost' ? (
              <div>
                <label style={labelStyle}>Note</label>
                <input
                  style={inputStyle}
                  value={lostNote}
                  onChange={(e) => setLostNote(e.target.value)}
                  placeholder="Short note"
                />
              </div>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                style={buttonSecondaryStyle}
                onClick={() => {
                  setPending(null)
                  setOutcomeReason('')
                  setLostNote('')
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                style={buttonPrimaryStyle}
                disabled={
                  busyKey === pending.deal.key ||
                  !outcomeReason ||
                  (pending.kind === 'lost' && !lostNote.trim())
                }
                onClick={() =>
                  void applyMove(pending.deal, pending.stage, {
                    outcomeReason,
                    lostNote: pending.kind === 'lost' ? lostNote : undefined,
                  })
                }
              >
                Save
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(pendingPatch)}
        title="Next step"
        onClose={() => setPendingPatch(null)}
        width={420}
      >
        {pendingPatch ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0, color: colors.muted, fontSize: 14, lineHeight: 1.45 }}>
              {pendingPatch.deal.account} · {PIPELINE_LABELS[pendingPatch.deal.pipeline]}
            </p>
            <div>
              <label style={labelStyle}>Next action</label>
              <input
                style={inputStyle}
                value={pendingPatch.next_action}
                onChange={(e) =>
                  setPendingPatch((p) => (p ? { ...p, next_action: e.target.value } : p))
                }
                placeholder="What happens next"
              />
            </div>
            <div>
              <label style={labelStyle}>Date</label>
              <input
                type="date"
                style={inputStyle}
                value={pendingPatch.next_action_date}
                onChange={(e) =>
                  setPendingPatch((p) => (p ? { ...p, next_action_date: e.target.value } : p))
                }
              />
            </div>
            <div>
              <label style={labelStyle}>Owner</label>
              <select
                style={selectStyle}
                value={pendingPatch.owner_user_id}
                onChange={(e) =>
                  setPendingPatch((p) => (p ? { ...p, owner_user_id: e.target.value } : p))
                }
              >
                <option value="">Nobody</option>
                {team.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name || u.email}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Notes</label>
              <textarea
                style={{ ...inputStyle, minHeight: 72, resize: 'vertical' }}
                value={pendingPatch.notes}
                onChange={(e) => setPendingPatch((p) => (p ? { ...p, notes: e.target.value } : p))}
                placeholder="Sheet notes"
              />
            </div>
            {pendingPatch.deal.pipeline === 'crm' ? (
              <div>
                <label style={labelStyle}>Quote ref</label>
                <input
                  style={inputStyle}
                  value={pendingPatch.quote_ref}
                  onChange={(e) =>
                    setPendingPatch((p) => (p ? { ...p, quote_ref: e.target.value } : p))
                  }
                  placeholder="RR-…"
                />
              </div>
            ) : (
              <div>
                <label style={labelStyle}>Source</label>
                <input
                  style={inputStyle}
                  value={pendingPatch.source}
                  onChange={(e) =>
                    setPendingPatch((p) => (p ? { ...p, source: e.target.value } : p))
                  }
                  placeholder="LinkedIn, referral…"
                />
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={buttonSecondaryStyle} onClick={() => setPendingPatch(null)}>
                Cancel
              </button>
              <button
                type="button"
                style={buttonPrimaryStyle}
                disabled={busyKey === pendingPatch.deal.key}
                onClick={() => void savePatch()}
              >
                Save
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
