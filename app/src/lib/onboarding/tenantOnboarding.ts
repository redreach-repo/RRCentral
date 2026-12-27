/**
 * Gated company signup: Register Interest (public), Red Reach approval
 * (platform admins only) and the /setup/:token onboarding.
 *
 * Public calls go to the tenant-signup Edge Function; admin actions go to
 * tenant-admin with the admin's own session. Every database check (platform
 * admin, single-use invite, tenant lock) lives in Postgres, so these helpers
 * hold no secrets.
 */
import { useEffect, useState } from 'react'
import { getSupabaseClient, isSupabaseConfigured } from '../supabaseConfig'
import { INDUSTRY_PRESETS, type PresetId } from '../phase4/presets'

export const TEAM_SIZES = ['1-5', '6-20', '21-50', '50+'] as const
export type TeamSize = (typeof TEAM_SIZES)[number]

export const INDUSTRY_OPTIONS: Array<{ value: PresetId | 'other'; label: string }> = [
  ...INDUSTRY_PRESETS.map((p) => ({ value: p.id, label: p.label })),
  { value: 'other', label: 'Other' },
]

export const CURRENCIES = ['AED', 'SAR', 'QAR', 'OMR', 'KWD', 'BHD', 'USD', 'EUR', 'GBP', 'INR', 'PKR'] as const
export const COUNTRIES = [
  'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Oman', 'Kuwait', 'Bahrain',
  'India', 'Pakistan', 'United Kingdom', 'United States', 'Other',
] as const
const CURRENCY_BY_COUNTRY: Record<string, string> = {
  'United Arab Emirates': 'AED', 'Saudi Arabia': 'SAR', Qatar: 'QAR', Oman: 'OMR', Kuwait: 'KWD',
  Bahrain: 'BHD', India: 'INR', Pakistan: 'PKR', 'United Kingdom': 'GBP', 'United States': 'USD',
}
export function currencyForCountry(country: string, fallback = 'AED'): string {
  return CURRENCY_BY_COUNTRY[country] || fallback
}

export const REQUEST_RECEIVED = 'Request received. Our team will review and email your workspace invite shortly.'

export type SignupForm = {
  company_name: string
  industry: string
  team_size: string
  country: string
  currency: string
  contact_name: string
  work_email: string
  phone: string
  current_tools: string
}

export const EMPTY_SIGNUP: SignupForm = {
  company_name: '',
  industry: 'trading',
  team_size: '1-5',
  country: 'United Arab Emirates',
  currency: 'AED',
  contact_name: '',
  work_email: '',
  phone: '',
  current_tools: '',
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Same checks the server makes, so people see the problem before sending. */
export function signupFormProblem(f: SignupForm): string {
  if (f.company_name.trim().length < 2) return 'Enter your company name'
  if (!(TEAM_SIZES as readonly string[]).includes(f.team_size)) return 'Pick your team size'
  if (f.contact_name.trim().length < 2) return 'Enter your full name'
  if (!EMAIL.test(f.work_email.trim())) return 'Enter a valid work email'
  if (f.phone.trim() && !/^\+?[0-9 ()-]{6,40}$/.test(f.phone.trim())) return 'Enter a valid phone or WhatsApp number'
  return ''
}

export const MIN_PASSWORD = 10
export function passwordProblem(password: string, confirm?: string): string {
  if (password.length < MIN_PASSWORD) return `Use a password of at least ${MIN_PASSWORD} characters`
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Use letters and numbers in your password'
  if (confirm !== undefined && confirm !== password) return 'The two passwords do not match'
  return ''
}

export function isSetupToken(token: string | undefined): token is string {
  return typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)
}

type Result<T> = { ok: true; data: T } | { ok: false; status: number; message: string; state?: string }

