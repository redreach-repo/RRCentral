// Alert router worker (HighMast Phase 1B).
//
// Sends the queued alerts in alert_deliveries over WhatsApp, Telegram and
// email (in-app alerts need no sending). Each run:
//   1. queues overdue invoice alerts (rr_alert_scan_overdue; once per invoice)
//      and overdue sample alerts (rr_alert_scan_samples, Field Handover; held
//      for order never nags). Before the Field Handover SQL runs this is skipped.
//   2. claims up to 100 pending rows (rr_alert_claim: each row once, so a
//      second worker or a retry can never send the same alert twice)
//   3. sends each once and marks it sent, failed or skipped (no address,
//      channel not connected).
//
// Called by:
//   * the schedule: header x-cron-secret = ALERT_CRON_SECRET (every 5 minutes)
//   * a signed-in admin or manager (Settings, Alerts, "Send queued alerts now")
//
// WhatsApp to a team member is business-initiated, so Meta needs an approved
// template: ALERT_WA_TEMPLATE (one body parameter, the alert text) and
// optional ALERT_WA_TEMPLATE_LANG (default en). Without it WhatsApp alerts are
// skipped with a reason. Telegram uses the company bot and the member's paired
// chat. Email uses the Zoho Mail connection in Settings.
//
// Secrets: ALERT_CRON_SECRET, HM_SECRET_BOX_KEY (already set for Phase 4).
// Deploy: Actions > Deploy Edge Functions (verify_jwt = false).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { openSecret, TELEGRAM_API, toWaNumber } from "../_shared/phase4.bundle.js"
import { GRAPH } from "../_shared/whatsappAccounts.ts"
import { zohoMailer } from "../_shared/zohoMail.ts"

type Delivery = {
  id: string
  tenant_id: string
  user_id: string
  event_type: string
  channel: "whatsapp" | "telegram" | "email" | "in_app"
  title: string
  body: string
  link: string
}
type Outcome = { ok: boolean; skip?: boolean; error?: string }

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

const appUrl = () => (Deno.env.get("HIGHMAST_APP_URL") || "https://highmast.redreach.ae").replace(/\/$/, "")

