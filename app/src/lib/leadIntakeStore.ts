import { db } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import type { IntakeRow } from './leadIntake'
import { getSupabaseRuntimeConfig, isSupabaseConfigured } from './supabaseConfig'
import { submitWebsiteInquiry, type WebsiteInquiryInput } from './websiteLeads'

const COLUMNS = 'id, name, email, phone, source, channel, status, pipeline, account_id, crm_id, deal_id, matched, created_at'

/** Leads from the intake since a time, newest first. Empty until the "Lead intake" SQL has run. */
export async function listRecentLeads(since: Date): Promise<IntakeRow[]> {
  const { data, error } = await db
    .from('website_inquiries')
    .select(COLUMNS)
    .gte('created_at', since.toISOString())
    .in('status', ['new', 'converted'])
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) {
    if (isMissingRelationError(error) || isUndefinedColumnError(error)) return []
    throw error
  }
  return (data || []) as IntakeRow[]
}

const INTAKE_STATUSES = new Set(['new', 'converted', 'closed'])

/** Create a website inquiry (and CRM lead in local mode) via the public submit helper. */
export async function createLeadFromImport(input: WebsiteInquiryInput) {
  return submitWebsiteInquiry(input)
}

/** Patch an existing website inquiry. Returns false when the row is missing or the table is not ready. */
export async function updateLeadInquiry(
  id: string,
  patch: {
    name?: string
    email?: string
    phone?: string
    source?: string
    channel?: string
    status?: string
  },
): Promise<boolean> {
  const next: Record<string, string> = {}
  if (patch.name != null) next.name = patch.name
  if (patch.email != null) next.email = patch.email
  if (patch.phone != null) next.phone = patch.phone
  if (patch.source != null) next.source = patch.source
  if (patch.channel != null) next.channel = patch.channel
  if (patch.status != null) {
    const status = patch.status.trim().toLowerCase()
    if (!INTAKE_STATUSES.has(status)) return false
    next.status = status
  }
  if (!Object.keys(next).length) return true
  const { error } = await db.from('website_inquiries').update(next).eq('id', id)
  if (error) {
    if (isMissingRelationError(error) || isUndefinedColumnError(error)) return false
    throw error
  }
  return true
}


function functionUrl(query = ''): string | null {
  const cfg = getSupabaseRuntimeConfig()
  if (!isSupabaseConfigured() || !cfg.url) return null
  return `${cfg.url.replace(/\/$/, '')}/functions/v1/lead-intake${query}`
}

export type LeadCaptcha = { provider: 'turnstile'; site_key: string }
export type LeadFormSetup = { token: string; captcha: LeadCaptcha | null }

/** Reads the form-token answer; only a well formed Turnstile site key is kept. */
export function parseFormSetup(body: unknown): LeadFormSetup {
  const b = (body && typeof body === 'object' ? body : {}) as { form_token?: unknown; captcha?: unknown }
  const token = typeof b.form_token === 'string' ? b.form_token : ''
  const c = (b.captcha && typeof b.captcha === 'object' ? b.captcha : null) as { provider?: unknown; site_key?: unknown } | null
  const captcha =
    c && c.provider === 'turnstile' && typeof c.site_key === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(c.site_key)
      ? { provider: 'turnstile' as const, site_key: c.site_key }
      : null
  return { token, captcha }
}

/** A form token (and the CAPTCHA to show, if any) from lead-intake; empty when the function is not there. */
export async function fetchLeadFormSetup(): Promise<LeadFormSetup> {
  const url = functionUrl('?form_token=1')
  if (!url) return { token: '', captcha: null }
  try {
    const res = await fetch(url, { headers: { apikey: getSupabaseRuntimeConfig().anonKey }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { token: '', captcha: null }
    return parseFormSetup(await res.json())
  } catch {
    return { token: '', captcha: null }
  }
}

/** A form token from lead-intake, or '' when the function is not there yet. */
export async function fetchLeadFormToken(): Promise<string> {
  return (await fetchLeadFormSetup()).token
}

/** UTM values and the page, from the address the visitor landed on. */
export function pageUtm(href: string): Record<string, string> {
  try {
    const u = new URL(href)
    const out: Record<string, string> = { page_url: `${u.origin}${u.pathname}` }
    for (const k of ['source', 'medium', 'campaign', 'term', 'content']) {
      const v = u.searchParams.get(`utm_${k}`)
      if (v) out[`utm_${k}`] = v
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Sends a lead through lead-intake, the only way a public enquiry is stored
 * (signed-out visitors cannot insert into website_inquiries). True when it was taken.
 */
export async function sendLead(lead: Record<string, unknown>, formToken: string, captchaToken = ''): Promise<boolean> {
  const url = functionUrl()
  if (!url || !formToken) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { apikey: getSupabaseRuntimeConfig().anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...lead, form_token: formToken, ...(captchaToken ? { captcha_token: captchaToken } : {}) }),
      signal: AbortSignal.timeout(20_000),
    })
    await res.body?.cancel()
    return res.ok
  } catch {
    return false
  }
}

/**
 * The public contact form's one submit path. With Supabase on, the enquiry
 * goes to lead-intake only: if that fails the visitor gets the email link,
 * never a direct insert into website_inquiries. Local mode (no Supabase)
 * keeps the in-browser store for demos.
 */
export async function submitPublicEnquiry(
  form: WebsiteInquiryInput,
  extra: { honeypot: string; formToken: string; captchaToken: string; href: string },
): Promise<boolean> {
  if (!isSupabaseConfigured()) return (await submitWebsiteInquiry(form)).stored
  return sendLead({ ...form, channel: 'website_form', website: extra.honeypot, ...pageUtm(extra.href) }, extra.formToken, extra.captchaToken)
}