async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<Result<T>> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, message: 'This only works when the app is connected to the cloud.' }
  try {
    const { data, error } = await getSupabaseClient().functions.invoke(fn, { body })
    if (error) {
      const ctx = (error as { context?: Response }).context
      let message = 'Connection lost. Please try again.'
      let state: string | undefined
      try {
        const b = await ctx?.json()
        if (b?.error) message = String(b.error)
        if (b?.state) state = String(b.state)
      } catch {
        // keep the plain message
      }
      return { ok: false, status: ctx?.status || 0, message, state }
    }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, status: 0, message: 'Connection lost. Please try again.' }
  }
}

export function submitSignup(form: SignupForm, extra: { website: string; started_at: number }) {
  return invoke<{ ok: true; message: string }>('tenant-signup', { action: 'register', ...form, ...extra })
}

export type InviteInfo = {
  state: 'ok'
  company_name: string
  email: string
  contact_name: string
  industry_preset: string
  currency: string
  country: string
  expires_at: string
}
export function checkInvite(token: string) {
  return invoke<InviteInfo>('tenant-signup', { action: 'invite_check', token })
}
export function acceptInvite(token: string, password: string, name: string) {
  return invoke<{ ok: true; email: string; company_name: string }>('tenant-signup', { action: 'invite_accept', token, password, name })
}

// ---- Platform admin side ----------------------------------------------------

export type SignupStatus = 'pending' | 'approved' | 'declined' | 'info_requested'
export type SignupRequest = SignupForm & {
  id: string
  status: SignupStatus
  review_note: string
  reviewed_by: string
  reviewed_at: string | null
  provisioned_tenant_id: string | null
  created_at: string
}

export type PlatformCompany = {
  tenant_id: string
  name: string
  slug: string
  industry_preset: string
  status: string
  is_platform_admin: boolean
  user_count: number
  created_at: string
  setup_done: boolean
  invite_email: string
}

export async function listSignupRequests(): Promise<SignupRequest[]> {
  const { data, error } = await getSupabaseClient()
    .from('tenant_signup_requests')
    .select('id, company_name, industry, team_size, country, currency, contact_name, work_email, phone, current_tools, status, review_note, reviewed_by, reviewed_at, provisioned_tenant_id, created_at')
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw new Error(error.message)
  return (data || []) as SignupRequest[]
}

export async function countPendingSignups(): Promise<number> {
  const { count, error } = await getSupabaseClient()
    .from('tenant_signup_requests')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending')
  if (error) return 0
  return count || 0
}

export async function listPlatformCompanies(): Promise<PlatformCompany[]> {
  const { data, error } = await getSupabaseClient().rpc('rr_platform_companies')
  if (error) throw new Error(error.message)
  return (data || []) as PlatformCompany[]
}

export type InviteReply = { ok: true; invite_url: string; expires_at: string; email: string; emailed: boolean; tenant_id?: string }
export function approveSignup(requestId: string, industryPreset: string | null) {
  return invoke<InviteReply>('tenant-admin', { action: 'approve', request_id: requestId, industry_preset: industryPreset })
}
export function reviewSignup(requestId: string, action: 'info' | 'decline', note: string) {
  return invoke<{ ok: true; status: SignupStatus; emailed: boolean }>('tenant-admin', { action, request_id: requestId, note })
}
export function reissueInvite(tenantId: string) {
  return invoke<InviteReply>('tenant-admin', { action: 'reissue', tenant_id: tenantId })
}
export function setCompanyStatus(tenantId: string, status: 'active' | 'suspended') {
  return invoke<{ ok: true; status: string }>('tenant-admin', { action: 'set_status', tenant_id: tenantId, status })
}

/** True only for admins of the platform workspace (database decides). */
export function usePlatformAdmin(): boolean {
  const [yes, setYes] = useState(false)
  useEffect(() => {
    if (!isSupabaseConfigured()) return
    let live = true
    void Promise.resolve(getSupabaseClient().rpc('rr_is_platform_admin'))
      .then(({ data }) => {
        if (live) setYes(data === true)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return yes
}

export const STATUS_LABEL: Record<SignupStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Declined',
  info_requested: 'Info requested',
}
