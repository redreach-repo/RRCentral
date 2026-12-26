import { db } from '../db'
import { isSupabaseConfigured } from '../supabaseConfig'
import { invokeFn } from './invoke'
import { toWaNumber, type WaDirection, type WaShareDoc, type WaStatus } from './whatsappCloud'

export type WaMessage = {
  id: string
  client_id: string | null
  contact_phone: string
  contact_name: string
  direction: WaDirection
  channel: 'cloud_api' | 'wa_me'
  template_name: string
  body_text: string
  media_url: string
  media_type: string
  status: WaStatus
  error_text: string
  doc_type: string
  doc_ref: string
  user_id: string | null
  created_at: string
}

export type WaConfig = {
  id: string
  phone_number_id: string
  waba_id: string
  display_phone: string
  token_last4: string
  is_active: boolean
  last_tested_at: string | null
  last_test_status: 'untested' | 'ok' | 'failed'
  last_test_message: string
  last_webhook_at: string | null
}

const COLS = 'id, client_id, contact_phone, contact_name, direction, channel, template_name, body_text, media_url, media_type, status, error_text, doc_type, doc_ref, user_id, created_at'

/** One conversation: by client, or by phone number when the client is not known. */
export async function listWaMessages(filter: { clientId?: string; phone?: string }, limit = 200): Promise<WaMessage[]> {
  if (!isSupabaseConfigured()) return []
  let q = db.from('whatsapp_messages').select(COLS).order('created_at', { ascending: true }).limit(limit)
  if (filter.clientId) q = q.eq('client_id', filter.clientId)
  else if (filter.phone) q = q.eq('contact_phone', filter.phone)
  else return []
  const { data, error } = await q
  if (error) throw error
  return (data || []) as WaMessage[]
}

export type WaConversation = { key: string; phone: string; clientId: string | null; name: string; last: WaMessage; unanswered: boolean }

/** The shared inbox: latest message per conversation, newest first. */
export async function listWaConversations(limit = 500): Promise<WaConversation[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db.from('whatsapp_messages').select(COLS).order('created_at', { ascending: false }).limit(limit)
  if (error) throw error
  const seen = new Map<string, WaConversation>()
  for (const m of (data || []) as WaMessage[]) {
    const key = m.client_id || m.contact_phone
    if (seen.has(key)) continue
    seen.set(key, { key, phone: m.contact_phone, clientId: m.client_id, name: m.contact_name || m.contact_phone, last: m, unanswered: m.direction === 'inbound' })
  }
  return [...seen.values()]
}

/**
 * Log "I opened WhatsApp to this client" (wa.me). It goes on the client timeline.
 * Best effort: a missing table or client never blocks the share itself.
 */
export async function logWaMeTouchpoint(input: {
  phone: string
  body: string
  clientId?: string | null
  clientName?: string
  docType?: WaShareDoc
  docRef?: string
  userId?: string | null
  countryCode?: string
}): Promise<void> {
  if (!isSupabaseConfigured()) return
  const phone = toWaNumber(input.phone, input.countryCode)
  if (!/^\d{6,15}$/.test(phone) || !input.userId) return
  try {
    let clientId = input.clientId || null
    if (!clientId && input.clientName) {
      const { data } = await db.from('clients').select('id').eq('company_name', input.clientName).limit(1)
      clientId = data?.[0]?.id || null
    }
    await db.from('whatsapp_messages').insert({
      client_id: clientId,
      contact_phone: phone,
      contact_name: input.clientName || '',
      direction: 'outbound',
      channel: 'wa_me',
      status: 'sent',
      body_text: input.body.slice(0, 4096),
      doc_type: input.docType || '',
      doc_ref: input.docRef || '',
      user_id: input.userId,
    })
  } catch {
    // The share already opened; the touchpoint is a nice-to-have.
  }
}

export type WaSendRequest = {
  client_id?: string | null
  to: string
  kind: 'text' | 'template'
  text?: string
  template?: string
  language?: string
  params?: string[]
  doc_type?: WaShareDoc
  doc_ref?: string
}

/** Sends one message after the person pressed Send. confirm is always set here, by the click. */
export async function sendWhatsApp(req: WaSendRequest): Promise<{ ok: boolean }> {
  return invokeFn('whatsapp-cloud-send', { ...req, confirm: true })
}

export async function getWaConfig(): Promise<{ config: WaConfig | null; webhook_url: string }> {
  return invokeFn('integration-manage', { action: 'whatsapp_get' })
}
export async function saveWaConfig(input: { phone_number_id: string; waba_id: string; access_token?: string; app_secret?: string; rotate_verify_token?: boolean }) {
  return invokeFn<{ config: WaConfig; verify_token?: string; webhook_url: string }>('integration-manage', { action: 'whatsapp_save', ...input })
}
export async function testWaConfig() {
  return invokeFn<{ ok: boolean; message: string; config: WaConfig }>('integration-manage', { action: 'whatsapp_test' })
}
export async function disconnectWa() {
  return invokeFn('integration-manage', { action: 'whatsapp_disconnect' })
}
