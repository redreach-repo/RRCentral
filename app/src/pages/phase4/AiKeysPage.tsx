import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { KeyRound, ShieldCheck } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import { Notice, Section, StatusTag, smallBtn } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { AI_PROVIDERS, AI_PROVIDER_IDS, baseUrlProblem, type AiProviderId } from '../../lib/phase4/aiProviders'
import { listAiProviders, revokeAiProvider, saveAiProvider, testAiProvider, type AiProviderRow } from '../../lib/phase4/aiVaultStore'
import { FunctionError } from '../../lib/phase4/invoke'
import { db } from '../../lib/db'
import { buttonDangerStyle, buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

type Form = {
  id?: string
  provider: AiProviderId
  label: string
  base_url: string
  default_fast_model: string
  default_reasoning_model: string
  audio_model: string
  api_key: string
  monthly_token_limit: string
  is_default: boolean
}

function blank(provider: AiProviderId = 'anthropic'): Form {
  const p = AI_PROVIDERS[provider]
  return { provider, label: p.label, base_url: p.baseUrl, default_fast_model: p.fastModel, default_reasoning_model: p.reasoningModel, audio_model: p.audioModel, api_key: '', monthly_token_limit: '', is_default: false }
}

/**
 * Settings, AI and API keys (Phase 4B): each tenant plugs in its own AI
 * provider. The key goes once to the ai-provider-manage Edge Function, which
 * seals it with AES-256-GCM. This page only ever sees the last four characters.
 */
export default function AiKeysPage() {
  const { userRole } = useAuth()
  const { showToast } = useToast()
  const [rows, setRows] = useState<AiProviderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState('')
  const [used, setUsed] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setRows(await listAiProviders())
      const { data } = await db.rpc('rr_ai_month_tokens')
      setUsed(typeof data === 'number' ? data : Number(data ?? 0))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (userRole === 'admin') void refresh()
    else setLoading(false)
  }, [refresh, userRole])

  if (userRole !== 'admin') {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <PageHeader title="AI and API keys" />
        <Notice>Only an admin can manage AI keys.</Notice>
      </div>
    )
  }

  async function save() {
    if (!form) return
    if (form.base_url && baseUrlProblem(form.base_url)) return showToast(baseUrlProblem(form.base_url), 'error')
    setBusy('save')
    try {
      await saveAiProvider({
        id: form.id,
        provider: form.provider,
        label: form.label,
        base_url: form.provider === AI_PROVIDERS[form.provider].id && form.base_url === AI_PROVIDERS[form.provider].baseUrl ? '' : form.base_url,
        default_fast_model: form.default_fast_model,
        default_reasoning_model: form.default_reasoning_model,
        audio_model: form.audio_model,
        api_key: form.api_key || undefined,
        monthly_token_limit: form.monthly_token_limit ? Number(form.monthly_token_limit) : null,
        is_default: form.is_default,
      })
      // Clear the key from memory as soon as it has been sent.
      setForm(null)
      showToast('Saved. Run Test connection to check it.', 'success')
      await refresh()
    } catch (e) {
      showToast(e instanceof FunctionError || e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function test(id: string) {
    setBusy(`test:${id}`)
    try {
      const r = await testAiProvider(id)
      showToast(r.ok ? 'Connected.' : `Test failed: ${r.message}`, r.ok ? 'success' : 'error')
      await refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  async function revoke(row: AiProviderRow) {
    if (!window.confirm(`Revoke ${row.label}? The stored key is deleted straight away. Also revoke it at ${AI_PROVIDERS[row.provider].label}.`)) return
    setBusy(`revoke:${row.id}`)
    try {
      await revokeAiProvider(row.id)
      showToast('Key revoked and deleted.', 'success')
      await refresh()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const def = rows.find((r) => r.is_default) || rows[0]
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="AI and API keys" subtitle="Plug in your own AI provider. HighMast uses it for the Copilot, Telegram and WhatsApp drafts." />
      <div style={{ ...cardStyle, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ShieldCheck size={22} aria-hidden style={{ flexShrink: 0, color: 'var(--primary-text)' }} />
        <div style={{ fontSize: 14, lineHeight: 1.55 }}>
          <strong>Privacy.</strong> Your key is encrypted on the server (AES-256-GCM) and never shown again, not even to admins; only its last four characters
          appear here. The AI only reads what the person asking may see. Salaries, IBANs, Emirates ID and passport details are never sent to the provider.
          The AI never approves, deletes, posts or sends anything: it drafts, and a person confirms. Data you send is processed by your chosen provider under
          your agreement with them.
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Section
        title={loading ? 'Loading' : rows.length ? 'Connected providers' : 'No provider yet'}
        actions={
          <button type="button" style={buttonPrimaryStyle} onClick={() => setForm(blank())}>
            Add provider
          </button>
        }
      >
        {!loading && !rows.length ? <Notice>Add a provider to switch on the Copilot. You can add more than one and pick a default.</Notice> : null}
        <div style={{ display: 'grid', gap: 10 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ ...cardStyle, padding: 16, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <KeyRound size={18} aria-hidden />
                <strong>{r.label}</strong>
                <span style={{ color: colors.muted, fontSize: 13 }}>{AI_PROVIDERS[r.provider].label}</span>
                {r.is_default ? <StatusTag status="approved" label="Default" /> : null}
                <StatusTag status={r.last_test_status === 'ok' ? 'approved' : r.last_test_status === 'failed' ? 'rejected' : 'draft'} label={r.last_test_status === 'ok' ? 'Connected' : r.last_test_status === 'failed' ? 'Needs attention' : 'Not tested'} />
              </div>
              <div style={{ color: colors.muted, fontSize: 13 }}>
                Key ending {r.key_last4 || '????'} · Fast model {r.default_fast_model || 'default'} · Reasoning model {r.default_reasoning_model || 'default'}
                {r.monthly_token_limit ? ` · Cap ${r.monthly_token_limit.toLocaleString('en-AE')} tokens a month` : ' · No monthly cap'}
                {r.last_test_message && r.last_test_status === 'failed' ? ` · ${r.last_test_message}` : ''}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void test(r.id)}>
                  {busy === `test:${r.id}` ? 'Testing' : 'Test connection'}
                </button>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={Boolean(busy)}
                  onClick={() =>
                    setForm({
                      id: r.id,
                      provider: r.provider,
                      label: r.label,
                      base_url: r.base_url || AI_PROVIDERS[r.provider].baseUrl,
                      default_fast_model: r.default_fast_model,
                      default_reasoning_model: r.default_reasoning_model,
                      audio_model: r.audio_model,
                      api_key: '',
                      monthly_token_limit: r.monthly_token_limit ? String(r.monthly_token_limit) : '',
                      is_default: r.is_default,
                    })
                  }
                >
                  Edit or rotate key
                </button>
                <button type="button" style={{ ...buttonDangerStyle, padding: '6px 12px', fontSize: 13 }} disabled={Boolean(busy)} onClick={() => void revoke(r)}>
                  Revoke
                </button>
              </div>
            </div>
          ))}
        </div>
        {def && used !== null ? (
          <p style={{ color: colors.muted, fontSize: 13, marginBottom: 0 }}>
            This month: {used.toLocaleString('en-AE')} tokens used{def.monthly_token_limit ? ` of ${def.monthly_token_limit.toLocaleString('en-AE')}` : ''}. Every call is in the usage log with an estimated cost.
          </p>
        ) : null}
      </Section>

      {form ? (
        <Section title={form.id ? 'Edit provider' : 'Add provider'}>
          <div role="radiogroup" aria-label="Provider" style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {AI_PROVIDER_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={form.provider === id}
                disabled={Boolean(form.id)}
                onClick={() => setForm({ ...blank(id), api_key: form.api_key, monthly_token_limit: form.monthly_token_limit })}
                style={{
                  ...cardStyle,
                  padding: 12,
                  textAlign: 'start',
                  cursor: form.id ? 'default' : 'pointer',
                  outline: form.provider === id ? '2px solid var(--primary)' : 'none',
                  minHeight: 64,
                  font: 'inherit',
                  color: 'var(--text)',
                }}
              >
                <strong style={{ display: 'block' }}>{AI_PROVIDERS[id].label}</strong>
                <span style={{ color: colors.muted, fontSize: 12 }}>{AI_PROVIDERS[id].keyHint}</span>
              </button>
            ))}
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', marginTop: 12 }}>
            <label style={labelStyle}>
              Name
              <input style={inputStyle} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
            </label>
            <label style={labelStyle}>
              API key {form.id ? '(leave blank to keep the current key)' : ''}
              <input
                style={inputStyle}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={form.api_key}
                placeholder={form.id ? 'Paste a new key to rotate' : AI_PROVIDERS[form.provider].keyHint}
                onChange={(e) => setForm({ ...form, api_key: e.target.value })}
              />
            </label>
            {form.provider === 'openai_compatible' || form.provider === 'openrouter' ? (
              <label style={labelStyle}>
                Base URL
                <input style={inputStyle} type="url" inputMode="url" value={form.base_url} placeholder="https://your-endpoint/v1" onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
              </label>
            ) : null}
            <label style={labelStyle}>
              Fast model (briefings, drafts, scans)
              <input style={inputStyle} value={form.default_fast_model} onChange={(e) => setForm({ ...form, default_fast_model: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Reasoning model (clause review, dossiers)
              <input style={inputStyle} value={form.default_reasoning_model} onChange={(e) => setForm({ ...form, default_reasoning_model: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Voice model (Telegram voice notes, optional)
              <input style={inputStyle} value={form.audio_model} onChange={(e) => setForm({ ...form, audio_model: e.target.value })} />
            </label>
            <label style={labelStyle}>
              Monthly token cap (optional)
              <input style={inputStyle} inputMode="numeric" value={form.monthly_token_limit} placeholder="No cap" onChange={(e) => setForm({ ...form, monthly_token_limit: e.target.value.replace(/[^\d]/g, '') })} />
            </label>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, fontSize: 14 }}>
            <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} /> Use this provider by default
          </label>
          {AI_PROVIDERS[form.provider].docsUrl ? (
            <p style={{ color: colors.muted, fontSize: 13 }}>
              Get a key at{' '}
              <a href={AI_PROVIDERS[form.provider].docsUrl} target="_blank" rel="noreferrer noopener">
                {AI_PROVIDERS[form.provider].docsUrl.replace('https://', '')}
              </a>
              .
            </p>
          ) : null}
          <div data-submit-bar style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" style={smallBtn} onClick={() => setForm(null)} disabled={busy === 'save'}>
              Cancel
            </button>
            <button type="button" style={buttonPrimaryStyle} onClick={() => void save()} disabled={busy === 'save' || (!form.id && !form.api_key.trim())}>
              {busy === 'save' ? 'Saving' : 'Save securely'}
            </button>
          </div>
        </Section>
      ) : null}
      <p style={{ color: colors.muted, fontSize: 13 }}>
        See every connector on the <Link to="/settings/integrations">Integrations Hub</Link>.
      </p>
    </div>
  )
}
