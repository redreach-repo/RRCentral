import { db } from '../db'
import { isSupabaseConfigured } from '../supabaseConfig'
import { invokeFn } from './invoke'
import { toWaNumber, type WaDirection, type WaShareDoc, type WaStatus } from './whatsappCloud'

export type WaSource = 'cloud_api' | 'business_app' | 'history' | 'wa_me'

export type WaMessage = {
  id: string
  /** The business number this message belongs to (null for wa.me touchpoints). */
  account_id?: string | null
  source?: WaSource
  contact_user_id?: string
  edited_at?: string | null
  revoked_at?: string | null
  original_body_text?: string
  is_history?: boolean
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

const OLD_COLS = 'id, client_id, contact_phone, contact_name, direction, channel, template_name, body_text, media_url, media_type, status, error_text, doc_type, doc_ref, user_id, created_at'
const COLS = `${OLD_COLS}, account_id, source, contact_user_id, edited_at, revoked_at, original_body_text, is_history`

/** Runs a message query with the multi number columns, or the old columns while that SQL is not on the database yet. */
async function selectMessages(build: (cols: string) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>): Promise<WaMessage[]> {
  let r = await build(COLS)
  if (r.error && (r.error.code === '42703' || /column .* does not exist/i.test(r.error.message))) r = await build(OLD_COLS)
  if (r.error) throw r.error
  return (r.data || []) as WaMessage[]
}

/** One conversation: by client, by phone number or by WhatsApp user ID, optionally on one business number. */
export async function listWaMessages(filter: { clientId?: string; phone?: string; contactUserId?: string; accountId?: string | null }, limit = 200): Promise<WaMessage[]> {
  if (!isSupabaseConfigured()) return []
  if (!filter.clientId && !filter.phone && !filter.contactUserId) return []
  return selectMessages((cols) => {
    let q = db.from('whatsapp_messages').select(cols).order('created_at', { ascending: true }).limit(limit)
    if (filter.clientId) q = q.eq('client_id', filter.clientId)
    else if (filter.phone) q = q.eq('contact_phone', filter.phone)
    else q = q.eq('contact_user_id', filter.contactUserId || '')
    if (filter.accountId) q = q.eq('account_id', filter.accountId)
    return q
  })
}

export type WaConversation = {
  key: string
  phone: string
  contactUserId: string
  clientId: string | null
  accountId: string | null
  name: string
  last: WaMessage
  unanswered: boolean
}

/** The conversation key: the business number plus the client, phone or WhatsApp user ID. */
export function waConversationKey(m: Pick<WaMessage, 'account_id' | 'client_id' | 'contact_phone' | 'contact_user_id'>): string {
  return `${m.account_id || 'wa'}:${m.client_id || m.contact_phone || m.contact_user_id || ''}`
}

/** Groups messages (newest first) into conversations, one per business number and contact. */
export function groupConversations(rows: WaMessage[]): WaConversation[] {
  const seen = new Map<string, WaConversation>()
  for (const m of rows) {
    const key = waConversationKey(m)
    if (seen.has(key)) continue
    seen.set(key, {
      key,
      phone: m.contact_phone,
      contactUserId: m.contact_user_id || '',
      clientId: m.client_id,
      accountId: m.account_id || null,
      name: m.contact_name || (m.contact_phone ? `+${m.contact_phone}` : m.contact_user_id || 'Unknown'),
      last: m,
      unanswered: m.direction === 'inbound',
    })
  }
  return [...seen.values()]
}

/** The shared inbox: latest message per conversation, newest first. Only numbers the person may read come back. */
export async function listWaConversations(limit = 500): Promise<WaConversation[]> {
  if (!isSupabaseConfigured()) return []
  const rows = await selectMessages((cols) => db.from('whatsapp_messages').select(cols).order('created_at', { ascending: false }).limit(limit))
  return groupConversations(rows)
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
  /** The business number to send from. Replies always go out from the thread's own number. */
  account_id?: string | null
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

export type WaAccount = WaConfig & {
  tenant_id: string
  scope: 'company' | 'user'
  owner_user_id: string | null
  owner_name: string
  connection_method: 'manual' | 'embedded_signup'
  onboarding_type: 'cloud_api' | 'coexistence'
  is_on_biz_app: boolean
  platform_type: string
  verified_name: string
  label: string
  admin_visibility: 'owner_only' | 'admins_read'
  contacts_sync_requested_at: string | null
  history_sync_requested_at: string | null
  history_sync_progress: number
  history_shared: boolean | null
  sync_deadline_at: string | null
  status: 'connected' | 'needs_attention' | 'disconnected' | 'offboarded'
  disconnected_at: string | null
  disconnection_reason: string
  token_expires_at: string | null
  created_at: string
}
export type WaMember = { account_id: string; user_id: string; can_send: boolean }
export type WaPerson = { id: string; name: string; email: string; role: string }
export type WaAccountsReply = {
  accounts: WaAccount[]
  members: WaMember[]
  people: WaPerson[]
  me: string
  is_admin: boolean
  embedded_signup_ready: boolean
  app_webhook_url: string
  manual_webhook_url?: string
}

/** The name shown for a business number: its label, else Meta's verified name, else the number. */
export function waAccountName(a: Pick<WaAccount, 'label' | 'verified_name' | 'display_phone' | 'phone_number_id'>): string {
  return a.label || a.verified_name || a.display_phone || `Number ${a.phone_number_id}`
}

/** The numbers this person may see (row level security decides), with owners and, for admins, members. */
export async function listWaAccounts(): Promise<WaAccountsReply> {
  return invokeFn<WaAccountsReply>('integration-manage', { action: 'whatsapp_accounts_list' })
}
/** Reads the visible numbers straight from the database (no Edge Function), for the inbox and the composer. */
export async function listVisibleWaAccounts(): Promise<WaAccount[]> {
  if (!isSupabaseConfigured()) return []
  const { data, error } = await db
    .from('tenant_whatsapp_configs')
    .select('id, phone_number_id, display_phone, verified_name, label, scope, owner_user_id, is_active, status, onboarding_type, connection_method')
    .order('created_at', { ascending: true })
  if (error) return []
  return (data || []) as unknown as WaAccount[]
}
export async function startWaSignup(scope: 'company' | 'user') {
  return invokeFn<{ state: string; expires_in: number }>('integration-manage', { action: 'whatsapp_signup_start', scope })
}
export type WaSignupComplete = { ok?: boolean; account?: WaAccount; notes?: string[]; needs_pick?: boolean; numbers?: { id: string; display_phone_number: string; verified_name: string }[] }
export async function completeWaSignup(input: { state: string; scope: 'company' | 'user'; code?: string; waba_id?: string; phone_number_id?: string; business_id?: string; finish_event?: string }) {
  return invokeFn<WaSignupComplete>('integration-manage', { action: 'whatsapp_signup_complete', ...input })
}
export async function updateWaAccount(input: { account_id: string; label?: string; admin_visibility?: 'owner_only' | 'admins_read'; is_active?: boolean }) {
  return invokeFn<{ account: WaAccount }>('integration-manage', { action: 'whatsapp_account_update', ...input })
}
export async function setWaMembers(account_id: string, members: { user_id: string; can_send: boolean }[]) {
  return invokeFn<{ members: WaMember[] }>('integration-manage', { action: 'whatsapp_account_members_set', account_id, members })
}
export async function testWaAccount(account_id: string) {
  return invokeFn<{ ok: boolean; message: string; account: WaAccount }>('integration-manage', { action: 'whatsapp_account_test', account_id })
}
export async function disconnectWaAccount(account_id: string) {
  return invokeFn<{ ok: boolean; phone_hint?: string }>('integration-manage', { action: 'whatsapp_account_disconnect', account_id })
}
export async function retryWaSync(account_id: string) {
  return invokeFn<{ ok: boolean; notes: string[] }>('integration-manage', { action: 'whatsapp_account_sync_retry', account_id })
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
