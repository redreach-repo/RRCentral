/**
 * Phase 1B channel-agnostic alerts (migration 20261373090200, function alert-router).
 * Each member picks, per alert, in-app / WhatsApp / Telegram / email. The
 * database queues one row per person, alert and channel (unique), so the same
 * alert never fires twice; the worker sends each queued row once.
 */
import { db } from './db'
import { getSupabaseClient } from './supabaseConfig'
import { isMissingFunctionError, isMissingRelationError } from './errors'
import type { UserRole } from './types'

export type AlertChannel = 'in_app' | 'whatsapp' | 'telegram' | 'email'
export type AlertEvent = 'quote_approved' | 'client_message' | 'invoice_overdue'

export const ALERT_CHANNELS: { id: AlertChannel; label: string }[] = [
  { id: 'in_app', label: 'In the app' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'email', label: 'Email' },
]

export const ALERT_EVENTS: { id: AlertEvent; label: string; hint: string; roles: UserRole[] }[] = [
  { id: 'quote_approved', label: 'Quote approved', hint: 'A client accepts or signs a quote', roles: ['admin', 'manager', 'sales'] },
  { id: 'client_message', label: 'New client message', hint: 'A WhatsApp message comes in or a client replies on a ticket', roles: ['admin', 'manager'] },
  { id: 'invoice_overdue', label: 'Overdue invoice', hint: 'An invoice passes its due date unpaid (once per invoice)', roles: ['admin', 'manager'] },
]

export type AlertPrefs = Record<AlertEvent, AlertChannel[]> & { whatsappPhone: string }

export const DEFAULT_ALERT_PREFS: AlertPrefs = {
  quote_approved: ['in_app'],
  client_message: ['in_app'],
  invoice_overdue: ['in_app'],
  whatsappPhone: '',
}

const CHANNEL_IDS = ALERT_CHANNELS.map((c) => c.id)

export function cleanChannels(raw: unknown): AlertChannel[] {
  const list = Array.isArray(raw) ? raw.map(String) : []
  return CHANNEL_IDS.filter((c) => list.includes(c))
}

/** +9715..., 8 to 15 digits; spaces, dashes and brackets dropped. '' stays ''. */
export function cleanPhone(raw: string): string | null {
  const v = raw.replace(/[\s\-()]/g, '')
  if (!v) return ''
  return /^\+?[0-9]{8,15}$/.test(v) ? v : null
}

/** The alerts a role can receive (Sales never get money or client message alerts). */
export function eventsForRole(role: UserRole) {
  return ALERT_EVENTS.filter((e) => e.roles.includes(role))
}

export function prefsFromRow(r: Record<string, unknown> | null | undefined): AlertPrefs {
  if (!r) return { ...DEFAULT_ALERT_PREFS }
  return {
    quote_approved: cleanChannels(r.quote_approved),
    client_message: cleanChannels(r.client_message),
    invoice_overdue: cleanChannels(r.invoice_overdue),
    whatsappPhone: String(r.whatsapp_phone || ''),
  }
}

/** null while the migration is not applied. */
export async function loadAlertPrefs(appUserId: string): Promise<AlertPrefs | null> {
  const { data, error } = await db.from('alert_preferences').select('*').eq('user_id', appUserId).maybeSingle()
  if (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
  return prefsFromRow(data as Record<string, unknown> | null)
}

export async function saveAlertPrefs(appUserId: string, p: AlertPrefs): Promise<void> {
  const phone = cleanPhone(p.whatsappPhone)
  if (phone === null) throw new Error('Enter the WhatsApp number with country code, for example +971501234567')
  const wantsWa = ALERT_EVENTS.some((e) => p[e.id].includes('whatsapp'))
  if (wantsWa && !phone) throw new Error('Add your WhatsApp number to get alerts there')
  const { error } = await db.from('alert_preferences').upsert(
    {
      user_id: appUserId,
      quote_approved: cleanChannels(p.quote_approved),
      client_message: cleanChannels(p.client_message),
      invoice_overdue: cleanChannels(p.invoice_overdue),
      whatsapp_phone: phone,
    },
    { onConflict: 'user_id' },
  )
  if (error) throw error
}

export type InAppAlert = {
  id: string
  event: AlertEvent
  title: string
  body: string
  link: string
  createdAt: string
  read: boolean
}

export async function listInAppAlerts(limit = 30): Promise<InAppAlert[] | null> {
  const { data, error } = await db
    .from('alert_deliveries')
    .select('id, event_type, title, body, link, created_at, read_at')
    .eq('channel', 'in_app')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }
  return ((data || []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    event: String(r.event_type) as AlertEvent,
    title: String(r.title || ''),
    body: String(r.body || ''),
    link: String(r.link || ''),
    createdAt: String(r.created_at || ''),
    read: !!r.read_at,
  }))
}

export async function markAlertsRead(ids?: string[]): Promise<void> {
  const { error } = await db.rpc('rr_alert_mark_read', { p_ids: ids && ids.length ? ids : null })
  if (error && !isMissingFunctionError(error)) throw error
}

export type DeliveryStatusRow = { channel: AlertChannel; status: string; error: string; createdAt: string; title: string }

/** My last WhatsApp / Telegram / email deliveries, to see why one did not arrive. */
export async function recentDeliveries(appUserId: string): Promise<DeliveryStatusRow[]> {
  const { data, error } = await db
    .from('alert_deliveries')
    .select('channel, status, error, created_at, title')
    .eq('user_id', appUserId)
    .neq('channel', 'in_app')
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) return []
  return ((data || []) as Record<string, unknown>[]).map((r) => ({
    channel: String(r.channel) as AlertChannel,
    status: String(r.status),
    error: String(r.error || ''),
    createdAt: String(r.created_at || ''),
    title: String(r.title || ''),
  }))
}

/** Admins and managers: run the sender now instead of waiting for the schedule. */
export async function sendQueuedAlertsNow(): Promise<{ sent: number; failed: number; skipped: number }> {
  const { data, error } = await getSupabaseClient().functions.invoke('alert-router', { body: {} })
  if (error) throw error
  const r = (data || {}) as Record<string, unknown>
  return { sent: Number(r.sent) || 0, failed: Number(r.failed) || 0, skipped: Number(r.skipped) || 0 }
}
