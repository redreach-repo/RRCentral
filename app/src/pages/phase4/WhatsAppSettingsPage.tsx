import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, MessageCircle, ShieldCheck } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import ConnectWhatsAppButton from '../../components/whatsapp/ConnectWhatsAppButton'
import { embeddedSignupConfigured } from '../../lib/phase4/metaSignupConfig'
import { Notice, Section, StatusTag, smallBtn } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import {
  disconnectWa,
  disconnectWaAccount,
  getWaConfig,
  listWaAccounts,
  retryWaSync,
  saveWaConfig,
  setWaMembers,
  testWaAccount,
  testWaConfig,
  updateWaAccount,
  waAccountName,
  type WaAccount,
  type WaAccountsReply,
  type WaConfig,
} from '../../lib/phase4/whatsappStore'
import { buttonDangerStyle, buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

/** Meta's public test number, for trying the manual form before App Review finishes. */
const META_TEST_NUMBER = { waba: '1440066341130181', phone: '1428683443668093' }

function when(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function statusTag(a: WaAccount) {
  if (a.status === 'disconnected' || a.status === 'offboarded') return <StatusTag status="canceled" label={a.status === 'offboarded' ? 'Offboarded' : 'Disconnected'} />
  if (!a.is_active) return <StatusTag status="draft" label="Paused" />
  if (a.status === 'needs_attention' || a.last_test_status === 'failed') return <StatusTag status="rejected" label="Needs attention" />
  if (a.last_test_status === 'ok') return <StatusTag status="approved" label="Connected" />
  return <StatusTag status="draft" label="Not tested" />
}

const badge = { fontSize: 12, padding: '2px 8px', borderRadius: 999, border: '1px solid var(--border)', color: colors.muted, whiteSpace: 'nowrap' as const }

/**
 * Settings, WhatsApp: every WhatsApp Business number of this workspace.
 * Company numbers are connected by admins; any member who is not a viewer can
 * connect their own number. Tokens are sealed on the server; this page only
 * ever sees masked metadata.
 */
export default function WhatsAppSettingsPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const isAdmin = userRole === 'admin'
  const [reply, setReply] = useState<WaAccountsReply | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [rename, setRename] = useState<{ id: string; label: string } | null>(null)
  const [membersFor, setMembersFor] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setReply(await listWaAccounts())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (userRole && userRole !== 'viewer') void load()
    else setLoading(false)
  }, [load, userRole])

  const accounts = useMemo(() => reply?.accounts || [], [reply])
  const company = accounts.filter((a) => a.scope === 'company')
  const personal = accounts.filter((a) => a.scope === 'user')

  if (userRole === 'viewer') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <PageHeader title="WhatsApp" />
        <Notice>Viewers cannot connect WhatsApp.</Notice>
      </div>
    )
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const test = (a: WaAccount) =>
    run(`test:${a.id}`, async () => {
      const r = await testWaAccount(a.id)
      showToast(r.ok ? r.message : `Test failed: ${r.message}`, r.ok ? 'success' : 'error')
      await load()
    })

  const disconnect = (a: WaAccount) => {
    if (!window.confirm(`Disconnect ${waAccountName(a)}? The stored token is deleted straight away. Conversations stay.`)) return
    void run(`disc:${a.id}`, async () => {
      const r = await disconnectWaAccount(a.id)
      showToast(r.phone_hint ? `Disconnected. ${r.phone_hint}` : 'Disconnected.', 'success')
      await load()
    })
  }

  const saveLabel = () =>
    rename &&
    run(`rename:${rename.id}`, async () => {
      await updateWaAccount({ account_id: rename.id, label: rename.label })
      setRename(null)
      await load()
    })

  const setPrivacy = (a: WaAccount, adminsRead: boolean) =>
    run(`privacy:${a.id}`, async () => {
      await updateWaAccount({ account_id: a.id, admin_visibility: adminsRead ? 'admins_read' : 'owner_only' })
      await load()
    })

  const retry = (a: WaAccount) =>
    run(`sync:${a.id}`, async () => {
      const r = await retryWaSync(a.id)
      showToast(r.ok ? 'Sync started. Contacts and history arrive over the next minutes.' : r.notes.join(' '), r.ok ? 'success' : 'error')
      await load()
    })

  const connected = (account: WaAccount | undefined, notes: string[]) => {
    showToast(account ? `${waAccountName(account)} is connected.${notes.length ? ` ${notes.join(' ')}` : ''}` : 'Connected.', notes.length ? 'error' : 'success')
    void load()
  }

  const copy = (v: string, what: string) => {
    void navigator.clipboard.writeText(v)
    showToast(`${what} copied.`, 'success')
  }

  function card(a: WaAccount) {
    const mine = a.scope === 'user' && a.owner_user_id === reply?.me
    const canManage = a.scope === 'user' ? mine : isAdmin
    const live = a.status !== 'disconnected' && a.status !== 'offboarded'
    const coex = a.onboarding_type === 'coexistence'
    const deadline = a.sync_deadline_at ? Date.parse(a.sync_deadline_at) : NaN
    const syncMissing = coex && live && (!a.contacts_sync_requested_at || !a.history_sync_requested_at)
    const syncLate = syncMissing && Number.isFinite(deadline) && deadline <= Date.now()
    return (
      <li key={a.id} style={{ ...cardStyle, display: 'grid', gap: 10, padding: 16 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <MessageCircle size={18} aria-hidden />
          <strong>{waAccountName(a)}</strong>
          {a.display_phone && waAccountName(a) !== a.display_phone ? <span style={{ color: colors.muted }}>{a.display_phone}</span> : null}
          {statusTag(a)}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span style={badge}>{a.scope === 'company' ? 'Company' : mine ? 'My number' : `${a.owner_name || 'A colleague'}'s number`}</span>
          <span style={badge}>{a.connection_method === 'embedded_signup' ? 'Embedded Signup' : 'Manual'}</span>
          {coex ? <span style={badge}>Phone app sync</span> : null}
          {a.scope === 'user' ? <span style={badge}>{a.admin_visibility === 'admins_read' ? 'Admins can read' : 'Only the owner reads'}</span> : null}
        </div>
        <div style={{ color: colors.muted, fontSize: 13, display: 'grid', gap: 2 }}>
          <span>
            {a.token_last4 ? `Token ending ${a.token_last4}` : 'No token stored'}
            {a.last_webhook_at ? ` · last message from Meta ${when(a.last_webhook_at)}` : ' · no message from Meta yet'}
          </span>
          {a.last_test_status === 'failed' && a.last_test_message ? <span>{a.last_test_message}</span> : null}
          {!live && a.disconnection_reason ? <span>{a.disconnection_reason}{a.disconnected_at ? ` (${when(a.disconnected_at)})` : ''}</span> : null}
          {coex && live ? (
            <span>
              History sync: {a.history_shared === false ? 'the business chose not to share history' : `${Math.max(0, Math.min(100, a.history_sync_progress || 0))}%`}
              {a.contacts_sync_requested_at ? ' · contacts requested' : ''}
            </span>
          ) : null}
        </div>
        {syncMissing ? (
          <Notice tone="warn">
            {syncLate
              ? 'The phone app sync was not started within 24 hours of connecting, and Meta no longer allows it for this connection.'
              : 'The phone app sync has not started yet. It must start within 24 hours of connecting.'}
          </Notice>
        ) : null}

        {canManage ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {live ? (
              <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void test(a)}>
                {busy === `test:${a.id}` ? 'Testing' : 'Test connection'}
              </button>
            ) : null}
            <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => setRename({ id: a.id, label: a.label })}>
              Rename
            </button>
            {syncMissing && !syncLate ? (
              <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void retry(a)}>
                Start phone app sync
              </button>
            ) : null}
            {a.scope === 'company' && isAdmin ? (
              <button type="button" style={smallBtn} aria-expanded={membersFor === a.id} onClick={() => setMembersFor(membersFor === a.id ? null : a.id)}>
                Who can use this number
              </button>
            ) : null}
            {live ? (
              <button type="button" style={{ ...buttonDangerStyle, padding: '6px 12px', fontSize: 13 }} disabled={Boolean(busy)} onClick={() => disconnect(a)}>
                Disconnect
              </button>
            ) : null}
          </div>
        ) : null}

        {rename?.id === a.id ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ ...labelStyle, flex: '1 1 220px' }}>
              Name shown in HighMast
              <input style={inputStyle} maxLength={80} value={rename.label} onChange={(e) => setRename({ id: a.id, label: e.target.value })} />
            </label>
            <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy)} onClick={() => void saveLabel()}>
              Save
            </button>
            <button type="button" style={smallBtn} onClick={() => setRename(null)}>
              Cancel
            </button>
          </div>
        ) : null}

        {mine ? (
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input
              type="checkbox"
              role="switch"
              checked={a.admin_visibility === 'admins_read'}
              disabled={Boolean(busy)}
              onChange={(e) => void setPrivacy(a, e.target.checked)}
            />
            Let admins read these chats
          </label>
        ) : null}
        {coex && canManage && live ? (
          <span style={{ color: colors.muted, fontSize: 12 }}>
            To stop syncing from the phone: WhatsApp Business app, Settings, Account, Business Platform, Disconnect Account.
          </span>
        ) : null}

        {membersFor === a.id && reply ? <MembersEditor account={a} reply={reply} onSaved={load} /> : null}
      </li>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="WhatsApp" subtitle="Your WhatsApp Business numbers: shared company numbers and each person's own number." />
      <p style={{ margin: 0, fontSize: 14 }}>
        <Link to="/settings/integrations">Back to Integrations</Link>
      </p>
      <div style={{ ...cardStyle, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ShieldCheck size={22} aria-hidden style={{ flexShrink: 0, color: 'var(--primary-text)' }} />
        <div style={{ fontSize: 14, lineHeight: 1.55 }}>
          Tokens are encrypted on the server and never shown again. Messages from Meta are accepted only with a valid signature. Nothing is ever sent
          automatically: replies, including AI drafts, go out only when a person presses Send and confirms. The &quot;Send via WhatsApp&quot; buttons on
          quotes, invoices and sign links work without this (they open WhatsApp on your phone).
        </div>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Section title="Connect a number">
        {embeddedSignupConfigured() && (reply ? reply.embedded_signup_ready : true) ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 14, color: colors.muted }}>
              Sign in with Facebook and pick the WhatsApp Business number. A number you already use in the WhatsApp Business app keeps working on your phone, and
              its chats sync both ways.
            </p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {isAdmin ? <ConnectWhatsAppButton scope="company" label="Connect a company number" onConnected={connected} /> : null}
              <ConnectWhatsAppButton scope="user" label="Connect my WhatsApp Business number" onConnected={connected} />
            </div>
          </div>
        ) : (
          <Notice>Embedded Signup is not configured yet.{isAdmin ? ' Use Advanced / Manual credentials below in the meantime.' : ' Ask an admin.'}</Notice>
        )}
      </Section>

      <Section title={loading ? 'Loading' : 'Connected numbers'}>
        {!loading && !accounts.length ? <Notice>No WhatsApp numbers connected yet.</Notice> : null}
        {company.length ? (
          <>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Company numbers</h3>
            <ul style={{ listStyle: 'none', margin: '0 0 16px', padding: 0, display: 'grid', gap: 10 }}>{company.map(card)}</ul>
          </>
        ) : null}
        {personal.length ? (
          <>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Personal numbers</h3>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>{personal.map(card)}</ul>
          </>
        ) : null}
        {reply?.app_webhook_url ? (
          <p style={{ margin: '12px 0 0', fontSize: 12, color: colors.muted, wordBreak: 'break-all' }}>
            App webhook (set once in the Meta app):{' '}
            <code>{reply.app_webhook_url}</code>{' '}
            <button type="button" style={smallBtn} onClick={() => copy(reply.app_webhook_url, 'Webhook URL')}>
              <Copy size={14} aria-hidden /> Copy
            </button>
          </p>
        ) : null}
      </Section>

      {isAdmin ? <ManualCredentials onChanged={load} /> : null}
    </div>
  )
}

