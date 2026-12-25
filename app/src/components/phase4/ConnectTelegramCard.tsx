import { useCallback, useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { Notice, Section, StatusTag, meta, smallBtn } from '../myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { db } from '../../lib/db'
import { isSupabaseConfigured } from '../../lib/supabaseConfig'
import { buttonPrimaryStyle } from '../../lib/uiStyles'

type Link = { id: string; telegram_username: string; linked_at: string }
type Code = { code: string; expires_at: string; bot_username: string }

/**
 * My Space, Connect Telegram (Phase 4D). Makes a 6-digit code that lasts 10
 * minutes; sending /start <code> to the company bot links this account. The bot
 * then acts as you, with your own access, and only drafts until you press a button.
 */
export default function ConnectTelegramCard() {
  const { appUserId } = useAuth()
  const { showToast } = useToast()
  const [link, setLink] = useState<Link | null>(null)
  const [code, setCode] = useState<Code | null>(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)

  const load = useCallback(async () => {
    if (!isSupabaseConfigured() || !appUserId) return
    const { data, error } = await db.from('telegram_user_links').select('id, telegram_username, linked_at').eq('user_id', appUserId).maybeSingle()
    if (!error) {
      setLink((data as Link | null) || null)
      setReady(true)
    }
  }, [appUserId])

  useEffect(() => {
    void load()
  }, [load])

  if (!ready) return null

  async function makeCode() {
    setBusy(true)
    try {
      const { data, error } = await db.rpc('rr_telegram_pair_code')
      if (error) throw error
      const row = (Array.isArray(data) ? data[0] : data) as Code
      setCode(row)
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function unlink() {
    if (!link || !window.confirm('Disconnect Telegram? The bot will stop working for you until you connect again.')) return
    setBusy(true)
    try {
      const { error } = await db.from('telegram_user_links').delete().eq('id', link.id)
      if (error) throw error
      setLink(null)
      showToast('Telegram disconnected.', 'success')
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const deepLink = code?.bot_username ? `https://t.me/${code.bot_username}?start=${code.code}` : ''
  return (
    <Section title="Connect Telegram">
      {link ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusTag status="approved" label="Connected" />
          <span style={meta}>
            {link.telegram_username ? `@${link.telegram_username}, ` : ''}since {new Date(link.linked_at).toLocaleDateString('en-GB')}
          </span>
          <button type="button" style={smallBtn} disabled={busy} onClick={() => void unlink()}>
            Disconnect
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ margin: 0, fontSize: 14 }}>
            Send quotes, receipts and meeting notes from Telegram, get your morning briefing, and (managers) approve leave and claims. The bot uses your own
            access and only makes drafts until you press a button.
          </p>
          {code ? (
            <Notice>
              Your code is <strong style={{ fontSize: 18, letterSpacing: 2 }}>{code.code}</strong>, valid until{' '}
              {new Date(code.expires_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.{' '}
              {deepLink ? (
                <>
                  Open{' '}
                  <a href={deepLink} target="_blank" rel="noopener noreferrer">
                    @{code.bot_username}
                  </a>{' '}
                  and press Start, or send <code>/start {code.code}</code>.
                </>
              ) : (
                <>An admin has not connected the company bot yet (Settings, Telegram). Send <code>/start {code.code}</code> to it once they have.</>
              )}
            </Notice>
          ) : null}
          <div>
            <button type="button" style={buttonPrimaryStyle} disabled={busy} onClick={() => void makeCode()}>
              <Send size={14} aria-hidden /> {code ? 'New code' : 'Connect Telegram'}
            </button>
          </div>
        </div>
      )}
    </Section>
  )
}
