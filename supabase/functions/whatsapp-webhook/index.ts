/**
 * WhatsApp Business Cloud API webhook for every connected number.
 *
 *   App level (Embedded Signup, Tech Provider):
 *     https://<project>.supabase.co/functions/v1/whatsapp-webhook
 *     GET checks hub.verify_token against META_WEBHOOK_VERIFY_TOKEN.
 *     POST must be signed (X-Hub-Signature-256) with META_APP_SECRET.
 *   Per tenant (manual credentials, kept for Meta's test number):
 *     https://<project>.supabase.co/functions/v1/whatsapp-webhook?tenant=<tenant id>
 *     GET and POST use that tenant's own verify token and app secret, and only
 *     ever reach that tenant's numbers.
 *
 * Every change is routed by value.metadata.phone_number_id (globally unique) or,
 * for account_update, by the WABA id. The tenant always comes from the stored
 * number, never from the payload. Fields handled: messages (inbound and status
 * ticks), smb_message_echoes (sent from the phone app, edits, deletes),
 * smb_app_state_sync (phone contacts), history (chat history import) and
 * account_update (disconnected or offboarded).
 *
 * It never replies on its own: replies need a person pressing Send.
 * verify_jwt is off (Meta cannot send a Supabase JWT); the signature is the guard.
 * Secrets: HM_SECRET_BOX_KEY, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import {
  isDisconnectEvent,
  nextStatus,
  openSecret,
  parseWebhookEvents,
  toWaNumber,
  verifyChallenge,
  verifyMetaSignature,
  WA_COEX_FIRST_CONTACT,
} from "../_shared/phase4.bundle.js"
import { UUID, type WaWebhookEventsT } from "../_shared/whatsappAccounts.ts"

const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain" } })
const MAX_BODY = 1_000_000
const BATCH = 500

type Account = { id: string; tenant_id: string; phone_number_id: string; display_phone: string; is_active: boolean; onboarding_type: string; history_sync_progress: number; history_shared: boolean | null }
type Row = Record<string, unknown>

const phoneOk = (v: string) => /^[0-9]{6,15}$/.test(v)
const digits = (v: string) => String(v || "").replace(/\D/g, "")

/** Finds clients of a tenant by mobile number, and phone app contact names, loaded once per tenant / number. */
class Matcher {
  private books = new Map<string, { id: string; name: string; num: string }[]>()
  private names = new Map<string, Map<string, string>>()
  constructor(private svc: SupabaseClient) {}
  async client(tenant: string, phone: string): Promise<{ id: string; name: string } | null> {
    if (!phone) return null
    let book = this.books.get(tenant)
    if (!book) {
      const { data } = await this.svc.from("clients").select("id, company_name, mobile").eq("tenant_id", tenant).neq("mobile", "").limit(10000)
      book = (data || []).map((c) => ({ id: c.id, name: c.company_name, num: toWaNumber(String(c.mobile || "")) }))
      this.books.set(tenant, book)
    }
    const hit = book.find((c) => c.num === phone)
    return hit ? { id: hit.id, name: hit.name } : null
  }
  async contactName(accountId: string, phone: string, userId: string): Promise<string> {
    let m = this.names.get(accountId)
    if (!m) {
      m = new Map()
      const { data } = await this.svc.from("whatsapp_app_contacts").select("phone_number, user_id, full_name").eq("account_id", accountId).eq("removed", false).limit(20000)
      for (const c of data || []) {
        if (c.phone_number) m.set(c.phone_number, c.full_name)
        if (c.user_id) m.set(c.user_id, c.full_name)
      }
      this.names.set(accountId, m)
    }
    return (phone && m.get(phone)) || (userId && m.get(userId)) || ""
  }
}

