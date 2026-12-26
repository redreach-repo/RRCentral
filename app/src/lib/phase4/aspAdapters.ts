/**
 * Phase 4F: Accredited Service Provider (ASP) and tax provider adapters.
 * Runs only in the integration-manage Edge Function with credentials the
 * function unsealed server-side; the browser never sees them.
 *
 * Every transmission is a human click (confirm: true) on an issued invoice.
 * Sandbox and dry run are on by default: a dry run validates and records what
 * would be sent without calling the provider.
 */

export type AspProvider = 'storecove' | 'pagero' | 'cleartax' | 'flick' | 'peppol_webhook'
export type TaxProvider = 'stripe_tax' | 'avalara' | 'taxjar' | 'custom_webhook'
export type EInvoiceStatus = 'not_sent' | 'validated' | 'transmitted' | 'cleared' | 'rejected'

export const ASP_PROVIDERS: { id: AspProvider; label: string; needsEndpoint: boolean }[] = [
  { id: 'storecove', label: 'Storecove', needsEndpoint: false },
  { id: 'pagero', label: 'Pagero', needsEndpoint: true },
  { id: 'cleartax', label: 'ClearTax', needsEndpoint: true },
  { id: 'flick', label: 'Flick', needsEndpoint: true },
  { id: 'peppol_webhook', label: 'Peppol access point (webhook)', needsEndpoint: true },
]

export const TAX_PROVIDERS: { id: TaxProvider; label: string; needsEndpoint: boolean }[] = [
  { id: 'stripe_tax', label: 'Stripe Tax', needsEndpoint: false },
  { id: 'avalara', label: 'Avalara AvaTax', needsEndpoint: false },
  { id: 'taxjar', label: 'TaxJar', needsEndpoint: false },
  { id: 'custom_webhook', label: 'Custom tax webhook', needsEndpoint: true },
]

export const isAspProvider = (v: unknown): v is AspProvider => ASP_PROVIDERS.some((p) => p.id === v)
export const isTaxProvider = (v: unknown): v is TaxProvider => TAX_PROVIDERS.some((p) => p.id === v)

export type ProviderCredentials = { apiKey: string; accountId?: string; endpoint?: string }

export type TransmitInput = {
  provider: AspProvider
  documentNumber: string
  documentUuid: string
  receiverId?: string
  xml: string
  credentials: ProviderCredentials
  sandbox: boolean
  dryRun: boolean
  fetchImpl?: typeof fetch
}

export type TransmitResult = {
  status: EInvoiceStatus
  providerReference: string | null
  message: string
  /** Safe to store: no credentials, response body cut to 2 000 characters. */
  log: { at: string; provider: AspProvider; sandbox: boolean; dryRun: boolean; httpStatus: number | null; summary: string; body: string }
}

const STORECOVE = { live: 'https://api.storecove.com/api/v2/document_submissions', sandbox: 'https://api.storecove.com/api/v2/document_submissions' }

/** Only https endpoints, never a private address typed into Settings. */
export function safeEndpoint(raw: string | undefined): string | null {
  try {
    const u = new URL(String(raw || ''))
    if (u.protocol !== 'https:') return null
    const h = u.hostname.toLowerCase()
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(10|127|169\.254|192\.168)\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.includes(':')) return null
    return u.toString()
  } catch {
    return null
  }
}

function redact(text: string, secrets: string[]): string {
  let out = text
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('[redacted]')
  return out.slice(0, 2000)
}

function b64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin)
}

