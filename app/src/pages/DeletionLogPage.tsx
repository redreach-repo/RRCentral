import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { Download, Trash2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import EmptyState from '../components/EmptyState'
import {
  deletionLogCsvRows,
  loadDeletionLog,
  type DeletionEntity,
  type DeletionLogEntry,
} from '../lib/deletionLog'
import { can, roleAtLeast } from '../lib/permissions'
import { errorMessage, isMissingRelationError } from '../lib/errors'
import {
  buttonSecondaryStyle,
  colors,
  downloadCsv,
  escapeCsv,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../lib/uiStyles'
import docsStyles from '../styles/docsList.module.css'

function whenLabel(iso: string): string {
  try {
    return format(parseISO(iso), 'dd MMM yyyy HH:mm')
  } catch {
    return iso.slice(0, 16)
  }
}

export default function DeletionLogPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const canRead =
    can(userRole, 'audit.read') || can(userRole, 'quote.deleteAny') || roleAtLeast(userRole, 'manager')

  const [rows, setRows] = useState<DeletionLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [entity, setEntity] = useState<DeletionEntity | ''>('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRows(await loadDeletionLog({ entity: entity || undefined, limit: 300 }))
    } catch (e) {
      setError(
        isMissingRelationError(e)
          ? 'The deletion log is not set up yet. Apply supabase/migrations/20261352090000_doc_deletion_log.sql.'
          : errorMessage(e, 'Could not load the deletion log'),
      )
    } finally {
      setLoading(false)
    }
  }, [entity])

  useEffect(() => {
    void load()
  }, [load])

  const csv = useMemo(() => deletionLogCsvRows(rows), [rows])

  if (!canRead) {
    return (
      <div className={docsStyles.page}>
        <EmptyState title="Managers and admins only" subtitle="Ask a manager if you need to see deleted invoices and quotations." />
      </div>
    )
  }

  return (
    <div className={docsStyles.page}>
      <header className={docsStyles.hero}>
        <div>
          <p className={docsStyles.kicker}>System</p>
          <h1 className={docsStyles.title}>Deletion log</h1>
          <p className={docsStyles.subtitle}>
            Invoices and quotations removed from the active lists, with the reason someone wrote at the time.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select
            style={{ ...selectStyle, width: 'auto', minWidth: 140 }}
            value={entity}
            onChange={(e) => setEntity((e.target.value || '') as DeletionEntity | '')}
          >
            <option value="">All types</option>
            <option value="invoice">Invoices</option>
            <option value="quotation">Quotations</option>
          </select>
          <button
            type="button"
            style={buttonSecondaryStyle}
            disabled={!rows.length}
            onClick={() => {
              downloadCsv(
                'deletion-log.csv',
                csv.map((row) => row.map(escapeCsv).join(',')).join('\n'),
              )
              showToast('Deletion log CSV downloaded', 'success')
            }}
          >
            <Download size={16} /> Export CSV
          </button>
        </div>
      </header>

      {error ? (
        <EmptyState icon={<Trash2 size={28} />} title="Deletion log unavailable" subtitle={error} />
      ) : loading ? (
        <p style={{ color: colors.muted }}>Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Trash2 size={28} />}
          title="No deletions yet"
          subtitle="When someone deletes an invoice or quotation and writes a reason, it appears here."
        />
      ) : (
        <div style={tableWrapStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>When</th>
                <th style={thStyle}>Type</th>
                <th style={thStyle}>Reference</th>
                <th style={thStyle}>Client</th>
                <th style={thStyle}>Reason</th>
                <th style={thStyle}>By</th>
                <th style={thStyle}>Restored</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={tdStyle}>{whenLabel(r.created_at)}</td>
                  <td style={tdStyle}>{r.entity === 'invoice' ? 'Invoice' : 'Quotation'}</td>
                  <td style={tdStyle}>{r.reference || '—'}</td>
                  <td style={tdStyle}>{r.client_name || '—'}</td>
                  <td style={{ ...tdStyle, maxWidth: 320, whiteSpace: 'normal' }}>{r.reason}</td>
                  <td style={tdStyle}>{r.deleted_by || '—'}</td>
                  <td style={tdStyle}>
                    {r.restored_at ? (
                      <span title={r.restored_by || ''}>{whenLabel(r.restored_at)}</span>
                    ) : (
                      <span style={{ color: colors.muted }}>Still deleted</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
