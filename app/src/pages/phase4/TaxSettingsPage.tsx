import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Landmark, ShieldCheck } from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import { Notice, Section, StatusTag, grid2, meta, smallBtn } from '../../components/myspace/shared'
import { useAuth } from '../../contexts/AuthContext'
import { useToast } from '../../contexts/ToastContext'
import { COUNTRY_TAX_PROFILES, taxProfileFor } from '../../lib/phase4/taxCountries'
import { ASP_PROVIDERS, TAX_PROVIDERS } from '../../lib/phase4/aspAdapters'
import {
  complianceAction,
  complianceGet,
  loadTaxSettings,
  saveTaxSettings,
  DEFAULT_TAX_SETTINGS,
  type ComplianceProviderRow,
  type TaxSettings,
} from '../../lib/phase4/taxStore'
import { buttonDangerStyle, buttonPrimaryStyle, cardStyle, colors, inputStyle, labelStyle } from '../../lib/uiStyles'

const STANDARD_LABEL: Record<string, string> = {
  PINT_AE: 'UAE PINT AE (Peppol, UBL 2.1)',
  ZATCA_SA: 'Saudi ZATCA (Fatoora)',
  NIC_GST_IN: 'India GST e-invoice (NIC IRP JSON)',
  PEPPOL_BIS_3: 'Peppol BIS Billing 3.0',
  BIR_EIS_PH: 'Philippines BIR EIS',
  UBL_2_1: 'UBL 2.1 export',
}

const CA_PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']

/**
 * Settings, Tax and e-invoicing (Phase 4F). Finance (managers) and admins set the
 * home country and the export footnote; admins connect a tax provider and an
 * e-invoicing provider (ASP). Keys are sealed on the server.
 */