Deno.serve(withErrorLog("alert-router", async (req) => {
  const cors = { ...corsFor(req), "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret" }
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "POST only" }, 405)

  const cron = Deno.env.get("ALERT_CRON_SECRET") || ""
  const byCron = sameSecret(req.headers.get("x-cron-secret") || "", cron)
  if (!byCron) {
    const caller = await callerFrom(req)
    if (!caller || !["admin", "manager"].includes(caller.role)) return json({ error: "Admins and managers only" }, 403)
  }

  const sb = serviceDb()
  const { data: queuedInvoices } = await sb.rpc("rr_alert_scan_overdue")
  const { data: queuedSamples } = await sb.rpc("rr_alert_scan_samples").then((r) => r, () => ({ data: 0 }))
  const queued = (Number(queuedInvoices) || 0) + (Number(queuedSamples) || 0)
  const { data: claimed, error: claimErr } = await sb.rpc("rr_alert_claim", { p_limit: 100 })
  if (claimErr) return json({ error: claimErr.message }, 500)
  const rows = (claimed || []) as Delivery[]

  // Per run caches.
  const users = new Map<string, { email: string; active: boolean }>()
  const prefs = new Map<string, string>()
  const mailers = new Map<string, Awaited<ReturnType<typeof zohoMailer>>>()
  const bots = new Map<string, string | null>()
  const waConfigs = new Map<string, { phone_number_id: string; token: string } | null>()

  async function user(id: string) {
    if (!users.has(id)) {
      const { data } = await sb.from("app_users").select("email, active").eq("id", id).maybeSingle()
      users.set(id, { email: String(data?.email || ""), active: data?.active === true })
    }
    return users.get(id)!
  }
  async function phone(id: string) {
    if (!prefs.has(id)) {
      const { data } = await sb.from("alert_preferences").select("whatsapp_phone").eq("user_id", id).maybeSingle()
      prefs.set(id, String(data?.whatsapp_phone || ""))
    }
    return prefs.get(id)!
  }
  async function botToken(tenant: string) {
    if (!bots.has(tenant)) {
      const { data } = await sb.from("tenant_telegram_bots").select("bot_token, is_active").eq("tenant_id", tenant).maybeSingle()
      bots.set(tenant, data?.is_active ? await openSecret(await secretBoxKey(), data.bot_token, tenant, "telegram") : null)
    }
    return bots.get(tenant)!
  }
  async function waConfig(tenant: string) {
    if (!waConfigs.has(tenant)) {
      const { data } = await sb.from("tenant_whatsapp_configs").select("phone_number_id, access_token, is_active, status, scope")
        .eq("tenant_id", tenant).eq("scope", "company").eq("is_active", true).limit(1)
      const c = data?.[0]
      waConfigs.set(tenant, c && c.status !== "disconnected"
        ? { phone_number_id: c.phone_number_id, token: await openSecret(await secretBoxKey(), c.access_token, tenant, "whatsapp") }
        : null)
    }
    return waConfigs.get(tenant)!
  }

  const text = (d: Delivery) => `${d.title}\n${d.body}${d.link ? `\n${appUrl()}${d.link}` : ""}`.slice(0, 1000)

  async function send(d: Delivery): Promise<Outcome> {
    const u = await user(d.user_id)
    if (!u.active) return { ok: false, skip: true, error: "Member is not active" }
    if (d.channel === "email") {
      if (!u.email) return { ok: false, skip: true, error: "No email" }
      if (!mailers.has(d.tenant_id)) mailers.set(d.tenant_id, await zohoMailer(sb, d.tenant_id).catch(() => null))
      const mailer = mailers.get(d.tenant_id)
      if (!mailer) return { ok: false, skip: true, error: "Email (Zoho Mail) is not connected" }
      const r = await mailer([{ to: u.email, subject: d.title, body: text(d) }])
      return r.sent === 1 ? { ok: true } : { ok: false, error: r.errors[0] || "Email failed" }
    }
    if (d.channel === "telegram") {
      const { data: tl } = await sb.from("telegram_user_links").select("telegram_chat_id").eq("user_id", d.user_id).eq("tenant_id", d.tenant_id).maybeSingle()
      if (!tl) return { ok: false, skip: true, error: "Telegram is not paired (My Space)" }
      const token = await botToken(d.tenant_id)
      if (!token) return { ok: false, skip: true, error: "Telegram bot is not connected" }
      const r = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: tl.telegram_chat_id, text: text(d), disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string }
      return j.ok ? { ok: true } : { ok: false, error: String(j.description || `Telegram answered ${r.status}`) }
    }
    if (d.channel === "whatsapp") {
      const template = (Deno.env.get("ALERT_WA_TEMPLATE") || "").trim()
      if (!template) return { ok: false, skip: true, error: "No WhatsApp alert template set (ALERT_WA_TEMPLATE)" }
      const to = toWaNumber(await phone(d.user_id))
      if (!to) return { ok: false, skip: true, error: "No WhatsApp number in alert settings" }
      const cfg = await waConfig(d.tenant_id)
      if (!cfg) return { ok: false, skip: true, error: "Company WhatsApp is not connected" }
      const r = await fetch(`${GRAPH()}/${cfg.phone_number_id}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: template,
            language: { code: Deno.env.get("ALERT_WA_TEMPLATE_LANG") || "en" },
            components: [{ type: "body", parameters: [{ type: "text", text: `${d.title}. ${d.body}`.slice(0, 900) }] }],
          },
        }),
        signal: AbortSignal.timeout(20000),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } }
      return r.ok ? { ok: true } : { ok: false, error: String(j.error?.message || `Meta answered ${r.status}`) }
    }
    return { ok: false, skip: true, error: "Nothing to send" }
  }

  const tally = { sent: 0, failed: 0, skipped: 0 }
  for (const d of rows) {
    let out: Outcome
    try {
      out = await send(d)
    } catch (e) {
      out = { ok: false, error: e instanceof Error ? e.message : "Send failed" }
    }
    await sb.rpc("rr_alert_finish", { p_id: d.id, p_ok: out.ok, p_error: (out.error || "").slice(0, 300), p_skip: !!out.skip })
    if (out.ok) tally.sent++
    else if (out.skip) tally.skipped++
    else tally.failed++
  }
  return json({ ok: true, overdue_queued: Number(queued) || 0, claimed: rows.length, ...tally })
}, { secrets: ["ALERT_CRON_SECRET", "HM_SECRET_BOX_KEY"] }))
