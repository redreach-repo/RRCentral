import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, CheckCheck, Clock, MessageCircle, Sparkles, TriangleAlert } from 'lucide-react'
import { Notice, smallBtn } from '../myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { askCopilot } from '../../lib/phase4/copilotStore'
import { inServiceWindow, toWaNumber, WA_MAX_TEXT, type WaStatus } from '../../lib/phase4/whatsappCloud'
import { db } from '../../lib/db'
import { listVisibleWaAccounts, listWaMessages, sendWhatsApp, waAccountName, type WaAccount, type WaMessage } from '../../lib/phase4/whatsappStore'
import { buttonPrimaryStyle, colors, inputStyle, labelStyle, selectStyle } from '../../lib/uiStyles'

const TICK: Record<WaStatus, { icon: typeof Check; label: string }> = {
  queued: { icon: Clock, label: 'Queued' },
  sent: { icon: Check, label: 'Sent' },
  delivered: { icon: CheckCheck, label: 'Delivered' },
  read: { icon: CheckCheck, label: 'Read' },
  failed: { icon: TriangleAlert, label: 'Failed' },
}

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Small chip naming a business number: its label or phone, and Company or the owner. */
export function AccountChip({ account, me }: { account: Pick<WaAccount, 'label' | 'verified_name' | 'display_phone' | 'phone_number_id' | 'scope' | 'owner_user_id'> & { owner_name?: string }; me: string | null }) {
  const who = account.scope === 'company' ? 'Company' : account.owner_user_id === me ? 'My number' : account.owner_name || 'Personal'
  return (
    <span style={{ fontSize: 11, padding: '1px 8px', borderRadius: 999, border: '1px solid var(--border)', color: colors.muted, whiteSpace: 'nowrap' }}>
      {waAccountName(account)} · {who}
    </span>
  )
}

/**
 * WhatsApp conversation for one client (or one phone number), with a reply box.
 * "Draft reply with AI" only fills the box. Sending always needs Send, then
 * Confirm send: nothing goes out on its own. With several business numbers the
 * reply goes out from the thread's own number unless the person picks another
 * one they may send from; the server checks that again.
 */
