/**
 * Phase 4: connect, test and disconnect a tenant's own integrations
 * (WhatsApp Business Cloud API, Telegram bot, tax and e-invoicing providers),
 * and the status of every integration for the Integrations Hub.
 *
 * Auth: signed-in member, checked with their own JWT (verify_jwt is off and the
 * check is here). "status" is open to every member and returns pills only;
 * every other action needs an admin (Owner or Admin) of the tenant.
 * Credentials are sealed with AES-256-GCM (secret HM_SECRET_BOX_KEY) before
 * they are stored and are never returned: replies carry masked metadata only.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { last4, openSecret, randomToken, sealSecret } from "../_shared/phase4.bundle.js"
import { integrationExtensions } from "./extensions.ts"

const GRAPH = () => `https://graph.facebook.com/${(Deno.env.get("META_GRAPH_VERSION") || "v23.0").replace(/[^v0-9.]/g, "")}`
const WA_META = "id, phone_number_id, waba_id, display_phone, token_last4, is_active, last_tested_at, last_test_status, last_test_message, last_webhook_at, created_at, updated_at"

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const scrub = (msg: string) => msg.replace(/EAA[A-Za-z0-9]{10,}/g, "[token]").replace(/[0-9]{8,10}:[A-Za-z0-9_-]{30,}/g, "[token]").slice(0, 300)

function functionsBase(): string {
  return `${(Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "")}/functions/v1`
}

Deno.serve(withErrorLog("integration-manage", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return json({ error: "Sign in first" }, 401)
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = clean(body.action, 40)
  const svc = serviceDb()
  const tenant = caller.tenantId

  const { data: isAdmin } = await caller.userDb.rpc("rr_is_admin")
  const admin = isAdmin === true

  if (action === "status") {
    const [ai, wa, ext] = await Promise.all([
      svc.from("tenant_ai_providers").select("is_active, last_test_status").eq("tenant_id", tenant),
      svc.from("tenant_whatsapp_configs").select("is_active, last_test_status, last_webhook_at").eq("tenant_id", tenant).maybeSingle(),
      integrationExtensions.status(svc, tenant),
    ])
    const pill = (rows: { is_active?: boolean; last_test_status?: string }[]) => {
      const live = rows.filter((r) => r.is_active)
      if (!live.length) return "not_configured"
      return live.some((r) => r.last_test_status === "failed") ? "needs_attention" : "connected"
    }
    return json({
      status: {
        ai: pill((ai.data || []) as never[]),
        whatsapp: pill(wa.data ? [wa.data as never] : []),
        ...ext,
      },
    })
  }

  // E-invoice validate and send: Finance (managers) and admins, checked in compliance.ts.
  if (action.startsWith("einvoice_")) {
    const handled = await integrationExtensions.handle(action, { body, svc, tenant, caller, json, functionsBase: functionsBase() })
    return handled || json({ error: "Unknown action" }, 400)
  }

  if (!admin) return json({ error: "Only an admin can manage integrations" }, 403)

  if (action === "whatsapp_get") {
    const { data } = await svc.from("tenant_whatsapp_configs").select(WA_META).eq("tenant_id", tenant).maybeSingle()
    return json({ config: data || null, webhook_url: `${functionsBase()}/whatsapp-webhook?tenant=${tenant}` })
  }

  if (action === "whatsapp_save") {
    const phoneNumberId = clean(body.phone_number_id, 30)
    const wabaId = clean(body.waba_id, 30)
    if (!/^[0-9]{5,30}$/.test(phoneNumberId)) return json({ error: "Enter the Phone number ID from Meta (digits only)" }, 400)
    if (wabaId && !/^[0-9]{5,30}$/.test(wabaId)) return json({ error: "The WhatsApp Business Account ID is digits only" }, 400)
    const token = typeof body.access_token === "string" ? body.access_token.trim() : ""
    const appSecret = typeof body.app_secret === "string" ? body.app_secret.trim() : ""
    const { data: existing } = await svc.from("tenant_whatsapp_configs").select("id").eq("tenant_id", tenant).maybeSingle()
    if (!existing && (!token || !appSecret)) return json({ error: "Paste the access token and the app secret" }, 400)
    if (token && (token.length < 20 || /\s/.test(token))) return json({ error: "That does not look like a Meta access token" }, 400)
    if (appSecret && !/^[A-Za-z0-9]{16,64}$/.test(appSecret)) return json({ error: "That does not look like a Meta app secret" }, 400)
    const key = await secretBoxKey()
    const row: Record<string, unknown> = {
      tenant_id: tenant,
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      is_active: body.is_active !== false,
      updated_at: new Date().toISOString(),
    }
    let verifyToken = ""
    if (token) {
      row.access_token = await sealSecret(key, token, tenant, "whatsapp")
      row.token_last4 = last4(token)
      row.last_test_status = "untested"
      row.last_test_message = ""
    }
    if (appSecret) row.app_secret = await sealSecret(key, appSecret, tenant, "whatsapp")
    if (!existing || body.rotate_verify_token === true) {
      verifyToken = randomToken(24)
      row.webhook_verify_token = await sealSecret(key, verifyToken, tenant, "whatsapp")
    }
    if (!existing) row.created_by = caller.appUserId
    const res = existing
      ? await svc.from("tenant_whatsapp_configs").update(row).eq("id", existing.id).select(WA_META).single()
      : await svc.from("tenant_whatsapp_configs").insert(row).select(WA_META).single()
    if (res.error) {
      const dup = /duplicate|unique/i.test(res.error.message)
      return json({ error: dup ? "This WhatsApp number is already connected to another workspace" : "Could not save" }, dup ? 409 : 500)
    }
    // The verify token is shown once, so it can be pasted into Meta. It is never shown again.
    return json({ config: res.data, verify_token: verifyToken || undefined, webhook_url: `${functionsBase()}/whatsapp-webhook?tenant=${tenant}` })
  }

  if (action === "whatsapp_test") {
    const { data: cfg } = await svc.from("tenant_whatsapp_configs").select("id, phone_number_id, access_token").eq("tenant_id", tenant).maybeSingle()
    if (!cfg) return json({ error: "Connect WhatsApp first" }, 409)
    let ok = false
    let message = ""
    let display = ""
    try {
      const token = await openSecret(await secretBoxKey(), cfg.access_token, tenant, "whatsapp")
      const r = await fetch(`${GRAPH()}/${cfg.phone_number_id}?fields=display_phone_number,verified_name`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      })
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
      ok = r.ok
      display = String(j.display_phone_number || "")
      message = ok ? `Connected: ${display} ${j.verified_name ? `(${j.verified_name})` : ""}`.trim() : scrub(String((j.error as Record<string, unknown> | undefined)?.message || `Meta answered ${r.status}`))
    } catch (e) {
      message = scrub(e instanceof Error ? e.message : "Could not reach Meta")
    }
    const { data } = await svc
      .from("tenant_whatsapp_configs")
      .update({ last_tested_at: new Date().toISOString(), last_test_status: ok ? "ok" : "failed", last_test_message: message, ...(display ? { display_phone: display } : {}) })
      .eq("id", cfg.id)
      .select(WA_META)
      .single()
    return json({ ok, message, config: data })
  }

  if (action === "whatsapp_disconnect") {
    await svc.from("tenant_whatsapp_configs").delete().eq("tenant_id", tenant)
    return json({ ok: true })
  }

  const handled = await integrationExtensions.handle(action, { body, svc, tenant, caller, json, functionsBase: functionsBase() })
  if (handled) return handled
  return json({ error: "Unknown action" }, 400)
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
