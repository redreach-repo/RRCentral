import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import PageHeader from '../components/PageHeader'
import Modal from '../components/Modal'
import { useAuth } from '../contexts/AuthContext'
import { useToast } from '../contexts/ToastContext'
import { DIVISIONS } from '../lib/config'
import { companyDocCategoryLabel } from '../lib/companyDocs'
import { errorMessage } from '../lib/errors'
import { docLabel } from '../lib/hrDocuments'
import { legalDocLabel } from '../lib/legalDocuments'
import {
  COLLATERAL_CATEGORIES,
  collateralCategoryLabel,
  divisionLabel,
  emptyCollateralForm,
  filterCollateral,
  parseCollateralForm,
  type CollateralForm,
  type SalesCollateral,
} from '../lib/salesCollateral'
import {
  RENEWAL_WINDOWS,
  VAULT_SCOPES,
  WINDOW_TONE,
  buildRenewals,
  filterRenewals,
  renewalCounts,
  renewalMonths,
  renewalText,
  type RenewalWindow,
  type VaultScope,
} from '../lib/vaultRenewals'
import { archiveCollateral, loadVault, saveCollateral, type VaultData } from '../lib/vaultStore'
import type { HrDocument } from '../lib/hrDocuments'
import { buttonPrimaryStyle, buttonSecondaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../lib/uiStyles'

type Tab = 'renewals' | 'collateral' | 'client' | 'hr' | 'company'

const TONE_COLOUR: Record<(typeof WINDOW_TONE)[RenewalWindow], string> = {
  danger: 'var(--danger)',
  warn: 'var(--warn)',
  amber: 'var(--warn)',
  success: 'var(--success)',
  muted: 'var(--muted, #888)',
}
const small: CSSProperties = { ...buttonSecondaryStyle, padding: '5px 10px', fontSize: 12 }
const chip = (active: boolean): CSSProperties => ({
  ...small,
  borderRadius: 999,
  background: active ? colors.accent : 'transparent',
  color: active ? colors.accentText : colors.text,
})
const meta: CSSProperties = { color: colors.muted, fontSize: 12 }

/**
 * Vault and Renewals (HighMast Phase 2E): every dated document in one place,
 * plus the Sales collateral library. What shows follows each table's access:
 * company papers for admins, employee documents for managers and admins,
 * client contracts by the Sales lock, collateral for the sales team.
 */
export default function VaultPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const isAdmin = userRole === 'admin'
  const isManager = isAdmin || userRole === 'manager'

  const tabs = useMemo(() => {
    const t: { id: Tab; label: string }[] = [
      { id: 'renewals', label: 'Renewals calendar' },
      { id: 'collateral', label: 'Sales collateral' },
      { id: 'client', label: 'Client contracts and NDAs' },
    ]
    if (isManager) t.push({ id: 'hr', label: 'Employee documents' })
    if (isAdmin) t.push({ id: 'company', label: 'Company papers' })
    return t
  }, [isAdmin, isManager])
  const tabParam = params.get('tab') as Tab | null
  const tab: Tab = tabs.some((t) => t.id === tabParam) ? (tabParam as Tab) : 'renewals'
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params)
    next.set('tab', t)
    setParams(next, { replace: true })
  }

  const [data, setData] = useState<VaultData | null>(null)
  const load = useCallback(async () => {
    try {
      setData(await loadVault({ company: isAdmin, hr: isManager }))
    } catch (e) {
      showToast(errorMessage(e, 'Could not load the vault'), 'error')
    }
  }, [isAdmin, isManager, showToast])
  useEffect(() => {
    void load()
  }, [load])

  const renewals = useMemo(
    () =>
      data
        ? buildRenewals({
            company: data.company as never,
            companyLabel: companyDocCategoryLabel,
            hr: data.hr as never,
            hrEmployees: data.hrEmployees as never,
            hrLabel: (d) => docLabel(d as Pick<HrDocument, 'doc_type' | 'title'>),
            legal: data.legal as never,
            legalLabel: legalDocLabel,
            contracts: data.contracts as never,
            clientNames: data.clientNames,
            collateral: data.collateral,
          })
        : [],
    [data],
  )

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader
        title="Vault and renewals"
        subtitle="Company papers, employee documents, client contracts and NDAs, and sales collateral, with every end and expiry date on one calendar."
      />
      <nav role="tablist" aria-label="Vault sections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} style={chip(tab === t.id)} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      {!data ? (
        <p style={meta}>Loading the vault…</p>
      ) : (
        <>
          {data.needsSql ? (
            <p style={{ ...meta, margin: 0 }}>
              Sales collateral and contract end dates need the vault SQL (20261362090000) in Supabase. Everything else works now.
            </p>
          ) : null}
          {tab === 'renewals' ? (
            <Renewals items={renewals} scopes={VAULT_SCOPES.filter((s) => (s.id === 'hr' ? isManager : s.id === 'company' ? isAdmin : true))} />
          ) : tab === 'collateral' ? (
            <Collateral rows={data.collateral} canEdit={isManager} onChanged={() => void load()} />
          ) : tab === 'client' ? (
            <ClientDocs data={data} />
          ) : (
            <ScopeList items={renewals.filter((r) => r.scope === tab)} empty={tab === 'hr' ? 'No employee documents with an expiry date.' : 'No company papers with an expiry date.'} manageHref={tab === 'hr' ? '/hr/people' : '/settings'} />
          )}
        </>
      )}
    </div>
  )
}