/** Insert in batches; a Meta id already stored (live, history or our own send) is skipped. */
async function upsertMessages(svc: SupabaseClient, rows: Row[]) {
  for (let i = 0; i < rows.length; i += BATCH) {
    await svc.from("whatsapp_messages").upsert(rows.slice(i, i + BATCH), { onConflict: "tenant_id,wa_message_id", ignoreDuplicates: true })
  }
}

Deno.serve(withErrorLog("whatsapp-webhook", async (req) => {
  const url = new URL(req.url)
  const tenantParam = url.searchParams.get("tenant")
  if (req.method !== "GET" && req.method !== "POST") return text("Method not allowed", 405)
  const svc = serviceDb()

  // ---------------------------------------------------------------- per tenant manual URL
  let manual: { tenant: string; appSecret: string; verify: string } | null = null
  if (tenantParam !== null) {
    if (!UUID.test(tenantParam)) return text("Not found", 404)
    const { data: cfg } = await svc
      .from("tenant_whatsapp_configs")
      .select("id, app_secret, webhook_verify_token")
      .eq("tenant_id", tenantParam)
      .eq("connection_method", "manual")
      .eq("is_active", true)
      .not("app_secret", "is", null)
      .order("created_at", { ascending: true })
      .limit(1)
    const row = cfg?.[0]
    if (!row) return text("Not found", 404)
    const key = await secretBoxKey()
    manual = {
      tenant: tenantParam,
      appSecret: await openSecret(key, row.app_secret, tenantParam, "whatsapp"),
      verify: row.webhook_verify_token ? await openSecret(key, row.webhook_verify_token, tenantParam, "whatsapp") : "",
    }
  }

  if (req.method === "GET") {
    const verify = manual ? manual.verify : (Deno.env.get("META_WEBHOOK_VERIFY_TOKEN") || "").trim()
    const challenge = verifyChallenge(url.searchParams, verify)
    return challenge ? text(challenge) : text("Forbidden", 403)
  }

  const declared = Number(req.headers.get("Content-Length") || 0)
  if (declared > MAX_BODY) return text("Too large", 413)
  const raw = await req.text()
  if (raw.length > MAX_BODY) return text("Too large", 413)
  // A tenant's own app secret is only good on its own ?tenant= URL; the app level URL needs the platform secret.
  const secret = manual ? manual.appSecret : (Deno.env.get("META_APP_SECRET") || "").trim()
  if (!secret || !(await verifyMetaSignature(secret, raw, req.headers.get("X-Hub-Signature-256")))) return text("Invalid signature", 401)

  let payload: unknown = null
  try {
    payload = JSON.parse(raw)
  } catch {
    return text("ok")
  }
  const ev = parseWebhookEvents(payload) as WaWebhookEventsT

  // ---------------------------------------------------------------- route numbers
  const phoneIds = new Set<string>()
  for (const list of [ev.messages, ev.statuses, ev.echoes, ev.contacts, ev.history]) for (const x of list) if (x.phoneNumberId) phoneIds.add(x.phoneNumberId)
  const accounts = new Map<string, Account>()
  if (phoneIds.size) {
    let q = svc
      .from("tenant_whatsapp_configs")
      .select("id, tenant_id, phone_number_id, display_phone, is_active, onboarding_type, history_sync_progress, history_shared")
      .in("phone_number_id", [...phoneIds])
    if (manual) q = q.eq("tenant_id", manual.tenant)
    const { data } = await q
    for (const a of (data || []) as Account[]) if (a.is_active) accounts.set(a.phone_number_id, a)
  }
  const acc = (phoneNumberId: string) => accounts.get(phoneNumberId) || null
  const touched = new Set<string>()
  const matcher = new Matcher(svc)

  // ---------------------------------------------------------------- inbound messages
  const inbound: Row[] = []
  for (const m of ev.messages) {
    const a = acc(m.phoneNumberId)
    if (!a) continue
    touched.add(a.id)
    const phone = phoneOk(digits(m.from)) ? digits(m.from) : ""
    if (!phone && !m.fromUserId) continue
    const client = await matcher.client(a.tenant_id, phone)
    inbound.push({
      tenant_id: a.tenant_id,
      account_id: a.id,
      client_id: client?.id ?? null,
      contact_phone: phone,
      contact_user_id: m.fromUserId.slice(0, 128),
      contact_name: (m.name || (await matcher.contactName(a.id, phone, m.fromUserId))).slice(0, 200),
      direction: "inbound",
      channel: "cloud_api",
      source: "cloud_api",
      wa_message_id: m.waMessageId,
      body_text: m.text,
      media_url: m.mediaId ? `wa-media:${m.mediaId}` : "",
      media_type: m.type === "text" ? "" : m.type,
      status: "delivered",
      created_at: m.timestamp,
    })
  }
  await upsertMessages(svc, inbound)

  // ---------------------------------------------------------------- status ticks
  for (const s of ev.statuses) {
    const a = acc(s.phoneNumberId)
    if (!a) continue
    touched.add(a.id)
    if (s.errorCode === WA_COEX_FIRST_CONTACT) console.info("whatsapp-webhook: first contact limit on a Coexistence number (131060)")
    const { data: row } = await svc.from("whatsapp_messages").select("id, status").eq("tenant_id", a.tenant_id).eq("wa_message_id", s.waMessageId).maybeSingle()
    if (!row) continue
    const status = nextStatus(row.status, s.status)
    if (status !== row.status) await svc.from("whatsapp_messages").update({ status, error_text: s.error, updated_at: new Date().toISOString() }).eq("id", row.id)
  }
  for (const e of ev.errors) {
    if (e.code === WA_COEX_FIRST_CONTACT) console.info("whatsapp-webhook: first contact limit on a Coexistence number (131060)")
  }

  // ---------------------------------------------------------------- sent from the phone app (Coexistence)
  const echoes: Row[] = []
  for (const e of ev.echoes) {
    const a = acc(e.phoneNumberId)
    if (!a) continue
    touched.add(a.id)
    if (e.kind === "revoke") {
      await svc.from("whatsapp_messages").update({ revoked_at: e.timestamp, updated_at: new Date().toISOString() })
        .eq("tenant_id", a.tenant_id).eq("wa_message_id", e.originalMessageId).is("revoked_at", null)
      continue
    }
    if (e.kind === "edit") {
      const { data: orig } = await svc.from("whatsapp_messages").select("id, body_text, original_body_text").eq("tenant_id", a.tenant_id).eq("wa_message_id", e.originalMessageId).maybeSingle()
      if (orig) {
        await svc.from("whatsapp_messages").update({
          original_body_text: orig.original_body_text || orig.body_text,
          body_text: e.text,
          edited_at: e.timestamp,
          updated_at: new Date().toISOString(),
        }).eq("id", orig.id)
      }
      continue
    }
    const phone = phoneOk(e.to) ? e.to : ""
    if (!phone && !e.toUserId) continue
    const client = await matcher.client(a.tenant_id, phone)
    echoes.push({
      tenant_id: a.tenant_id,
      account_id: a.id,
      client_id: client?.id ?? null,
      contact_phone: phone,
      contact_user_id: e.toUserId.slice(0, 128),
      contact_name: (client?.name || (await matcher.contactName(a.id, phone, e.toUserId))).slice(0, 200),
      direction: "outbound",
      channel: "cloud_api",
      source: "business_app",
      wa_message_id: e.waMessageId,
      body_text: e.text,
      media_url: e.mediaId ? `wa-media:${e.mediaId}` : "",
      media_type: e.type === "text" ? "" : e.type,
      status: "sent",
      created_at: e.timestamp,
    })
  }
  // An echo of a message HighMast itself sent has the same Meta id and is skipped here.
  await upsertMessages(svc, echoes)

  // ---------------------------------------------------------------- phone app contacts
  const byAccount = new Map<string, Row[]>()
  for (const c of ev.contacts) {
    const a = acc(c.phoneNumberId)
    if (!a) continue
    touched.add(a.id)
    const list = byAccount.get(a.id) || []
    list.push({ phone_number: c.phoneNumber, user_id: c.userId, full_name: c.fullName, first_name: c.firstName, username: c.username, removed: c.removed })
    byAccount.set(a.id, list)
  }
  for (const [accountId, list] of byAccount) {
    for (let i = 0; i < list.length; i += BATCH) await svc.rpc("rr_wa_apply_contacts", { p_account: accountId, p_contacts: list.slice(i, i + BATCH) })
  }

  // ---------------------------------------------------------------- chat history import
  for (const h of ev.history) {
    const a = acc(h.phoneNumberId)
    if (!a) continue
    touched.add(a.id)
    const rows: Row[] = []
    const withMedia: { id: string; media: string; type: string }[] = []
    for (const m of h.messages) {
      const phone = phoneOk(m.contactPhone) ? m.contactPhone : ""
      if (!phone && !m.contactUserId) continue
      const client = await matcher.client(a.tenant_id, phone)
      rows.push({
        tenant_id: a.tenant_id,
        account_id: a.id,
        client_id: client?.id ?? null,
        contact_phone: phone,
        contact_user_id: m.contactUserId.slice(0, 128),
        contact_name: (client?.name || (await matcher.contactName(a.id, phone, m.contactUserId))).slice(0, 200),
        direction: m.direction,
        channel: "cloud_api",
        source: "history",
        is_history: true,
        wa_message_id: m.waMessageId,
        body_text: m.text,
        media_url: m.mediaId ? `wa-media:${m.mediaId}` : "",
        media_type: m.type === "text" ? "" : m.type,
        status: m.status,
        created_at: m.timestamp,
      })
      if (m.mediaId && m.type !== "media_placeholder") withMedia.push({ id: m.waMessageId, media: `wa-media:${m.mediaId}`, type: m.type })
    }
    await upsertMessages(svc, rows)
    // A later chunk may carry the media of an earlier placeholder.
    for (const w of withMedia) {
      await svc.from("whatsapp_messages").update({ media_url: w.media, media_type: w.type, updated_at: new Date().toISOString() })
        .eq("tenant_id", a.tenant_id).eq("wa_message_id", w.id).eq("media_type", "media_placeholder")
    }
    const patch: Row = {}
    if (h.declined) patch.history_shared = false
    if (h.progress >= 0) {
      const progress = Math.max(a.history_sync_progress || 0, h.progress)
      patch.history_sync_progress = progress
      a.history_sync_progress = progress
      if (progress >= 100 && !h.declined && a.history_shared !== false) patch.history_shared = true
    }
    if (Object.keys(patch).length) await svc.from("tenant_whatsapp_configs").update(patch).eq("id", a.id)
  }

  // ---------------------------------------------------------------- disconnected or offboarded
  for (const u of ev.accountUpdates) {
    if (!isDisconnectEvent(u.event) || !/^[0-9]{5,30}$/.test(u.wabaId)) continue
    const offboarded = /OFFBOARD/i.test(u.event)
    let q = svc
      .from("tenant_whatsapp_configs")
      .update({
        status: offboarded ? "offboarded" : "disconnected",
        is_active: false,
        access_token: null,
        registration_pin: null,
        disconnected_at: new Date().toISOString(),
        disconnection_reason: [u.event, u.reason, u.initiatedBy ? `by ${u.initiatedBy.toLowerCase()}` : ""].filter(Boolean).join(": ").slice(0, 300),
        updated_at: new Date().toISOString(),
      })
      .eq("waba_id", u.wabaId)
      .eq("connection_method", "embedded_signup")
    if (manual) q = q.eq("tenant_id", manual.tenant)
    await q
  }

  if (touched.size) await svc.from("tenant_whatsapp_configs").update({ last_webhook_at: new Date().toISOString() }).in("id", [...touched])
  return text("ok")
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