export default function TaxSettingsPage() {
  const { userRole, appUserId } = useAuth()
  const { showToast } = useToast()
  const finance = userRole === 'admin' || userRole === 'manager'
  const admin = userRole === 'admin'
  const [settings, setSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS)
  const [providers, setProviders] = useState<ComplianceProviderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [providerError, setProviderError] = useState('')
  const [filter, setFilter] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setSettings(await loadTaxSettings())
    if (admin) {
      try {
        setProviders((await complianceGet()).providers)
        setProviderError('')
      } catch (e) {
        setProviderError(e instanceof Error ? e.message : String(e))
      }
    }
    setLoading(false)
  }, [admin])

  useEffect(() => {
    void load()
  }, [load])

  const profile = taxProfileFor(settings.home_country)
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return COUNTRY_TAX_PROFILES.filter((p) => !q || p.country_name.toLowerCase().includes(q) || p.country_code.toLowerCase() === q)
  }, [filter])

  async function save() {
    setBusy('settings')
    try {
      await saveTaxSettings(settings, appUserId)
      showToast('Tax settings saved', 'success')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not save the tax settings', 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <PageHeader title="Tax and e-invoicing" subtitle="Tax rates for 196 countries, export and reverse charge wording, and your e-invoicing provider." />
      <p style={{ margin: 0, fontSize: 14 }}>
        <Link to="/settings/integrations">Back to Integrations</Link>
      </p>
      <div style={{ ...cardStyle, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <ShieldCheck size={22} aria-hidden style={{ flexShrink: 0, color: 'var(--primary-text)' }} />
        <div style={{ fontSize: 14, lineHeight: 1.55 }}>
          Issued invoices keep the tax breakdown and profile version they were issued with. E-invoices are only sent when Finance or an admin presses Confirm
          send on the invoice; the AI never sends them. Rates are a starting point: check your home country with your adviser before go-live.
        </div>
      </div>

      <Section title="Your tax home">
        {!finance ? <Notice>Finance (a manager) or an admin can change these settings.</Notice> : null}
        <div style={grid2}>
          <label style={labelStyle}>
            Home country
            <select style={inputStyle} disabled={!finance} value={settings.home_country} onChange={(e) => setSettings({ ...settings, home_country: e.target.value, home_region: '' })}>
              {COUNTRY_TAX_PROFILES.map((p) => (
                <option key={p.country_code} value={p.country_code}>
                  {p.country_name}
                </option>
              ))}
            </select>
          </label>
          {settings.home_country === 'CA' ? (
            <label style={labelStyle}>
              Province
              <select style={inputStyle} disabled={!finance} value={settings.home_region} onChange={(e) => setSettings({ ...settings, home_region: e.target.value })}>
                <option value="">Choose</option>
                {CA_PROVINCES.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          ) : settings.home_country === 'IN' ? (
            <label style={labelStyle}>
              State code (first 2 digits of your GSTIN)
              <input style={inputStyle} disabled={!finance} inputMode="numeric" maxLength={2} value={settings.home_region} onChange={(e) => setSettings({ ...settings, home_region: e.target.value.replace(/\D/g, '') })} />
            </label>
          ) : settings.home_country === 'US' ? (
            <label style={labelStyle}>
              State and local sales tax rate (%)
              <input
                style={inputStyle}
                disabled={!finance}
                inputMode="decimal"
                value={settings.us_rate_percent ?? ''}
                placeholder="Leave empty to use a tax provider"
                onChange={(e) => setSettings({ ...settings, us_rate_percent: e.target.value === '' ? null : Number(e.target.value) })}
              />
            </label>
          ) : null}
        </div>
        {profile ? (
          <div style={{ ...meta, marginBlockStart: 10, lineHeight: 1.6 }}>
            {profile.tax_system_name}, standard rate {profile.standard_rate}%
            {Object.keys(profile.reduced_rates).length ? `, other rates ${Object.values(profile.reduced_rates).join('%, ')}%` : ''}. Tax ID: {profile.tax_id_label}. E-invoicing:{' '}
            {STANDARD_LABEL[profile.einvoicing_standard]}. Profile version {profile.version}, from {profile.effective_from}.
          </div>
        ) : null}
        <label style={{ ...labelStyle, marginBlockStart: 12 }}>
          Export and reverse charge footnote (printed on zero-rated invoices)
          <textarea
            style={{ ...inputStyle, minBlockSize: 72 }}
            disabled={!finance}
            maxLength={1000}
            value={settings.export_note}
            placeholder={profile?.export_zero_rate_note || ''}
            onChange={(e) => setSettings({ ...settings, export_note: e.target.value })}
          />
        </label>
        <div style={{ ...meta, marginBlockStart: 4 }}>Leave empty to use the standard wording shown.</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBlockStart: 12, fontSize: 14 }}>
          <input type="checkbox" disabled={!finance} checked={settings.einvoicing_enabled} onChange={(e) => setSettings({ ...settings, einvoicing_enabled: e.target.checked })} />
          Show the e-invoice panel on invoices
        </label>
        {finance ? (
          <div style={{ marginBlockStart: 12 }}>
            <button type="button" style={buttonPrimaryStyle} disabled={busy === 'settings' || loading} onClick={() => void save()}>
              {busy === 'settings' ? 'Saving' : 'Save'}
            </button>
          </div>
        ) : null}
      </Section>

      {admin ? (
        <>
          {providerError ? <Notice tone="warn">{providerError}</Notice> : null}
          <ProviderCard kind="asp" title="E-invoicing provider (ASP)" options={ASP_PROVIDERS} row={providers.find((p) => p.kind === 'asp') || null} busy={busy} setBusy={setBusy} onChanged={load} />
          <ProviderCard kind="tax" title="Tax rate provider (optional)" options={TAX_PROVIDERS} row={providers.find((p) => p.kind === 'tax') || null} busy={busy} setBusy={setBusy} onChanged={load} />
        </>
      ) : (
        <Notice>Only an admin can connect a tax or e-invoicing provider.</Notice>
      )}

      <Section title="196 country profiles" actions={<span style={meta}>Version 1</span>}>
        <input style={{ ...inputStyle, maxInlineSize: 320, marginBlockEnd: 10 }} placeholder="Find a country" aria-label="Find a country" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div style={{ overflowX: 'auto' }}>
          <table style={{ inlineSize: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'start', color: colors.muted }}>
                <th style={{ textAlign: 'start', padding: 6 }}>Country</th>
                <th style={{ textAlign: 'start', padding: 6 }}>Tax</th>
                <th style={{ textAlign: 'end', padding: 6 }}>Rate</th>
                <th style={{ textAlign: 'start', padding: 6 }}>Tax ID</th>
                <th style={{ textAlign: 'start', padding: 6 }}>E-invoicing</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, 60).map((p) => (
                <tr key={p.country_code} style={{ borderBlockStart: `1px solid ${colors.border}` }}>
                  <td style={{ padding: 6 }}>
                    {p.country_name} <span style={meta}>{p.country_code}</span>
                  </td>
                  <td style={{ padding: 6 }}>{p.tax_system_name}</td>
                  <td style={{ padding: 6, textAlign: 'end' }}>{p.standard_rate}%</td>
                  <td style={{ padding: 6 }}>{p.tax_id_label}</td>
                  <td style={{ padding: 6 }}>{STANDARD_LABEL[p.einvoicing_standard]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown.length > 60 ? <div style={{ ...meta, marginBlockStart: 8 }}>Showing 60 of {shown.length}. Search to narrow it down.</div> : null}
      </Section>
    </div>
  )
}

function ProviderCard({
  kind,
  title,
  options,
  row,
  busy,
  setBusy,
  onChanged,
}: {
  kind: 'tax' | 'asp'
  title: string
  options: { id: string; label: string; needsEndpoint: boolean }[]
  row: ComplianceProviderRow | null
  busy: string
  setBusy: (v: string) => void
  onChanged: () => Promise<void>
}) {
  const { showToast } = useToast()
  const [provider, setProvider] = useState(row?.provider || options[0].id)
  const [apiKey, setApiKey] = useState('')
  const [accountId, setAccountId] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const needsEndpoint = options.find((o) => o.id === provider)?.needsEndpoint

  async function run(action: 'compliance_save' | 'compliance_test' | 'compliance_disconnect' | 'compliance_mode', body: Record<string, unknown>, done: string) {
    setBusy(`${kind}:${action}`)
    try {
      const r = await complianceAction(action, { kind, ...body })
      if (action === 'compliance_save') {
        setApiKey('')
        setAccountId('')
      }
      showToast(r.ok === false ? `Failed: ${r.message || ''}` : r.message || done, r.ok === false ? 'error' : 'success')
      await onChanged()
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy('')
    }
  }

  const label = options.find((o) => o.id === row?.provider)?.label || row?.provider
  return (
    <Section title={title}>
      {row ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBlockEnd: 12 }}>
          <Landmark size={18} aria-hidden />
          <strong>{label}</strong>
          <StatusTag
            status={row.last_test_status === 'ok' ? 'approved' : row.last_test_status === 'failed' ? 'rejected' : 'pending'}
            label={row.last_test_status === 'ok' ? 'Connected' : row.last_test_status === 'failed' ? 'Needs attention' : 'Not tested'}
          />
          <span style={meta}>
            Key ending {row.key_last4}
            {row.endpoint_host ? ` · ${row.endpoint_host}` : ''}
            {row.last_test_message ? ` · ${row.last_test_message}` : ''}
          </span>
        </div>
      ) : null}
      {row && kind === 'asp' ? (
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBlockEnd: 12, fontSize: 14 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={row.sandbox} disabled={Boolean(busy)} onChange={(e) => void run('compliance_mode', { sandbox: e.target.checked, dry_run: row.dry_run }, 'Saved')} />
            Sandbox
          </label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={row.dry_run} disabled={Boolean(busy)} onChange={(e) => void run('compliance_mode', { sandbox: row.sandbox, dry_run: e.target.checked }, 'Saved')} />
            Dry run (validate only, send nothing)
          </label>
        </div>
      ) : null}
      <div style={grid2}>
        <label style={labelStyle}>
          Provider
          <select style={inputStyle} value={provider} onChange={(e) => setProvider(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label style={labelStyle}>
          {row ? 'New API key (to rotate it)' : 'API key'}
          <input style={inputStyle} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <label style={labelStyle}>
          Account or legal entity ID (if your provider uses one)
          <input style={inputStyle} autoComplete="off" value={accountId} onChange={(e) => setAccountId(e.target.value)} />
        </label>
        {needsEndpoint ? (
          <label style={labelStyle}>
            Endpoint (https)
            <input style={inputStyle} inputMode="url" value={endpoint} placeholder="https://" onChange={(e) => setEndpoint(e.target.value)} />
          </label>
        ) : null}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBlockStart: 12 }}>
        <button
          type="button"
          style={buttonPrimaryStyle}
          disabled={!apiKey || Boolean(busy)}
          onClick={() => void run('compliance_save', { provider, api_key: apiKey, account_id: accountId, endpoint, sandbox: true, dry_run: true }, 'Saved in sandbox and dry-run mode. Press Test.')}
        >
          {busy === `${kind}:compliance_save` ? 'Saving' : 'Save'}
        </button>
        {row ? (
          <>
            <button type="button" style={smallBtn} disabled={Boolean(busy)} onClick={() => void run('compliance_test', {}, 'Tested')}>
              {busy === `${kind}:compliance_test` ? 'Testing' : 'Test connection'}
            </button>
            <button
              type="button"
              style={{ ...buttonDangerStyle, padding: '6px 12px', fontSize: 13 }}
              disabled={Boolean(busy)}
              onClick={() => {
                if (window.confirm('Disconnect this provider? Its key is deleted.')) void run('compliance_disconnect', {}, 'Disconnected')
              }}
            >
              Disconnect
            </button>
          </>
        ) : null}
      </div>
    </Section>
  )
}
