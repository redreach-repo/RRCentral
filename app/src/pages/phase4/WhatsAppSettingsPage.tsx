import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, MessageCircle, ShieldCheck } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import { Notice, Section, StatusTag, smallBtn } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { disconnectWa, getWaConfig, saveWaConfig, testWaConfig, type WaConfig } from '../../lib/phase4/whatsappStore'
import { buttonDangerStyle, buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

/**
 * Settings, Integrations, WhatsApp (Phase 4C): the tenant's own Meta WhatsApp
 * Business Cloud API number. Tokens go once to the integration-manage Edge
 * Function, which seals them; this page only ever sees the last four characters.
 */
export default function WhatsAppSettingsPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const [config, setConfig] = useState<WaConfig | null>(null)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [verifyToken, setVerifyToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [form, setForm] = useState({ phone_number_id: '', waba_id: '', access_token: '', app_secret: '' })

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await getWaConfig()
      setConfig(r.config)
      setWebhookUrl(r.webhook_url)
      if (r.config) setForm((f) => ({ ...f, phone_number_id: r.config?.phone_number_id || '', waba_id: r.config?.waba_id || '' }))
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
        <PageHeader title="WhatsApp" />
        <Notice>Only an admin can connect WhatsApp.</Notice>
      </div>
    )
  }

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
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function disconnect() {
    if (!window.confirm('Disconnect WhatsApp? The stored tokens are deleted straight away. Conversations stay.')) return
    setBusy('disconnect')
    try {
      await disconnectWa()
      setConfig(null)
      setVerifyToken('')
      showToast('WhatsApp disconnected.', 'success')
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
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="WhatsApp" subtitle="Two-way WhatsApp with your own Meta WhatsApp Business number." />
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

      <Section title={loading ? 'Loading' : config ? 'Connected number' : 'Connect a number'}>
        {config ? (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBlockEnd: 12 }}>
            <MessageCircle size={18} aria-hidden />
            <strong>{config.display_phone || `Phone number ID ${config.phone_number_id}`}</strong>
            <StatusTag
              status={config.last_test_status === 'ok' ? 'approved' : config.last_test_status === 'failed' ? 'rejected' : 'draft'}
              label={config.last_test_status === 'ok' ? 'Connected' : config.last_test_status === 'failed' ? 'Needs attention' : 'Not tested'}
            />
            <span style={{ color: colors.muted, fontSize: 13 }}>
              Token ending {config.token_last4 || '????'}
              {config.last_webhook_at ? ` · last message from Meta ${new Date(config.last_webhook_at).toLocaleString('en-GB')}` : ' · no message from Meta yet'}
              {config.last_test_status === 'failed' && config.last_test_message ? ` · ${config.last_test_message}` : ''}
            </span>
          </div>
        ) : null}
        <div style={{ display: 'grid', gap: 12, maxInlineSize: 640 }}>
          <label style={labelStyle}>
            Phone number ID
            <input style={inputStyle} inputMode="numeric" value={form.phone_number_id} onChange={(e) => setForm({ ...form, phone_number_id: e.target.value })} />
          </label>
          <label style={labelStyle}>
            WhatsApp Business Account ID
            <input style={inputStyle} inputMode="numeric" value={form.waba_id} onChange={(e) => setForm({ ...form, waba_id: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {config ? 'New access token (leave empty to keep)' : 'Permanent access token'}
            <input style={inputStyle} type="password" autoComplete="off" value={form.access_token} onChange={(e) => setForm({ ...form, access_token: e.target.value })} />
          </label>
          <label style={labelStyle}>
            {config ? 'New app secret (leave empty to keep)' : 'App secret'}
            <input style={inputStyle} type="password" autoComplete="off" value={form.app_secret} onChange={(e) => setForm({ ...form, app_secret: e.target.value })} />
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy)} onClick={() => void save()}>
              {busy === 'save' ? 'Saving' : 'Save'}
            </button>
            {config ? (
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
        </div>
      </Section>

      {config ? (
        <Section title="Webhook in Meta">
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
        </Section>
      ) : null}
    </div>
  )
}
