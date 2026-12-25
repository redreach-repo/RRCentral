import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import WhatsAppPanel from '../../components/whatsapp/WhatsAppPanel'
import { Notice, StatusTag } from '../../components/myspace/shared'
import { listWaConversations, type WaConversation } from '../../lib/phase4/whatsappStore'
import { cardStyle, colors } from '../../lib/uiStyles'

/** Shared WhatsApp inbox (Phase 4C): every conversation for the team, newest first. */
export default function WhatsAppInboxPage() {
  const [rows, setRows] = useState<WaConversation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<WaConversation | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRows(await listWaConversations())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="WhatsApp inbox" subtitle="Client conversations on your WhatsApp Business number. Replies go out only when someone presses Send." />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!loading && !rows.length ? (
        <Notice>
          No conversations yet. An admin connects the number in <Link to="/settings/whatsapp">Settings, WhatsApp</Link>.
        </Notice>
      ) : null}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', alignItems: 'start' }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }} aria-label="Conversations">
          {rows.map((c) => (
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
                <span style={{ color: colors.muted, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.last.body_text}</span>
                <span style={{ color: colors.muted, fontSize: 12 }}>
                  +{c.phone} · {new Date(c.last.created_at).toLocaleString('en-GB')}
                  {c.clientId ? (
                    <>
                      {' · '}
                      <Link to={`/clients/${c.clientId}?tab=timeline`} onClick={(e) => e.stopPropagation()}>
                        Client page
                      </Link>
                    </>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {open ? (
          <div style={{ ...cardStyle, padding: 16 }}>
            <WhatsAppPanel key={open.key} clientId={open.clientId} phone={open.clientId ? undefined : open.phone} name={open.name} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
