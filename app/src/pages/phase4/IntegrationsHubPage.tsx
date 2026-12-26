import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, CreditCard, FileCode2, Landmark, MessageCircle, Send, Webhook, type LucideIcon } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import { Notice, StatusTag } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { invokeFn } from '../../lib/phase4/invoke'
import { INTEGRATION_CARDS, STATUS_LABEL, statusOf, type IntegrationId } from '../../lib/phase4/onboarding'
import { cardStyle, colors } from '../../lib/uiStyles'

const ICON: Record<IntegrationId, LucideIcon> = {
  ai: Bot,
  whatsapp: MessageCircle,
  telegram: Send,
  tax: Landmark,
  einvoicing: FileCode2,
  payments: CreditCard,
  webhooks: Webhook,
}
const TONE = { connected: 'approved', needs_attention: 'rejected', not_configured: 'draft' } as const

/** Settings, Integrations (Phase 4E): every connection in one place, with its status. */
export default function IntegrationsHubPage() {
  const { userRole } = useAuth()
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    invokeFn<{ status: Record<string, string> }>('integration-manage', { action: 'status' })
      .then((r) => {
        if (live) setStatuses(r.status || {})
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      live = false
    }
  }, [])

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="Integrations" subtitle="Connect AI, chat, tax and payments. Keys and tokens are encrypted on the server and never shown again." />
      {error ? <Notice tone="warn">Status could not be loaded: {error}</Notice> : null}
      {userRole !== 'admin' ? <Notice>Only an admin can change integrations. You can see their status here.</Notice> : null}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))' }}>
        {INTEGRATION_CARDS.map((c) => {
          const Icon = ICON[c.id]
          const st = statusOf(c, statuses)
          return (
            <article key={c.id} style={{ ...cardStyle, display: 'grid', gap: 10, alignContent: 'start' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <span
                  aria-hidden
                  style={{ inlineSize: 40, blockSize: 40, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-text)', flexShrink: 0 }}
                >
                  <Icon size={20} />
                </span>
                <div style={{ display: 'grid', gap: 2, minInlineSize: 0 }}>
                  <strong>{c.title}</strong>
                  <StatusTag status={TONE[st]} label={STATUS_LABEL[st]} />
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 14, color: colors.muted, lineHeight: 1.5 }}>{c.description}</p>
              <Link to={c.href} style={{ fontSize: 14, fontWeight: 600 }}>
                {st === 'connected' ? 'Manage' : st === 'needs_attention' ? 'Fix' : 'Set up'}
              </Link>
            </article>
          )
        })}
      </div>
    </div>
  )
}
