import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Send, ShieldCheck } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import { Notice, Section, StatusTag, smallBtn } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { invokeFn } from '../../lib/phase4/invoke'
import { buttonDangerStyle, buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

type Bot = {
  id: string
  bot_username: string
  token_last4: string
  is_active: boolean
  webhook_registered_at: string | null
  last_test_status: 'untested' | 'ok' | 'failed'
  last_test_message: string
}

/**
 * Settings, Integrations, Telegram (Phase 4D): the company's own Telegram bot.
 * The token goes once to integration-manage, which seals it; this page only
 * sees the last four characters.
 */
export default function TelegramSettingsPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const [bot, setBot] = useState<Bot | null>(null)
  const [token, setToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await invokeFn<{ bot: Bot | null }>('integration-manage', { action: 'telegram_get' })
      setBot(r.bot)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (userRole === 'admin') void load()
    else setLoading(false)
  }, [load, userRole])

  if (userRole !== 'admin') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <PageHeader title="Telegram" />
        <Notice>Only an admin can connect the Telegram bot.</Notice>
      </div>
    )
  }

  async function run(action: string, body: Record<string, unknown> = {}, done?: string) {
    setBusy(action)
    try {
      const r = await invokeFn<{ bot?: Bot | null; ok?: boolean; message?: string }>('integration-manage', { action, ...body })
      if (action === 'telegram_disconnect') setBot(null)
      else if (r.bot !== undefined) setBot(r.bot)
      if (action === 'telegram_save') setToken('')
      const failed = r.ok === false
      showToast(r.message ? (failed ? `Failed: ${r.message}` : r.message) : done || 'Done.', failed ? 'error' : 'success')
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const status = !bot ? null : !bot.webhook_registered_at ? 'register' : bot.last_test_status === 'failed' ? 'failed' : 'ok'
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="Telegram" subtitle="A company Telegram bot for quotes, receipts, meeting notes, the morning briefing and approvals." />
      <p style={{ margin: 0, fontSize: 14 }}>
        <Link to="/settings/integrations">Back to Integrations</Link>
      </p>
      <div style={{ ...cardStyle, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ShieldCheck size={22} aria-hidden style={{ flexShrink: 0, color: 'var(--primary-text)' }} />
        <div style={{ fontSize: 14, lineHeight: 1.55 }}>
          The bot token is encrypted on the server and never shown again. Telegram must present a secret with every message. Only team members who linked
          their account (My Space, Connect Telegram) can use the bot, with their own access. The bot drafts; people confirm with a button. Nothing is sent to
          clients.
        </div>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Section title={loading ? 'Loading' : bot ? 'Company bot' : 'Connect a bot'}>
        {bot ? (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBlockEnd: 12 }}>
            <Send size={18} aria-hidden />
            <strong>@{bot.bot_username}</strong>
            <StatusTag
              status={status === 'ok' ? 'approved' : status === 'failed' ? 'rejected' : 'pending'}
              label={status === 'ok' ? 'Connected' : status === 'failed' ? 'Needs attention' : 'Webhook not registered'}
            />
            <span style={{ color: colors.muted, fontSize: 13 }}>
              Token ending {bot.token_last4}
              {bot.last_test_message ? ` · ${bot.last_test_message}` : ''}
            </span>
          </div>
        ) : (
          <ol style={{ margin: '0 0 12px', paddingInlineStart: 20, fontSize: 14, display: 'grid', gap: 4 }}>
            <li>In Telegram, open @BotFather, send /newbot and follow the steps.</li>
            <li>Paste the token BotFather gives you below and press Save.</li>
            <li>Press Test and register webhook.</li>
          </ol>
        )}
        <div style={{ display: 'grid', gap: 12, maxInlineSize: 640 }}>
          <label style={labelStyle}>
            {bot ? 'New bot token (to rotate it)' : 'Bot token'}
            <input style={inputStyle} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AA..." />
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={buttonPrimaryStyle} disabled={!token || Boolean(busy)} onClick={() => void run('telegram_save', { bot_token: token }, 'Saved. Now press Test and register webhook.')}>
              {busy === 'telegram_save' ? 'Saving' : 'Save'}
            </button>
            {bot ? (
              <>
                <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void run('telegram_register')}>
                  {busy === 'telegram_register' ? 'Registering' : 'Test and register webhook'}
                </button>
                <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void run('telegram_test')}>
                  {busy === 'telegram_test' ? 'Testing' : 'Test connection'}
                </button>
                <button
                  type="button"
                  style={{ ...buttonDangerStyle, padding: '6px 12px', fontSize: 13 }}
                  disabled={Boolean(busy)}
                  onClick={() => {
                    if (window.confirm('Disconnect the bot? Its token is deleted and every linked team member is unlinked.')) void run('telegram_disconnect', {}, 'Telegram disconnected.')
                  }}
                >
                  Disconnect
                </button>
              </>
            ) : null}
          </div>
        </div>
      </Section>
    </div>
  )
}
