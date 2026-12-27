/**
 * The One-Link client page: reads a signed link token from the address and
 * calls the client-link function. No sign in; the server checks the token,
 * the link record and the client and project it is scoped to.
 */
import { getSupabaseClient, isSupabaseConfigured } from './supabaseConfig'

export type ShareQuote = {
  id: string
  reference: string
  date: string
  valid_until: string | null
  description: string
  amount: number
  currency: string
  state: 'approved' | 'waiting' | 'closed'
  signed_by: string
  signed_at: string | null
}

export type ShareView = {
  company: string
  client: string
  label: string
  expires_at: string
  allow_approve: boolean
  project: { code: string; name: string; status: string; starts_on: string | null; ends_on: string | null; site: string } | null
  quotes: ShareQuote[]
  invoices: { id: string; reference: string; date: string; amount: number; currency: string; paid: boolean; payment_terms: string | null }[]
  milestones: { id: string; label: string; pct: number; amount: number; due_on: string | null; status: string; invoice_reference: string }[]
  updates: { id: string; update_date: string; title: string; body: string; progress_pct: number | null }[]
  files: { id: string; kind: string; title: string; caption: string; taken_on: string | null; revision: string; mime_type: string; url: string | null }[]
}

export type ShareResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string }

const TOKEN = /^hm1\.[A-Za-z0-9_-]{10,600}\.[A-Za-z0-9_-]{20,100}$/

/** Token from `#t=...` (preferred, never sent to the web server) or `?t=...`. */
export function tokenFromLocation(hash: string, search: string): string {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('t') || ''
  const fromQuery = new URLSearchParams(search).get('t') || ''
  const t = (fromHash || fromQuery).trim()
  return TOKEN.test(t) ? t : ''
}

export function shareProblemTitle(status: number): string {
  if (status === 410) return 'This link has ended'
  if (status === 403) return 'This link does not open anything'
  if (status === 429) return 'Too many tries'
  return 'The page could not load'
}

export async function callClientLink<T = ShareView>(token: string, body: Record<string, unknown> = {}): Promise<ShareResult<T>> {
  if (!token) return { ok: false, status: 403, message: 'This link is not complete. Ask for a new one.' }
  if (!isSupabaseConfigured()) return { ok: false, status: 503, message: 'Client links only work when the app is connected to the cloud.' }
  const { data, error } = await getSupabaseClient().functions.invoke('client-link', { body: { action: 'view', token, ...body } })
  if (error) {
    const ctx = (error as { context?: Response }).context
    let message = 'Please try again later.'
    try {
      const b = await ctx?.json()
      if (b?.error) message = String(b.error)
    } catch {
      // keep the plain message
    }
    return { ok: false, status: ctx?.status || 500, message }
  }
  return { ok: true, data: data as T }
}
