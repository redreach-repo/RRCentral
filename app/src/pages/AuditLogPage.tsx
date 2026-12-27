import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, parseISO, subDays } from 'date-fns'
import { Download, ShieldCheck } from 'lucide-react'
import { db } from '../lib/db'
import { useAuth } from '../contexts/AuthContext'
import { useI18n } from '../contexts/I18nContext'
import { useToast } from '../contexts/ToastContext'
import { can } from '../lib/permissions'
import EmptyState from '../components/EmptyState'
import SavedViewsBar from '../components/SavedViewsBar'
import {
  AUDIT_FOCUS,
  AUDIT_TABLE_LABELS,
  COMPLIANCE_FOCUS,
  verifyAuditChain,
  type AuditChainCheck,
  auditCsvRows,
  auditFieldChanges,
  auditFieldLabel,
  auditFocusOf,
  auditSummary,
  isAuditAvailable,
  loadAuditLog,
  type AuditEntry,
  type AuditFocus,
} from '../lib/auditLog'
import { errorMessage, isMissingRelationError } from '../lib/errors'
import {
  buttonSecondaryStyle,
  cardStyle,
  colors,
  downloadCsv,
  escapeCsv,
  inputStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
  toolbarStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

const OPERATION_LABEL: Record<AuditEntry['operation'], string> = {
  INSERT: 'Created',
  UPDATE: 'Updated',
  DELETE: 'Deleted',
  MCP_CALL: 'AI tool call',
  MCP_WRITE: 'AI change',
  SECURITY: 'Security',
  OFFBOARD: 'Offboarded',
  ESIGN: 'E-signature',
  PORTAL: 'Client portal',
}

const OPERATIONS = Object.keys(OPERATION_LABEL) as AuditEntry['operation'][]

const OPERATION_COLOR: Record<AuditEntry['operation'], string> = {
  INSERT: '#3fb27f',
  UPDATE: '#d9a441',
  DELETE: '#e5484d',
  MCP_CALL: '#6e8efb',
  MCP_WRITE: '#b06efb',
  SECURITY: '#0a84ff',
  OFFBOARD: '#e5484d',
  ESIGN: '#30a46c',
  PORTAL: '#0091ff',
}

const SINCE_OPTIONS: { value: string; label: string; days: number | null }[] = [
  { value: '7', label: 'Last 7 days', days: 7 },
  { value: '30', label: 'Last 30 days', days: 30 },
  { value: '90', label: 'Last 90 days', days: 90 },
  { value: 'all', label: 'All time', days: null },
  { value: 'custom', label: 'Dates…', days: null },
]

const FOCUS_COLOR: Record<AuditFocus, string> = {
  contracts: '#60a5fa',
  prices: '#f59e0b',
  commission: '#c084fc',
  quotes: '#0a84ff',
  approvals: '#ff9f0a',
  vouchers: '#30a46c',
  esign: '#34c759',
  roles: '#bf5af2',
  messaging: '#25d366',
  security: '#ff453a',
}

type Named = { id: string; name?: string; account_id?: string }

// Contracts and commission rows carry only ids: look up the client each belongs to.
async function lookupClients(
  rows: AuditEntry[],
  accountId: string,
): Promise<{ deals: Record<string, string>; names: Record<string, string> }> {
  const dealIds = new Set<string>()
  for (const r of rows) {
    const data = r.new_data || r.old_data || {}
    if (r.table_name === 'ctrm_deal_commissions' && typeof data.deal_id === 'string') dealIds.add(data.deal_id)
  }
  const deals: Record<string, string> = {}
  if (dealIds.size) {
    const { data } = await db.from('ctrm_deals').select('id, account_id').in('id', [...dealIds])
    for (const d of (data || []) as Named[]) if (d.account_id) deals[d.id] = d.account_id
  }
  const ids = new Set<string>(Object.values(deals))
  for (const r of rows) {
    if (r.account_id) ids.add(r.account_id)
    if (r.table_name === 'accounts' && r.row_id) ids.add(r.row_id)
  }
  if (accountId) ids.add(accountId)
  const names: Record<string, string> = {}
  if (ids.size) {
    const { data } = await db.from('accounts').select('id, name').in('id', [...ids])
    for (const a of (data || []) as Named[]) names[a.id] = a.name || ''
  }
  return { deals, names }
}

export default function AuditLogPage() {
  const { t } = useI18n()
  const { userRole, appUserId } = useAuth()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const focus = (params.get('focus') || '') as AuditFocus | ''
  const accountId = params.get('account') || ''
  const [since, setSince] = useState('30')
  const [accountNames, setAccountNames] = useState<Record<string, string>>({})
  const [dealAccounts, setDealAccounts] = useState<Record<string, string>>({})
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [table, setTable] = useState('')
  const [operation, setOperation] = useState<AuditEntry['operation'] | ''>('')
  const [actor, setActor] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [chain, setChain] = useState<AuditChainCheck | null | 'checking'>(null)
  const auditViewFilters = useMemo(
    () => ({ focus: focus || 'all', since, operation: operation || 'all', table: table || 'all' }),
    [focus, since, operation, table],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const days = SINCE_OPTIONS.find((o) => o.value === since)?.days ?? null
      const custom = since === 'custom'
      // Whole days in the user's time zone: from 00:00 on the first day to 00:00 after the last.
      const from = custom && fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined
      const until = custom && toDate ? new Date(new Date(`${toDate}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined
      let accountDealIds: string[] = []
      if (accountId) {
        const { data } = await db.from('ctrm_deals').select('id').eq('account_id', accountId)
        accountDealIds = ((data || []) as Named[]).map((d) => d.id)
      }
      const rows = await loadAuditLog({
        table,
        operation,
        actor: actor.trim(),
        focus,
        accountId,
        accountDealIds,
        since: custom ? from : days ? subDays(new Date(), days).toISOString() : undefined,
        until,
        limit: 1000,
      })
      setEntries(rows)
      const named = await lookupClients(rows, accountId)
      setDealAccounts(named.deals)
      setAccountNames(named.names)
    } catch (e) {
      setError(
        isMissingRelationError(e)
          ? 'The audit trail is not set up yet. Apply supabase/migrations/20260926080000_audit_log.sql in Supabase.'
          : errorMessage(e, 'Could not load the audit log'),
      )
    } finally {
      setLoading(false)
    }
  }, [table, operation, actor, focus, accountId, since, fromDate, toDate])

  async function checkChain() {
    setChain('checking')
    const r = await verifyAuditChain()
    if (!r) showToast('The tamper check needs the Phase 1A audit SQL (append-only audit log)', 'error')
    setChain(r)
  }

  const clientOf = useCallback(
    (entry: AuditEntry): string => {
      const data = entry.new_data || entry.old_data || {}
      const id =
        entry.account_id ||
        (entry.table_name === 'ctrm_deal_commissions' && typeof data.deal_id === 'string' ? dealAccounts[data.deal_id] : '')
      return id && entry.table_name !== 'accounts' ? accountNames[id] || '' : ''
    },
    [accountNames, dealAccounts],
  )

  const csv = useMemo(() => auditCsvRows(entries), [entries])

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 250)
    return () => window.clearTimeout(t)
  }, [load])

  if (!can(userRole, 'audit.read')) {
    return (
      <div className={docsStyles.page}>
        <EmptyState title="Admins only" subtitle="Ask an admin if you need to see the audit trail." />
      </div>
    )
  }

  if (!isAuditAvailable()) {
    return (
      <div className={docsStyles.page}>
        <EmptyState
          icon={<ShieldCheck size={28} />}
          title="Audit trail runs in cloud mode"
          subtitle="Connect Supabase in Settings. Changes are then recorded by the database for every user."
        />
      </div>
    )
  }

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>{t('page.admin.kicker')}</p>
          <h1 className={docsStyles.title}>{t('page.audit.title')}</h1>
          <p className={docsStyles.subtitle}>{t('page.audit.subtitle')}</p>
        </div>
      </header>

      <SavedViewsBar
        moduleId="audit_log"
        filters={auditViewFilters}
        ownerUserId={appUserId}
        canWrite
        applyDefaultOnLoad={false}
        onApply={(f) => {
          const nextFocus = String(f.focus || 'all')
          setParam('focus', nextFocus === 'all' ? '' : nextFocus)
          const nextSince = String(f.since || '30')
          if (SINCE_OPTIONS.some((o) => o.value === nextSince)) setSince(nextSince)
          const nextOp = String(f.operation || 'all')
          setOperation((OPERATIONS as string[]).includes(nextOp) ? (nextOp as AuditEntry['operation']) : '')
          const nextTable = String(f.table || 'all')
          setTable(nextTable === 'all' ? '' : nextTable)
        }}
        onToast={showToast}
        filtersEqual={(a, b) =>
          String(a.focus || 'all') === String(b.focus || 'all') &&
          String(a.since || '30') === String(b.since || '30') &&
          String(a.operation || 'all') === String(b.operation || 'all') &&
          String(a.table || 'all') === String(b.table || 'all')
        }
      />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {(['', ...COMPLIANCE_FOCUS, 'contracts', 'prices', 'commission'] as const).map((f) => (
          <button
            key={f || 'all'}
            type="button"
            onClick={() => {
              setTable('')
              setParam('focus', f)
            }}
            aria-pressed={focus === f}
            style={{
              ...buttonSecondaryStyle,
              padding: '6px 12px',
              fontSize: 13,
              minHeight: 44,
              borderColor: focus === f ? colors.accent : undefined,
              background: focus === f ? 'var(--fill-accent)' : undefined,
            }}
          >
            {f ? AUDIT_FOCUS[f].label : 'Everything'}
          </button>
        ))}
      </div>

      {accountId ? (
        <div style={{ ...cardStyle, marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>
            History for <strong>{accountNames[accountId] || 'this client'}</strong>
          </span>
          <Link to={`/accounts/${accountId}`} style={{ color: colors.text, fontSize: 13 }}>
            Open client
          </Link>
          <button type="button" style={{ ...buttonSecondaryStyle, padding: '4px 10px', fontSize: 12 }} onClick={() => setParam('account', '')}>
            Show all clients
          </button>
        </div>
      ) : null}

      <div style={toolbarStyle}>
        <select style={selectStyle} value={since} onChange={(e) => setSince(e.target.value)} aria-label="Period">
          {SINCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select style={selectStyle} value={table} onChange={(e) => setTable(e.target.value)} aria-label="Record type">
          <option value="">All records</option>
          {Object.entries(AUDIT_TABLE_LABELS)
            .filter(([key]) => !focus || AUDIT_FOCUS[focus].tables.includes(key))
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select
          style={selectStyle}
          value={operation}
          onChange={(e) => setOperation(e.target.value as AuditEntry['operation'] | '')}
          aria-label="Action"
        >
          <option value="">All actions</option>
          <option value="INSERT">Created</option>
          <option value="UPDATE">Updated</option>
          <option value="DELETE">Deleted</option>
          {OPERATIONS.filter((o) => !['INSERT', 'UPDATE', 'DELETE'].includes(o)).map((o) => (
            <option key={o} value={o}>
              {OPERATION_LABEL[o]}
            </option>
          ))}
        </select>
        {since === 'custom' ? (
          <>
            <input type="date" style={{ ...inputStyle, maxWidth: 170 }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="From date" />
            <input type="date" style={{ ...inputStyle, maxWidth: 170 }} value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="To date" />
          </>
        ) : null}
        <input
          style={{ ...inputStyle, maxWidth: 260 }}
          placeholder="Filter by user email"
          value={actor}
          onChange={(e) => setActor(e.target.value)}
          aria-label="User email"
        />
        <button type="button" style={buttonSecondaryStyle} onClick={() => void load()} disabled={loading}>
          {loading ? 'Loading' : 'Refresh'}
        </button>
        <button
          type="button"
          style={buttonSecondaryStyle}
          disabled={!entries.length}
          onClick={() =>
            downloadCsv(
              `audit-log-${format(new Date(), 'yyyy-MM-dd')}.csv`,
              csv.map((row) => row.map(escapeCsv).join(',')).join('\n'),
            )
          }
        >
          <Download size={14} /> Download CSV
        </button>
        <button type="button" style={buttonSecondaryStyle} disabled={chain === 'checking'} onClick={() => void checkChain()}>
          {chain === 'checking' ? 'Checking…' : 'Check nothing was changed'}
        </button>
      </div>
      {chain && chain !== 'checking' ? (
        <p role="status" style={{ fontSize: 13, margin: '0 0 12px', color: chain.ok ? colors.success : colors.danger }}>
          {chain.ok
            ? `Tamper check passed: ${chain.rowsChecked} chained row(s), none changed or removed.`
            : `Tamper check FAILED at row ${chain.firstBadSeq ?? '?'}: ${chain.problem}`}
        </p>
      ) : null}
      <p style={{ color: colors.muted2, fontSize: 12, margin: '0 0 12px' }}>
        Read-only. Rows are written by the database and can never be edited or deleted, by anyone. Showing up to 1,000 rows; narrow the dates for more.
      </p>

      {error ? (
        <div style={{ ...cardStyle, color: colors.danger }}>{error}</div>
      ) : !loading && entries.length === 0 ? (
        <EmptyState icon={<ShieldCheck size={28} />} title="No matching changes yet" />
      ) : (
        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>When</th>
                <th style={thStyle}>Who</th>
                <th style={thStyle}>Action</th>
                <th style={thStyle}>What</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const changes = auditFieldChanges(entry)
                const open = expanded === entry.id
                return (
                  <Fragment key={entry.id}>
                    <tr
                      onClick={() => setExpanded(open ? null : entry.id)}
                      style={{ cursor: changes.length ? 'pointer' : 'default' }}
                    >
                      <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                        {format(parseISO(entry.created_at), 'dd MMM yyyy, HH:mm')}
                      </td>
                      <td style={tdStyle}>{entry.actor_email || '-'}</td>
                      <td style={{ ...tdStyle, color: OPERATION_COLOR[entry.operation], fontWeight: 600 }}>
                        {OPERATION_LABEL[entry.operation]}
                      </td>
                      <td style={tdStyle}>
                        {(() => {
                          const f = auditFocusOf(entry)
                          return f ? (
                            <span
                              style={{
                                fontSize: 11,
                                padding: '1px 6px',
                                borderRadius: 999,
                                marginRight: 6,
                                border: `1px solid ${FOCUS_COLOR[f]}`,
                                color: FOCUS_COLOR[f],
                              }}
                            >
                              {AUDIT_FOCUS[f].label}
                            </span>
                          ) : null
                        })()}
                        {auditSummary(entry)}
                        {clientOf(entry) ? <span style={{ color: colors.muted }}> for {clientOf(entry)}</span> : null}
                        {changes.length > 0 && (
                          <span style={{ color: colors.muted, marginLeft: 6 }}>{open ? '▾' : '▸'}</span>
                        )}
                      </td>
                    </tr>
                    {open && changes.length > 0 && (
                      <tr>
                        <td style={tdStyle} />
                        <td style={tdStyle} colSpan={3}>
                          <table style={{ ...tableStyle, fontSize: 12 }}>
                            <tbody>
                              {changes.map((c) => (
                                <tr key={c.field}>
                                  <td style={{ ...tdStyle, color: colors.muted, width: 160 }}>{auditFieldLabel(c.field)}</td>
                                  <td style={{ ...tdStyle, textDecoration: 'line-through', color: colors.muted }}>
                                    {c.before}
                                  </td>
                                  <td style={tdStyle}>{c.after}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