/** Admins choose which people may read and reply on a company number. Nobody chosen: all staff. */
function MembersEditor({ account, reply, onSaved }: { account: WaAccount; reply: WaAccountsReply; onSaved: () => Promise<void> }) {
  const { showToast } = useToast()
  const current = reply.members.filter((m) => m.account_id === account.id)
  const [picked, setPicked] = useState<Record<string, { on: boolean; send: boolean }>>(() =>
    Object.fromEntries(current.map((m) => [m.user_id, { on: true, send: m.can_send }])),
  )
  const [saving, setSaving] = useState(false)
  const chosen = Object.entries(picked).filter(([, v]) => v.on)

  async function save() {
    setSaving(true)
    try {
      await setWaMembers(account.id, chosen.map(([user_id, v]) => ({ user_id, can_send: v.send })))
      showToast(chosen.length ? 'Saved. Only the people chosen use this number.' : 'Saved. All staff can use this number.', 'success')
      await onSaved()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <fieldset style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
      <legend style={{ fontSize: 13, padding: '0 6px' }}>Who can use {waAccountName(account)}</legend>
      <span style={{ color: colors.muted, fontSize: 13 }}>Nobody ticked means every staff member can read and reply. Admins can always.</span>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, maxBlockSize: 260, overflowY: 'auto' }}>
        {reply.people.map((p) => {
          const v = picked[p.id] || { on: false, send: true }
          return (
            <li key={p.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 14 }}>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', minInlineSize: 200 }}>
                <input type="checkbox" checked={v.on} onChange={(e) => setPicked({ ...picked, [p.id]: { ...v, on: e.target.checked } })} />
                {p.name || p.email}
              </label>
              {v.on ? (
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', color: colors.muted, fontSize: 13 }}>
                  <input type="checkbox" checked={v.send} onChange={(e) => setPicked({ ...picked, [p.id]: { ...v, send: e.target.checked } })} />
                  Can send
                </label>
              ) : null}
            </li>
          )
        })}
      </ul>
      <button type="button" style={{ ...buttonPrimaryStyle, justifySelf: 'start' }} disabled={saving} onClick={() => void save()}>
        {saving ? 'Saving' : 'Save'}
      </button>
    </fieldset>
  )
}