/** Request for each provider. Pagero, ClearTax and Flick use the endpoint from the tenant's account set-up. */
export function transmitRequest(input: TransmitInput): { url: string; init: RequestInit } | { problem: string } {
  const { provider, credentials } = input
  if (!credentials.apiKey) return { problem: 'The provider key is missing. Add it in Settings > Tax and e-invoicing.' }
  if (provider === 'storecove') {
    return {
      url: input.sandbox ? STORECOVE.sandbox : STORECOVE.live,
      init: {
        method: 'POST',
        headers: { Authorization: `Bearer ${credentials.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          legalEntityId: Number(credentials.accountId) || credentials.accountId,
          idempotencyGuid: input.documentUuid,
          routing: input.receiverId ? { eIdentifiers: [{ scheme: input.receiverId.split(':')[0], id: input.receiverId.split(':')[1] || '' }] } : undefined,
          document: { documentType: 'invoice', rawDocumentData: { document: b64(input.xml), parse: true, parseStrategy: 'ubl' } },
        }),
      },
    }
  }
  const url = safeEndpoint(credentials.endpoint)
  if (!url) return { problem: 'Add the https endpoint your provider gave you (private addresses are refused).' }
  return {
    url,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        'Content-Type': 'application/xml',
        'Idempotency-Key': input.documentUuid,
        'X-Document-Number': input.documentNumber,
        ...(input.sandbox ? { 'X-Sandbox': 'true' } : {}),
        ...(credentials.accountId ? { 'X-Account-Id': credentials.accountId } : {}),
      },
      body: input.xml,
    },
  }
}

/** Reads a provider reply into a status. Unknown shapes count as transmitted (accepted for delivery), never cleared. */
export function readProviderReply(httpStatus: number, body: string): { status: EInvoiceStatus; reference: string | null; message: string } {
  let json: Record<string, unknown> | null = null
  try {
    json = JSON.parse(body) as Record<string, unknown>
  } catch {
    json = null
  }
  const ref = json ? String(json.guid ?? json.id ?? json.uuid ?? json.reference ?? json.irn ?? '') || null : null
  const state = json ? String(json.status ?? json.state ?? '').toLowerCase() : ''
  if (httpStatus >= 400 || state.includes('reject') || state.includes('error') || state.includes('fail')) {
    const msg = json ? String(json.message ?? json.error ?? json.errors ?? 'Rejected by the provider') : body.slice(0, 200) || 'Rejected by the provider'
    return { status: 'rejected', reference: ref, message: msg.slice(0, 300) }
  }
  if (state.includes('clear') || state.includes('approved') || state.includes('accepted_by_authority')) return { status: 'cleared', reference: ref, message: 'Cleared by the tax authority' }
  return { status: 'transmitted', reference: ref, message: 'Accepted by the provider for delivery' }
}

export async function transmit(input: TransmitInput): Promise<TransmitResult> {
  const at = new Date().toISOString()
  const base = { at, provider: input.provider, sandbox: input.sandbox, dryRun: input.dryRun }
  const req = transmitRequest(input)
  if ('problem' in req) {
    return { status: 'rejected', providerReference: null, message: req.problem, log: { ...base, httpStatus: null, summary: req.problem, body: '' } }
  }
  if (input.dryRun) {
    const summary = `Dry run: would POST ${input.xml.length} bytes to ${new URL(req.url).host}`
    return { status: 'validated', providerReference: null, message: 'Dry run passed. Nothing was sent.', log: { ...base, httpStatus: null, summary, body: '' } }
  }
  const f = input.fetchImpl || fetch
  try {
    const res = await f(req.url, { ...req.init, signal: AbortSignal.timeout(20000) })
    const text = await res.text()
    const reply = readProviderReply(res.status, text)
    const secrets = [input.credentials.apiKey, input.credentials.accountId || '']
    return {
      status: reply.status,
      providerReference: reply.reference,
      message: redact(reply.message, secrets),
      log: { ...base, httpStatus: res.status, summary: redact(reply.message, secrets), body: redact(text, secrets) },
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { status: 'rejected', providerReference: null, message: `Could not reach the provider: ${msg}`.slice(0, 300), log: { ...base, httpStatus: null, summary: msg.slice(0, 300), body: '' } }
  }
}

/** A cheap authenticated call that proves the key works, per tax provider. */
export function taxProviderPing(provider: TaxProvider, cred: ProviderCredentials, sandbox: boolean): { url: string; init: RequestInit } | { problem: string } {
  if (!cred.apiKey) return { problem: 'The provider key is missing.' }
  if (provider === 'stripe_tax') return { url: 'https://api.stripe.com/v1/tax/settings', init: { headers: { Authorization: `Bearer ${cred.apiKey}` } } }
  if (provider === 'taxjar') return { url: `https://api${sandbox ? '.sandbox' : ''}.taxjar.com/v2/categories`, init: { headers: { Authorization: `Bearer ${cred.apiKey}` } } }
  if (provider === 'avalara') {
    if (!cred.accountId) return { problem: 'Avalara needs the account ID as well as the licence key.' }
    return { url: `https://${sandbox ? 'sandbox-rest' : 'rest'}.avatax.com/api/v2/utilities/ping`, init: { headers: { Authorization: `Basic ${b64(`${cred.accountId}:${cred.apiKey}`)}` } } }
  }
  const url = safeEndpoint(cred.endpoint)
  if (!url) return { problem: 'Add the https endpoint of your tax webhook (private addresses are refused).' }
  return { url, init: { method: 'POST', headers: { Authorization: `Bearer ${cred.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ping: true }) } }
}

/** ASP connection test: a dry run unless the provider has a cheap read endpoint. */
export function aspPing(provider: AspProvider, cred: ProviderCredentials): { url: string; init: RequestInit } | { problem: string } {
  if (!cred.apiKey) return { problem: 'The provider key is missing.' }
  if (provider === 'storecove') return { url: 'https://api.storecove.com/api/v2/legal_entities', init: { headers: { Authorization: `Bearer ${cred.apiKey}`, Accept: 'application/json' } } }
  const url = safeEndpoint(cred.endpoint)
  if (!url) return { problem: 'Add the https endpoint your provider gave you (private addresses are refused).' }
  return { url, init: { method: 'HEAD', headers: { Authorization: `Bearer ${cred.apiKey}` } } }
}

/** Which statuses may follow which. A rejected document can be tried again; a cleared one is final. */
export function nextEInvoiceStatus(from: EInvoiceStatus, to: EInvoiceStatus): boolean {
  const allowed: Record<EInvoiceStatus, EInvoiceStatus[]> = {
    not_sent: ['validated', 'transmitted', 'rejected'],
    validated: ['validated', 'transmitted', 'rejected'],
    transmitted: ['cleared', 'rejected', 'transmitted'],
    rejected: ['validated', 'transmitted', 'rejected'],
    cleared: [],
  }
  return allowed[from].includes(to)
}
