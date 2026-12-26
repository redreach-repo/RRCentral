/**
 * Phase 4F: tax settings, compliance providers and e-invoice actions for the
 * app. Providers and e-invoice sends go through integration-manage (credentials
 * never reach the browser); tax settings are a normal tenant table.
 */
import { db } from '../db'
import { invokeFn } from './invoke'
import type { EDocument, Problem } from './einvoice'

export type TaxSettings = {
  home_country: string
  home_region: string
  us_rate_percent: number | null
  export_note: string
  einvoicing_enabled: boolean
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = { home_country: 'AE', home_region: '', us_rate_percent: null, export_note: '', einvoicing_enabled: false }

export type ComplianceProviderRow = {
  id: string
  kind: 'tax' | 'asp'
  provider: string
  key_last4: string
  endpoint_host: string
  sandbox: boolean
  dry_run: boolean
  is_active: boolean
  last_tested_at: string | null
  last_test_status: 'untested' | 'ok' | 'failed'
  last_test_message: string
}

/** Settings, or the defaults when the table is missing (SQL not run yet) or empty. */
export async function loadTaxSettings(): Promise<TaxSettings & { saved: boolean }> {
  try {
    const { data, error } = await db.from('tenant_tax_settings').select('home_country, home_region, us_rate_percent, export_note, einvoicing_enabled').maybeSingle()
    if (error || !data) return { ...DEFAULT_TAX_SETTINGS, saved: false }
    const row = data as Partial<TaxSettings>
    return {
      home_country: row.home_country || 'AE',
      home_region: row.home_region || '',
      us_rate_percent: row.us_rate_percent == null ? null : Number(row.us_rate_percent),
      export_note: row.export_note || '',
      einvoicing_enabled: Boolean(row.einvoicing_enabled),
      saved: true,
    }
  } catch {
    return { ...DEFAULT_TAX_SETTINGS, saved: false }
  }
}

export async function saveTaxSettings(s: TaxSettings, appUserId: string | null): Promise<void> {
  const { data: existing } = await db.from('tenant_tax_settings').select('tenant_id').maybeSingle()
  const row = { ...s, updated_by: appUserId, updated_at: new Date().toISOString() }
  const { error } = existing
    ? await db.from('tenant_tax_settings').update(row).eq('tenant_id', (existing as { tenant_id: string }).tenant_id)
    : await db.from('tenant_tax_settings').insert(row)
  if (error) throw error
}

export const complianceGet = () => invokeFn<{ providers: ComplianceProviderRow[] }>('integration-manage', { action: 'compliance_get' })

export const complianceAction = (action: 'compliance_save' | 'compliance_test' | 'compliance_disconnect' | 'compliance_mode', body: Record<string, unknown>) =>
  invokeFn<{ provider?: ComplianceProviderRow; ok?: boolean; message?: string }>('integration-manage', { action, ...body })

export const einvoiceValidate = (invoiceId: string, document: EDocument) =>
  invokeFn<{ ok: boolean; problems: Problem[]; standard: string }>('integration-manage', { action: 'einvoice_validate', invoice_id: invoiceId, document })

/** Only called from a Confirm send button the person pressed. */
export const einvoiceTransmit = (invoiceId: string, document: EDocument) =>
  invokeFn<{ ok: boolean; status: string; message: string; dry_run: boolean; sandbox: boolean; reference: string | null; problems?: Problem[] }>('integration-manage', {
    action: 'einvoice_transmit',
    invoice_id: invoiceId,
    document,
    confirm: true,
  })
