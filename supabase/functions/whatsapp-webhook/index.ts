/**
 * Phase 4C: Meta WhatsApp Business Cloud API webhook, one URL per tenant:
 *   https://<project>.supabase.co/functions/v1/whatsapp-webhook?tenant=<tenant id>
 *
 * GET  answers Meta's verification challenge with the tenant's verify token.
 * POST is accepted only with a valid X-Hub-Signature-256 (HMAC SHA-256 of the
 *      raw body with the tenant's app secret). It stores inbound messages
 *      (linked to the client by phone number, and so on the client timeline)
 *      and status ticks (sent, delivered, read, failed; never backwards).
 *
 * It never replies on its own: replies need a person pressing Send.
 * verify_jwt is off (Meta cannot send a Supabase JWT); the signature is the guard.
 * Secret needed: HM_SECRET_BOX_KEY.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { nextStatus, openSecret, parseWebhook, toWaNumber, verifyChallenge, verifyMetaSignature } from "../_shared/phase4.bundle.js"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain" } })

Deno.serve(withErrorLog("whatsapp-webhook", async (req) => {
  const url = new URL(req.url)
  const tenant = url.searchParams.get("tenant") || ""
  if (!UUID.test(tenant)) return text("Not found", 404)
  if (req.method !== "GET" && req.method !== "POST") return text("Method not allowed", 405)

  const svc = serviceDb()
  const { data: cfg } = await svc
    .from("tenant_whatsapp_configs")
    .select("id, phone_number_id, app_secret, webhook_verify_token, is_active")
    .eq("tenant_id", tenant)
    .maybeSingle()
  if (!cfg || !cfg.is_active) return text("Not found", 404)
  const key = await secretBoxKey()

  if (req.method === "GET") {
    const verify = await openSecret(key, cfg.webhook_verify_token, tenant, "whatsapp")
    const challenge = verifyChallenge(url.searchParams, verify)
    return challenge ? text(challenge) : text("Forbidden", 403)
  }

  const raw = await req.text()
  if (raw.length > 1_000_000) return text("Too large", 413)
  const appSecret = await openSecret(key, cfg.app_secret, tenant, "whatsapp")
  const signed = await verifyMetaSignature(appSecret, raw, req.headers.get("X-Hub-Signature-256"))
  if (!signed) return text("Invalid signature", 401)

  let payload: unknown = null
  try {
    payload = JSON.parse(raw)
  } catch {
    return text("ok")
  }
  const { messages, statuses } = parseWebhook(payload)

  // Match inbound numbers to clients of this tenant by mobile number (numbers are
  // stored in many formats, so compare normalised digits). Loaded once, only when needed.
  let book: { id: string; name: string; num: string }[] | null = null
  const clientFor = new Map<string, { id: string; name: string } | null>()
  for (const m of messages) {
    if (m.phoneNumberId && m.phoneNumberId !== cfg.phone_number_id) continue
    if (!clientFor.has(m.from)) {
      if (!book) {
        const { data } = await svc.from("clients").select("id, company_name, mobile").eq("tenant_id", tenant).neq("mobile", "").limit(10000)
        book = (data || []).map((c) => ({ id: c.id, name: c.company_name, num: toWaNumber(String(c.mobile || "")) }))
      }
      const hit = book.find((c) => c.num === m.from)
      clientFor.set(m.from, hit ? { id: hit.id, name: hit.name } : null)
    }
    const client = clientFor.get(m.from)
    // Meta retries: a duplicate message id is refused by the unique index and skipped.
    await svc.from("whatsapp_messages").insert(
      {
        tenant_id: tenant,
        client_id: client?.id ?? null,
        contact_phone: m.from,
        contact_name: m.name,
        direction: "inbound",
        channel: "cloud_api",
        wa_message_id: m.waMessageId,
        body_text: m.text,
        media_url: m.mediaId ? `wa-media:${m.mediaId}` : "",
        media_type: m.type === "text" ? "" : m.type,
        status: "delivered",
        created_at: m.timestamp,
      },
    )
  }

  for (const s of statuses) {
    const { data: row } = await svc
      .from("whatsapp_messages")
      .select("id, status")
      .eq("tenant_id", tenant)
      .eq("wa_message_id", s.waMessageId)
      .maybeSingle()
    if (!row) continue
    const status = nextStatus(row.status, s.status)
    if (status !== row.status) {
      await svc.from("whatsapp_messages").update({ status, error_text: s.error, updated_at: new Date().toISOString() }).eq("id", row.id)
    }
  }

  await svc.from("tenant_whatsapp_configs").update({ last_webhook_at: new Date().toISOString() }).eq("id", cfg.id)
  return text("ok")
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