export default function WhatsAppPanel({
  clientId,
  phone,
  contactUserId,
  defaultPhone,
  name,
  accountId,
}: {
  clientId?: string | null
  phone?: string
  contactUserId?: string
  defaultPhone?: string
  name?: string
  /** Show and reply on this business number only (inbox threads). */
  accountId?: string | null
}) {
  const { userRole, appUserId } = useAuth()
  const { showToast } = useToast()
  const [rows, setRows] = useState<WaMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [template, setTemplate] = useState('')
  const [language, setLanguage] = useState('en')
  const [to, setTo] = useState(phone || defaultPhone || '')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState('')
  const [accounts, setAccounts] = useState<WaAccount[]>([])
  const [sendable, setSendable] = useState<string[]>([])
  const [from, setFrom] = useState<string>(accountId || '')
  const canSend = userRole !== 'viewer'

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const filter = clientId ? { clientId } : phone ? { phone: toWaNumber(phone) } : { contactUserId: contactUserId || '' }
      setRows(await listWaMessages({ ...filter, accountId: accountId || undefined }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [clientId, phone, contactUserId, accountId])

  useEffect(() => {
    void load()
  }, [load])

  // The numbers this person may read, and of those, the ones they may send from (checked by the database).
  useEffect(() => {
    if (!canSend) return
    let live = true
    void (async () => {
      const list = (await listVisibleWaAccounts()).filter((a) => a.is_active && a.status !== 'disconnected' && a.status !== 'offboarded')
      const ok: string[] = []
      for (const a of list) {
        const { data } = await db.rpc('rr_wa_can_use_account', { p_account: a.id })
        if (data === true) ok.push(a.id)
      }
      if (!live) return
      setAccounts(list)
      setSendable(ok)
    })()
    return () => {
      live = false
    }
  }, [canSend])

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const threadAccount = useMemo(() => [...rows].reverse().find((m) => m.account_id)?.account_id || '', [rows])
  // Replies go out from the thread's own number by default.
  useEffect(() => {
    if (from && sendable.includes(from)) return
    const pick = (accountId && sendable.includes(accountId) && accountId) || (threadAccount && sendable.includes(threadAccount) && threadAccount) || (sendable.length === 1 ? sendable[0] : '')
    if (pick !== from) setFrom(pick)
  }, [accountId, threadAccount, sendable, from])
  const fromAccount = from ? byId.get(from) : undefined
  const showChips = new Set(rows.map((m) => m.account_id).filter(Boolean)).size > 1

  const lastInbound = useMemo(
    () => [...rows].reverse().find((m) => m.direction === 'inbound' && (!from || !m.account_id || m.account_id === from)) || null,
    [rows, from],
  )
  useEffect(() => {
    if (!to && (lastInbound?.contact_phone || rows[0]?.contact_phone)) setTo(lastInbound?.contact_phone || rows[0]?.contact_phone || '')
  }, [lastInbound, rows, to])
  const open = inServiceWindow(lastInbound?.created_at, new Date().toISOString())

  async function draft() {
    setBusy('draft')
    try {
      const convo = rows.slice(-8).map((m) => `${m.direction === 'inbound' ? 'Client' : 'Us'}: ${m.body_text}`).join('\n')
      const r = await askCopilot({ workflow: 'draft', draft_kind: 'whatsapp', client_id: clientId || undefined, question: `Draft a short, polite WhatsApp reply to this conversation.\n${convo}` })
      setText(r.text.slice(0, WA_MAX_TEXT))
      setConfirming(false)
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function send() {
    setBusy('send')
    try {
      await sendWhatsApp(
        open
          ? { account_id: from || undefined, client_id: clientId, to, kind: 'text', text }
          : { account_id: from || undefined, client_id: clientId, to, kind: 'template', template: template.trim(), language: language.trim() || 'en', params: text.trim() ? [text.trim()] : [] },
      )
      showToast('Sent on WhatsApp.', 'success')
      setText('')
      setConfirming(false)
      await load()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const ready = open ? text.trim().length > 0 : /^[a-z0-9_]+$/.test(template.trim())
  return (
    <section aria-label="WhatsApp" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <MessageCircle size={18} aria-hidden />
        <strong>WhatsApp{name ? ` with ${name}` : ''}</strong>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div
        role="log"
        aria-live="polite"
        style={{ display: 'grid', gap: 6, maxBlockSize: 360, overflowY: 'auto', padding: 8, borderRadius: 12, background: 'var(--surface-sunken)' }}
      >
        {loading ? <span style={{ color: colors.muted, fontSize: 13 }}>Loading</span> : null}
        {!loading && !rows.length ? <span style={{ color: colors.muted, fontSize: 13 }}>No WhatsApp messages yet.</span> : null}
        {rows.map((m) => {
          const mine = m.direction === 'outbound'
          const Tick = TICK[m.status].icon
          const acc = m.account_id ? byId.get(m.account_id) : undefined
          return (
            <div
              key={m.id}
              style={{
                justifySelf: mine ? 'end' : 'start',
                maxInlineSize: '85%',
                padding: '8px 12px',
                borderRadius: 14,
                background: mine ? 'var(--accent-soft)' : 'var(--card)',
                border: '1px solid var(--border)',
                fontSize: 14,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              <span style={m.revoked_at ? { textDecoration: 'line-through', color: colors.muted } : undefined}>
                {m.body_text || (m.media_type === 'media_placeholder' ? '[media]' : m.media_type ? `[${m.media_type}]` : '')}
              </span>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', marginBlockStart: 4, fontSize: 11, color: colors.muted }}>
                {showChips && acc ? <AccountChip account={acc} me={appUserId} /> : null}
                {m.channel === 'wa_me' ? <span>via wa.me</span> : null}
                {m.source === 'business_app' ? <span>Sent from WhatsApp Business app</span> : null}
                {m.edited_at ? <span title={m.original_body_text ? `Before: ${m.original_body_text}` : undefined}>Edited</span> : null}
                {m.revoked_at ? <em>Deleted on WhatsApp</em> : null}
                {m.doc_ref ? <span>{m.doc_ref}</span> : null}
                <span>{when(m.created_at)}</span>
                {mine && m.channel === 'cloud_api' && (m.source || 'cloud_api') === 'cloud_api' ? (
                  <span title={TICK[m.status].label} aria-label={TICK[m.status].label} style={{ display: 'inline-flex', color: m.status === 'read' ? 'var(--primary-text)' : undefined }}>
                    <Tick size={13} aria-hidden />
                  </span>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      {canSend ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {sendable.length > 1 ? (
            <label style={labelStyle}>
              Sending from
              <select style={selectStyle} value={from} onChange={(e) => setFrom(e.target.value)}>
                {!from ? <option value="">Choose a number</option> : null}
                {sendable.map((id) => {
                  const a = byId.get(id)
                  return a ? (
                    <option key={id} value={id}>
                      {waAccountName(a)} ({a.scope === 'company' ? 'Company' : a.owner_user_id === appUserId ? 'My number' : 'Personal'})
                    </option>
                  ) : null
                })}
              </select>
            </label>
          ) : fromAccount ? (
            <span style={{ fontSize: 13, color: colors.muted }}>Sending from {waAccountName(fromAccount)}</span>
          ) : null}
          {!phone && !to && contactUserId ? (
            <Notice tone="warn">This contact uses a WhatsApp username, so there is no phone number to reply to from here. Reply from the WhatsApp Business app.</Notice>
          ) : null}
          {!phone ? (
            <label style={labelStyle}>
              To (WhatsApp number)
              <input style={inputStyle} inputMode="tel" value={to} onChange={(e) => setTo(e.target.value)} placeholder="+971 50 123 4567" />
            </label>
          ) : null}
          {!open ? (
            <Notice tone="warn">
              More than 24 hours since the client last wrote, so WhatsApp only allows an approved template. Enter its name; the text below fills its first
              variable.
            </Notice>
          ) : null}
          {!open ? (
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
              <label style={labelStyle}>
                Template name
                <input style={inputStyle} value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="quote_follow_up" />
              </label>
              <label style={labelStyle}>
                Language
                <input style={inputStyle} value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="en" />
              </label>
            </div>
          ) : null}
          <label style={labelStyle}>
            {open ? 'Reply' : 'Template text (optional)'}
            <textarea
              style={{ ...inputStyle, minBlockSize: 84, resize: 'vertical' }}
              value={text}
              maxLength={WA_MAX_TEXT}
              onChange={(e) => {
                setText(e.target.value)
                setConfirming(false)
              }}
            />
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void draft()}>
              <Sparkles size={14} aria-hidden /> {busy === 'draft' ? 'Drafting' : 'Draft reply with AI'}
            </button>
            {!confirming ? (
              <button type="button" style={buttonPrimaryStyle} disabled={!ready || !to || (sendable.length > 1 && !from) || Boolean(busy)} onClick={() => setConfirming(true)}>
                Send
              </button>
            ) : (
              <>
                <span style={{ fontSize: 13 }}>Send this to {to}{fromAccount ? ` from ${waAccountName(fromAccount)}` : ''}?</span>
                <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy)} onClick={() => void send()}>
                  {busy === 'send' ? 'Sending' : 'Confirm send'}
                </button>
                <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </section>
  )
}