/** The original manual form (Phase 4C), kept for Meta's test number before App Review finishes. */
function ManualCredentials({ onChanged }: { onChanged: () => Promise<void> }) {
  const { showToast } = useToast()
  const [open, setOpen] = useState(false)
  const [config, setConfig] = useState<WaConfig | null>(null)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [verifyToken, setVerifyToken] = useState('')
  const [busy, setBusy] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [form, setForm] = useState({ phone_number_id: '', waba_id: '', access_token: '', app_secret: '' })
  const hasToken = Boolean(config?.token_last4) && config?.is_active !== false

  useEffect(() => {
    if (!open || loaded) return
    void (async () => {
      try {
        const r = await getWaConfig()
        setConfig(r.config)
        setWebhookUrl(r.webhook_url)
        if (r.config) setForm((f) => ({ ...f, phone_number_id: r.config?.phone_number_id || '', waba_id: r.config?.waba_id || '' }))
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e), 'error')
      } finally {
        setLoaded(true)
      }
    })()
  }, [open, loaded, showToast])

  async function save(rotate = false) {
    setBusy('save')
    try {
      const r = await saveWaConfig({
        phone_number_id: form.phone_number_id,
        waba_id: form.waba_id,
        access_token: form.access_token || undefined,
        app_secret: form.app_secret || undefined,
        rotate_verify_token: rotate,
      })
      setForm((f) => ({ ...f, access_token: '', app_secret: '' }))
      setConfig(r.config)
      setWebhookUrl(r.webhook_url)
      if (r.verify_token) setVerifyToken(r.verify_token)
      showToast('Saved. Run Test connection next.', 'success')
      await onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function test() {
    setBusy('test')
    try {
      const r = await testWaConfig()
      setConfig(r.config)
      showToast(r.ok ? r.message : `Test failed: ${r.message}`, r.ok ? 'success' : 'error')
      await onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function disconnect() {
    if (!window.confirm('Disconnect the manual number? The stored tokens are deleted straight away. Conversations stay.')) return
    setBusy('disconnect')
    try {
      await disconnectWa()
      setConfig((c) => (c ? { ...c, is_active: false, token_last4: '' } : c))
      setVerifyToken('')
      showToast('Disconnected.', 'success')
      await onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const copy = (v: string, what: string) => {
    void navigator.clipboard.writeText(v)
    showToast(`${what} copied.`, 'success')
  }

  return (
    <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)} style={{ ...cardStyle, padding: 16 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Advanced / Manual credentials</summary>
      <div style={{ display: 'grid', gap: 12, marginBlockStart: 12, maxInlineSize: 640 }}>
        <p style={{ margin: 0, fontSize: 13, color: colors.muted }}>
          Use this to test with Meta&apos;s test number (WABA ID {META_TEST_NUMBER.waba}, Phone number ID {META_TEST_NUMBER.phone}) before App Review finishes.
          This connects one company number with its own access token, app secret and webhook.
        </p>
        <label style={labelStyle}>
          Phone number ID
          <input style={inputStyle} inputMode="numeric" value={form.phone_number_id} onChange={(e) => setForm({ ...form, phone_number_id: e.target.value })} />
        </label>
        <label style={labelStyle}>
          WhatsApp Business Account ID
          <input style={inputStyle} inputMode="numeric" value={form.waba_id} onChange={(e) => setForm({ ...form, waba_id: e.target.value })} />
        </label>
        <label style={labelStyle}>
          {hasToken ? 'New access token (leave empty to keep)' : 'Access token'}
          <input style={inputStyle} type="password" autoComplete="off" value={form.access_token} onChange={(e) => setForm({ ...form, access_token: e.target.value })} />
        </label>
        <label style={labelStyle}>
          {hasToken ? 'New app secret (leave empty to keep)' : 'App secret'}
          <input style={inputStyle} type="password" autoComplete="off" value={form.app_secret} onChange={(e) => setForm({ ...form, app_secret: e.target.value })} />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy)} onClick={() => void save()}>
            {busy === 'save' ? 'Saving' : 'Save'}
          </button>
          {hasToken ? (
            <>
              <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void test()}>
                {busy === 'test' ? 'Testing' : 'Test connection'}
              </button>
              <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void save(true)}>
                New verify token
              </button>
              <button type="button" style={{ ...buttonDangerStyle, padding: '6px 12px', fontSize: 13 }} disabled={Boolean(busy)} onClick={() => void disconnect()}>
                Disconnect
              </button>
            </>
          ) : null}
        </div>
        {config && webhookUrl ? (
          <ol style={{ margin: 0, paddingInlineStart: 20, display: 'grid', gap: 8, fontSize: 14 }}>
            <li>
              In Meta for Developers, open your app, WhatsApp, Configuration, and set the Callback URL to:
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlockStart: 4 }}>
                <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{webhookUrl}</code>
                <button type="button" style={smallBtn} onClick={() => copy(webhookUrl, 'Callback URL')}>
                  <Copy size={14} aria-hidden /> Copy
                </button>
              </div>
            </li>
            <li>
              Verify token:{' '}
              {verifyToken ? (
                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{verifyToken}</code>
                  <button type="button" style={smallBtn} onClick={() => copy(verifyToken, 'Verify token')}>
                    <Copy size={14} aria-hidden /> Copy
                  </button>
                  <span style={{ color: colors.muted, fontSize: 12 }}>Shown once. Paste it in Meta now.</span>
                </span>
              ) : (
                <span style={{ color: colors.muted }}>shown once when saved. Use New verify token if you need it again.</span>
              )}
            </li>
            <li>Subscribe the webhook to the &quot;messages&quot; field.</li>
          </ol>
        ) : null}
      </div>
    </details>
  )
}