function WindowDot({ w }: { w: RenewalWindow }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: 10, height: 10, borderRadius: 5, background: TONE_COLOUR[WINDOW_TONE[w]], display: 'inline-block', flex: '0 0 auto' }}
    />
  )
}

function Renewals({ items, scopes }: { items: ReturnType<typeof buildRenewals>; scopes: { id: VaultScope; label: string }[] }) {
  const [picked, setPicked] = useState<VaultScope[]>([])
  const [win, setWin] = useState<RenewalWindow | 'all' | 'next90'>('next90')
  const scoped = filterRenewals(items, { scopes: picked })
  const counts = renewalCounts(scoped)
  const shown = filterRenewals(scoped, { window: win })
  const toggle = (s: VaultScope) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]))

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Show">
        {scopes.map((s) => (
          <button key={s.id} type="button" aria-pressed={picked.includes(s.id)} style={chip(picked.includes(s.id))} onClick={() => toggle(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Window">
        <button type="button" aria-pressed={win === 'next90'} style={chip(win === 'next90')} onClick={() => setWin('next90')}>
          Next 90 days
        </button>
        {RENEWAL_WINDOWS.map((w) => (
          <button key={w.id} type="button" aria-pressed={win === w.id} style={chip(win === w.id)} onClick={() => setWin(w.id)}>
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <WindowDot w={w.id} />
              {w.label} ({counts[w.id]})
            </span>
          </button>
        ))}
        <button type="button" aria-pressed={win === 'all'} style={chip(win === 'all')} onClick={() => setWin('all')}>
          All
        </button>
      </div>
      {!shown.length ? (
        <p style={meta}>Nothing ends or expires in this window.</p>
      ) : (
        renewalMonths(shown).map((g) => (
          <section key={g.key} style={cardStyle} aria-label={g.label}>
            <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>{g.label}</h2>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {g.items.map((i) => (
                <li key={i.key} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                  <WindowDot w={i.window} />
                  <span style={{ minWidth: 86 }}>{i.date}</span>
                  <Link to={i.href} style={{ fontWeight: 600 }}>
                    {i.name}
                  </Link>
                  <span style={meta}>
                    {i.kind} · {VAULT_SCOPES.find((s) => s.id === i.scope)?.label}
                  </span>
                  <span style={{ marginLeft: 'auto', color: TONE_COLOUR[WINDOW_TONE[i.window]] }}>{renewalText(i.days)}</span>
                  {i.url ? (
                    <a href={i.url} target="_blank" rel="noreferrer" style={meta}>
                      File
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}

function ScopeList({ items, empty, manageHref }: { items: ReturnType<typeof buildRenewals>; empty: string; manageHref: string }) {
  return (
    <section style={cardStyle}>
      <p style={{ ...meta, marginTop: 0 }}>
        Add or change these on <Link to={manageHref}>{manageHref === '/settings' ? 'Settings' : 'HR People'}</Link>. Names and dates only.
      </p>
      {!items.length ? (
        <p style={meta}>{empty}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
          {items.map((i) => (
            <li key={i.key} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
              <WindowDot w={i.window} />
              <strong>{i.name}</strong>
              <span style={meta}>{i.kind}</span>
              <span style={{ marginLeft: 'auto' }}>
                {i.date} · {renewalText(i.days)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ClientDocs({ data }: { data: VaultData }) {
  const [q, setQ] = useState('')
  const rows = (data.legal as { id: string; title: string; doc_type: string; status: string; company_name: string; crm_id?: string; end_date?: string | null; drive_url?: string }[])
    .filter((d) => d.status !== 'void')
    .filter((d) => !q.trim() || `${d.company_name} ${d.title}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <section style={cardStyle}>
      <label style={labelStyle} htmlFor="vault-client-q">
        Search clients and titles
      </label>
      <input id="vault-client-q" style={{ ...inputStyle, marginBottom: 10 }} value={q} onChange={(e) => setQ(e.target.value)} />
      {!rows.length ? (
        <p style={meta}>No client contracts or NDAs you can see yet.</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
          {rows.map((d) => (
            <li key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
              <Link to={d.crm_id ? `/crm?edit=${encodeURIComponent(d.crm_id)}` : '/crm'} style={{ fontWeight: 600 }}>
                {d.company_name || 'No client'}
              </Link>
              <span>
                {legalDocLabel(d.doc_type)} · {d.title}
              </span>
              <span style={meta}>{d.status}</span>
              <span style={{ marginLeft: 'auto', ...meta }}>{d.end_date ? `Ends ${String(d.end_date).slice(0, 10)}` : 'No end date'}</span>
              {d.drive_url ? (
                <a href={d.drive_url} target="_blank" rel="noreferrer" style={meta}>
                  File
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Collateral({ rows, canEdit, onChanged }: { rows: SalesCollateral[]; canEdit: boolean; onChanged: () => void }) {
  const { showToast } = useToast()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [division, setDivision] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<SalesCollateral | null | 'new'>(null)
  const [form, setForm] = useState<CollateralForm>(emptyCollateralForm())
  const [busy, setBusy] = useState(false)

  const shown = filterCollateral(
    rows.filter((r) => (showArchived ? r.deleted_at : !r.deleted_at)),
    { q, category, division },
  )

  function open(r: SalesCollateral | 'new') {
    setEditing(r)
    setForm(
      r === 'new'
        ? emptyCollateralForm()
        : {
            title: r.title,
            category: r.category,
            divisions: r.divisions,
            tags: r.tags.join(', '),
            file_url: r.file_url,
            description: r.description,
            review_on: r.review_on || '',
          },
    )
  }

  async function save() {
    const parsed = parseCollateralForm(form)
    if (!parsed.ok) {
      showToast(parsed.error, 'error')
      return
    }
    setBusy(true)
    try {
      await saveCollateral(editing && editing !== 'new' ? editing.id : null, parsed.row)
      showToast('Saved.', 'success')
      setEditing(null)
      onChanged()
    } catch (e) {
      showToast(errorMessage(e, 'Could not save.'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function archive(r: SalesCollateral) {
    try {
      await archiveCollateral(r.id, !r.deleted_at)
      showToast(r.deleted_at ? 'Restored.' : 'Archived.', 'success')
      onChanged()
    } catch (e) {
      showToast(errorMessage(e), 'error')
    }
  }

  return (
    <section style={{ ...cardStyle, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 200px' }}>
          <label style={labelStyle} htmlFor="col-q">
            Search
          </label>
          <input id="col-q" style={inputStyle} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div>
          <label style={labelStyle} htmlFor="col-cat">
            Category
          </label>
          <select id="col-cat" style={inputStyle} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All</option>
            {COLLATERAL_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle} htmlFor="col-div">
            Division
          </label>
          <select id="col-div" style={inputStyle} value={division} onChange={(e) => setDivision(e.target.value)}>
            <option value="">All</option>
            {DIVISIONS.map((d) => (
              <option key={d.code} value={d.code}>
                {d.brand}
              </option>
            ))}
          </select>
        </div>
        {canEdit ? (
          <>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
              Archived
            </label>
            <button type="button" style={buttonPrimaryStyle} onClick={() => open('new')}>
              Add collateral
            </button>
          </>
        ) : null}
      </div>
      {!shown.length ? (
        <p style={meta}>{rows.length ? 'Nothing matches.' : 'No sales collateral yet.'}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {shown.map((r) => (
            <li key={r.id} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 10, display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {r.file_url ? (
                  <a href={r.file_url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                    {r.title}
                  </a>
                ) : (
                  <strong>{r.title}</strong>
                )}
                <span style={meta}>{collateralCategoryLabel(r.category)}</span>
                {r.divisions.map((d) => (
                  <span key={d} style={{ ...meta, border: `1px solid ${colors.border}`, borderRadius: 999, padding: '0 8px' }}>
                    {divisionLabel(d)}
                  </span>
                ))}
                {canEdit ? (
                  <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <button type="button" style={small} onClick={() => open(r)}>
                      Edit
                    </button>
                    <button type="button" style={small} onClick={() => void archive(r)}>
                      {r.deleted_at ? 'Restore' : 'Archive'}
                    </button>
                  </span>
                ) : null}
              </div>
              {r.description ? <span style={{ fontSize: 13 }}>{r.description}</span> : null}
              <span style={meta}>
                {r.tags.length ? `Tags: ${r.tags.join(', ')}` : ''}
                {r.review_on ? `${r.tags.length ? ' · ' : ''}Review by ${r.review_on}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}

      <Modal open={editing !== null} title={editing === 'new' ? 'Add collateral' : 'Edit collateral'} onClose={() => setEditing(null)} width={560}>
        <div style={{ display: 'grid', gap: 8 }}>
          <label style={labelStyle} htmlFor="col-title">
            Title
          </label>
          <input id="col-title" style={inputStyle} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <label style={labelStyle} htmlFor="col-category">
            Category
          </label>
          <select
            id="col-category"
            style={inputStyle}
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value as CollateralForm['category'] })}
          >
            {COLLATERAL_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <legend style={labelStyle}>Divisions</legend>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {DIVISIONS.map((d) => (
                <label key={d.code} style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={form.divisions.includes(d.code)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        divisions: e.target.checked ? [...form.divisions, d.code] : form.divisions.filter((x) => x !== d.code),
                      })
                    }
                  />
                  {d.brand}
                </label>
              ))}
            </div>
          </fieldset>
          <label style={labelStyle} htmlFor="col-url">
            Link (Google Drive or similar, https)
          </label>
          <input id="col-url" style={inputStyle} value={form.file_url} onChange={(e) => setForm({ ...form, file_url: e.target.value })} />
          <label style={labelStyle} htmlFor="col-tags">
            Tags, separated by commas
          </label>
          <input id="col-tags" style={inputStyle} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
          <label style={labelStyle} htmlFor="col-desc">
            Description
          </label>
          <textarea
            id="col-desc"
            style={{ ...inputStyle, minHeight: 80 }}
            maxLength={2000}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <label style={labelStyle} htmlFor="col-review">
            Review by (shows on the renewals calendar)
          </label>
          <input id="col-review" type="date" style={inputStyle} value={form.review_on} onChange={(e) => setForm({ ...form, review_on: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={buttonSecondaryStyle} onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>
    </section>
  )
}
