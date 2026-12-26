import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import WhatsAppPanel, { AccountChip } from '../../components/whatsapp/WhatsAppPanel'
import { Notice, StatusTag, segment, segmentTrack } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { listVisibleWaAccounts, listWaConversations, waAccountName, type WaAccount, type WaConversation } from '../../lib/phase4/whatsappStore'
import { cardStyle, colors } from '../../lib/uiStyles'

type Filter = 'all' | 'mine' | 'company' | `acc:${string}`
const FILTER_KEY = 'highmast.whatsapp.inbox.filter'

function savedFilter(userId: string | null): Filter {
  try {
    const v = localStorage.getItem(`${FILTER_KEY}:${userId || 'me'}`) || 'all'
    return (v === 'all' || v === 'mine' || v === 'company' || v.startsWith('acc:') ? v : 'all') as Filter
  } catch {
    return 'all'
  }
}

/** Shared WhatsApp inbox: every conversation on the numbers this person may read, newest first. */
export default function WhatsAppInboxPage() {
  const { appUserId } = useAuth()
  const [rows, setRows] = useState<WaConversation[]>([])
  const [accounts, setAccounts] = useState<WaAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<WaConversation | null>(null)
  const [filter, setFilterState] = useState<Filter>(() => savedFilter(appUserId))

  const setFilter = (f: Filter) => {
    setFilterState(f)
    try {
      // Only the pill choice is remembered here; nothing secret.
      localStorage.setItem(`${FILTER_KEY}:${appUserId || 'me'}`, f)
    } catch {
      // private mode: the choice just is not remembered
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [conv, acc] = await Promise.all([listWaConversations(), listVisibleWaAccounts()])
      setRows(conv)
      setAccounts(acc)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const mineIds = useMemo(() => new Set(accounts.filter((a) => a.scope === 'user' && a.owner_user_id === appUserId).map((a) => a.id)), [accounts, appUserId])
  const hasCompany = accounts.some((a) => a.scope === 'company')

  // Pills the person can actually use; one per number only when there are several.
  const pills: { key: Filter; label: string }[] = [{ key: 'all', label: 'All numbers' }]
  if (mineIds.size) pills.push({ key: 'mine', label: 'My number' })
  if (hasCompany) pills.push({ key: 'company', label: 'Company numbers' })
  if (accounts.length > 1) for (const a of accounts) pills.push({ key: `acc:${a.id}`, label: waAccountName(a) })
  const active: Filter = pills.some((p) => p.key === filter) ? filter : 'all'

  const shown = rows.filter((c) => {
    if (active === 'all') return true
    if (active === 'mine') return Boolean(c.accountId && mineIds.has(c.accountId))
    if (active === 'company') return Boolean(c.accountId && byId.get(c.accountId)?.scope === 'company')
    return c.accountId === active.slice(4)
  })

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="WhatsApp inbox" subtitle="Client conversations on your WhatsApp Business numbers. Replies go out only when someone presses Send." />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {pills.length > 1 ? (
        <div role="group" aria-label="Which numbers" style={segmentTrack}>
          {pills.map((p) => (
            <button key={p.key} type="button" aria-pressed={active === p.key} style={segment(active === p.key)} onClick={() => setFilter(p.key)}>
              {p.label}
            </button>
          ))}
        </div>
      ) : null}
      {!loading && !rows.length ? (
        <Notice>
          No conversations yet. Connect a number in <Link to="/settings/whatsapp">Settings, WhatsApp</Link>: an admin connects company numbers, and you can
          connect your own WhatsApp Business number there.
        </Notice>
      ) : null}
      {!loading && rows.length && !shown.length ? <Notice>No conversations on these numbers yet.</Notice> : null}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', alignItems: 'start' }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }} aria-label="Conversations">
          {shown.map((c) => {
            const account = c.accountId ? byId.get(c.accountId) : undefined
            return (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => setOpen(c)}
                  aria-current={open?.key === c.key ? 'true' : undefined}
                  style={{
                    ...cardStyle,
                    inlineSize: '100%',
                    textAlign: 'start',
                    display: 'grid',
                    gap: 4,
                    padding: 14,
                    cursor: 'pointer',
                    outline: open?.key === c.key ? '2px solid var(--primary)' : undefined,
                  }}
                >
                  <span style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                    <strong>{c.name}</strong>
                    {c.unanswered ? <StatusTag status="pending" label="Waiting for reply" /> : null}
                  </span>
                  <span style={{ color: colors.muted, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.last.revoked_at ? 'Deleted on WhatsApp' : c.last.body_text}
                  </span>
                  <span style={{ color: colors.muted, fontSize: 12, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {account ? <AccountChip account={account} me={appUserId} /> : null}
                    <span>
                      {c.phone ? `+${c.phone}` : c.contactUserId} · {new Date(c.last.created_at).toLocaleString('en-GB')}
                    </span>
                    {c.clientId ? (
                      <Link to={`/clients/${c.clientId}?tab=timeline`} onClick={(e) => e.stopPropagation()}>
                        Client page
                      </Link>
                    ) : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {open ? (
          <div style={{ ...cardStyle, padding: 16 }}>
            <WhatsAppPanel
              key={open.key}
              clientId={open.clientId}
              phone={open.clientId ? undefined : open.phone || undefined}
              contactUserId={open.clientId || open.phone ? undefined : open.contactUserId}
              accountId={open.accountId}
              name={open.name}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
