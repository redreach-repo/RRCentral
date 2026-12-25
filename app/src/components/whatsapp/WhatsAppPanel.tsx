import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, CheckCheck, Clock, MessageCircle, Sparkles, TriangleAlert } from 'lucide-react'
import { Notice, smallBtn } from '../myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { askCopilot } from '../../lib/phase4/copilotStore'
import { inServiceWindow, toWaNumber, WA_MAX_TEXT, type WaStatus } from '../../lib/phase4/whatsappCloud'
import { listWaMessages, sendWhatsApp, type WaMessage } from '../../lib/phase4/whatsappStore'
import { buttonPrimaryStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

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

/**
 * WhatsApp conversation for one client (or one phone number), with a reply box.
 * "Draft reply with AI" only fills the box. Sending always needs Send, then
 * Confirm send: nothing goes out on its own.
 */
export default function WhatsAppPanel({ clientId, phone, defaultPhone, name }: { clientId?: string | null; phone?: string; defaultPhone?: string; name?: string }) {
  const { userRole } = useAuth()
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
  const canSend = userRole !== 'viewer'

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRows(await listWaMessages(clientId ? { clientId } : { phone: phone ? toWaNumber(phone) : '' }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [clientId, phone])

  useEffect(() => {
    void load()
  }, [load])

  const lastInbound = useMemo(() => [...rows].reverse().find((m) => m.direction === 'inbound') || null, [rows])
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
          ? { client_id: clientId, to, kind: 'text', text }
          : { client_id: clientId, to, kind: 'template', template: template.trim(), language: language.trim() || 'en', params: text.trim() ? [text.trim()] : [] },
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
              {m.body_text || (m.media_type ? `[${m.media_type}]` : '')}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end', marginBlockStart: 4, fontSize: 11, color: colors.muted }}>
                {m.channel === 'wa_me' ? <span>via wa.me</span> : null}
                {m.doc_ref ? <span>{m.doc_ref}</span> : null}
                <span>{when(m.created_at)}</span>
                {mine && m.channel === 'cloud_api' ? (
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
              <button type="button" style={buttonPrimaryStyle} disabled={!ready || !to || Boolean(busy)} onClick={() => setConfirming(true)}>
                Send
              </button>
            ) : (
              <>
                <span style={{ fontSize: 13 }}>Send this to {to}?</span>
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
