import { useCallback, useEffect, useMemo, useState } from 'react'
import { Building2, Check, Copy, MessageSquare, RefreshCw, X } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { INDUSTRY_PRESETS, isPresetId } from '../../lib/phase4/presets'
import {
  approveSignup,
  INDUSTRY_OPTIONS,
  listPlatformCompanies,
  listSignupRequests,
  reissueInvite,
  reviewSignup,
  setCompanyStatus,
  STATUS_LABEL,
  usePlatformAdmin,
  type PlatformCompany,
  type SignupRequest,
  type SignupStatus,
} from '../../lib/onboarding/tenantOnboarding'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  inputStyle,
  pageStyle,
  pageSubtitleStyle,
  pageTitleStyle,
  sectionTitleStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../../lib/uiStyles'

const FILTERS: Array<SignupStatus | 'all'> = ['pending', 'info_requested', 'approved', 'declined', 'all']
const industryLabel = (v: string) => INDUSTRY_OPTIONS.find((o) => o.value === v)?.label || v || 'Other'
const date = (v: string) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '')

/**
 * Red Reach platform admins only: the company signup queue and the list of
 * workspaces. Shows names and counts, never a company's own records.
 */
export default function TenantRequestsPage() {
  const isPlatform = usePlatformAdmin()
  const { showToast } = useToast()
  const [rows, setRows] = useState<SignupRequest[]>([])
  const [companies, setCompanies] = useState<PlatformCompany[]>([])
  const [filter, setFilter] = useState<SignupStatus | 'all'>('pending')
  const [openId, setOpenId] = useState<string | null>(null)
  const [preset, setPreset] = useState<string>('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [lastLink, setLastLink] = useState<{ url: string; email: string; emailed: boolean } | null>(null)
  const [loadError, setLoadError] = useState('')

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([listSignupRequests(), listPlatformCompanies()])
      setRows(r)
      setCompanies(c)
      setLoadError('')
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load')
    }
  }, [])

  useEffect(() => {
    if (isPlatform) void load()
  }, [isPlatform, load])

  const shown = useMemo(() => (filter === 'all' ? rows : rows.filter((r) => r.status === filter)), [rows, filter])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of rows) c[r.status] = (c[r.status] || 0) + 1
    return c
  }, [rows])

  function open(r: SignupRequest) {
    setOpenId(openId === r.id ? null : r.id)
    setPreset(isPresetId(r.industry) ? r.industry : 'group')
    setNote(r.review_note || '')
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      showToast('Invite link copied', 'success')
    } catch {
      showToast('Copy did not work. Select the link and copy it by hand.', 'error')
    }
  }

  async function approve(r: SignupRequest) {
    setBusy(true)
    const res = await approveSignup(r.id, preset || null)
    setBusy(false)
    if (!res.ok) return showToast(res.message, 'error')
    setLastLink({ url: res.data.invite_url, email: res.data.email, emailed: res.data.emailed })
    showToast(res.data.emailed ? `Workspace created. Welcome email sent to ${res.data.email}` : 'Workspace created. Email is not connected, so copy the invite link.', 'success')
    setOpenId(null)
    await load()
  }

  async function review(r: SignupRequest, action: 'info' | 'decline') {
    if (action === 'info' && !note.trim()) return showToast('Write what you need to know', 'error')
    setBusy(true)
    const res = await reviewSignup(r.id, action, note)
    setBusy(false)
    if (!res.ok) return showToast(res.message, 'error')
    showToast(action === 'info' ? 'Marked as info requested' : 'Request declined', 'success')
    setOpenId(null)
    await load()
  }

  async function reissue(c: PlatformCompany) {
    setBusy(true)
    const res = await reissueInvite(c.tenant_id)
    setBusy(false)
    if (!res.ok) return showToast(res.message, 'error')
    setLastLink({ url: res.data.invite_url, email: res.data.email, emailed: res.data.emailed })
    showToast('New setup link made. Older links stop working.', 'success')
  }

  async function toggle(c: PlatformCompany) {
    const next = c.status === 'suspended' ? 'active' : 'suspended'
    setBusy(true)
    const res = await setCompanyStatus(c.tenant_id, next)
    setBusy(false)
    if (!res.ok) return showToast(res.message, 'error')
    showToast(next === 'suspended' ? `${c.name} suspended` : `${c.name} active again`, 'success')
    await load()
  }

  if (!isPlatform) {
    return (
      <div style={pageStyle}>
        <h1 style={pageTitleStyle}>Tenant requests</h1>
        <p style={pageSubtitleStyle}>Only Red Reach platform admins can open this page.</p>
      </div>
    )
  }

  return (
    <div style={pageStyle}>
      <h1 style={pageTitleStyle}>Tenant requests</h1>
      <p style={pageSubtitleStyle}>Companies asking for a HighMast workspace. Approve to create an isolated workspace and send a single-use setup link (valid 7 days).</p>

      {loadError ? <p style={{ color: colors.danger }}>{loadError}</p> : null}

      {lastLink ? (
        <div style={{ ...cardStyle, marginBottom: 16, display: 'grid', gap: 8 }}>
          <strong>Setup link for {lastLink.email}</strong>
          <span style={{ color: colors.muted, fontSize: 13 }}>{lastLink.emailed ? 'Emailed. You can also copy it below.' : 'Not emailed (Zoho Mail is not connected). Copy it and send it yourself.'}</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} readOnly value={lastLink.url} onFocus={(e) => e.target.select()} />
            <button type="button" style={buttonPrimaryStyle} onClick={() => void copy(lastLink.url)}><Copy size={14} /> Copy invite link</button>
          </div>
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {FILTERS.map((f) => (
          <button key={f} type="button" style={filter === f ? buttonPrimaryStyle : buttonSecondaryStyle} onClick={() => setFilter(f)}>
            {f === 'all' ? `All (${rows.length})` : `${STATUS_LABEL[f]} (${counts[f] || 0})`}
          </button>
        ))}
        <button type="button" style={buttonSecondaryStyle} onClick={() => void load()} aria-label="Refresh"><RefreshCw size={14} /></button>
      </div>

      <div style={{ display: 'grid', gap: 10, marginBottom: 28 }}>
        {shown.length === 0 ? <p style={{ color: colors.muted }}>Nothing here.</p> : null}
        {shown.map((r) => (
          <div key={r.id} style={cardStyle}>
            <button type="button" onClick={() => open(r)} style={{ all: 'unset', cursor: 'pointer', display: 'grid', gap: 4, width: '100%' }}>
              <strong>{r.company_name}</strong>
              <span style={{ color: colors.muted, fontSize: 13 }}>
                {industryLabel(r.industry)} · {r.team_size} people · {r.country} · {r.currency} · {STATUS_LABEL[r.status]} · {date(r.created_at)}
              </span>
              <span style={{ fontSize: 13 }}>{r.contact_name} · {r.work_email}{r.phone ? ` · ${r.phone}` : ''}</span>
            </button>
            {openId === r.id ? (
              <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                {r.current_tools ? <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}><strong>Current tools:</strong> {r.current_tools}</p> : null}
                {r.review_note ? <p style={{ margin: 0, color: colors.muted }}>Last note: {r.review_note}</p> : null}
                {r.status === 'approved' ? (
                  <p style={{ margin: 0, color: colors.muted }}>Approved by {r.reviewed_by || 'a platform admin'} on {date(r.reviewed_at || '')}.</p>
                ) : (
                  <>
                    <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                      Industry preset for the new workspace
                      <select style={selectStyle} value={preset} onChange={(e) => setPreset(e.target.value)}>
                        {INDUSTRY_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    </label>
                    <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                      Note to the contact (for Request more info or Decline)
                      <textarea style={{ ...inputStyle, minHeight: 72 }} value={note} onChange={(e) => setNote(e.target.value)} />
                    </label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void approve(r)}><Check size={14} /> Approve and provision</button>
                      <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void review(r, 'info')}><MessageSquare size={14} /> Request more info</button>
                      {r.status !== 'declined' ? (
                        <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void review(r, 'decline')}><X size={14} /> Decline</button>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <h2 style={sectionTitleStyle}><Building2 size={16} /> Active companies</h2>
      <div style={tableWrapStyle}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thStyle}>Company</th>
              <th style={thStyle}>Preset</th>
              <th style={thStyle}>Users</th>
              <th style={thStyle}>Created</th>
              <th style={thStyle}>Status</th>
              <th style={thStyle} />
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.tenant_id}>
                <td style={tdStyle}>{c.name}{c.is_platform_admin ? ' (platform)' : ''}</td>
                <td style={tdStyle}>{c.industry_preset ? industryLabel(c.industry_preset) : ''}</td>
                <td style={tdStyle}>{c.user_count}</td>
                <td style={tdStyle}>{date(c.created_at)}</td>
                <td style={tdStyle}>{c.status === 'suspended' ? 'Suspended' : c.setup_done ? 'Active' : 'Invited'}</td>
                <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                  {!c.is_platform_admin && !c.setup_done ? (
                    <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void reissue(c)}>New setup link</button>
                  ) : null}{' '}
                  {!c.is_platform_admin ? (
                    <button type="button" style={buttonSecondaryStyle} disabled={busy} onClick={() => void toggle(c)}>{c.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
