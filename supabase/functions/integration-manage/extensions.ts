// Integrations added after WhatsApp (Telegram in 4D, tax and e-invoicing in 4F)
// plug in here, so index.ts keeps the shared auth, admin check and status.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import type { Caller } from "../_shared/phase4Http.ts"
import { secretBoxKey } from "../_shared/phase4Http.ts"
import { isBotTokenShape, last4, openSecret, randomToken, sealSecret, TELEGRAM_API } from "../_shared/phase4.bundle.js"
import { complianceExtension } from "./compliance.ts"

export type ExtensionContext = {
  body: Record<string, unknown>
  svc: SupabaseClient
  tenant: string
  caller: Caller
  json: (body: unknown, status?: number) => Response
  functionsBase: string
}

const TG_META = "id, bot_username, bot_id, token_last4, is_active, webhook_registered_at, last_tested_at, last_test_status, last_test_message, created_at, updated_at"
const scrubToken = (msg: string) => msg.replace(/[0-9]{6,12}:[A-Za-z0-9_-]{30,64}/g, "[token]").slice(0, 300)

async function tgCall(token: string, method: string, payload: Record<string, unknown> = {}) {
  const r = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  })
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: Record<string, unknown>; description?: string }
  return { ok: r.ok && j.ok === true, result: j.result || {}, description: scrubToken(String(j.description || `Telegram answered ${r.status}`)) }
}

async function telegram(action: string, ctx: ExtensionContext): Promise<Response | null> {
  const { svc, tenant, json, body } = ctx
  const hookUrl = `${ctx.functionsBase}/telegram-webhook?tenant=${tenant}`
  if (action === "telegram_get") {
    const { data } = await svc.from("tenant_telegram_bots").select(TG_META).eq("tenant_id", tenant).maybeSingle()
    return json({ bot: data || null, webhook_url: hookUrl })
  }

  if (action === "telegram_save") {
    const token = typeof body.bot_token === "string" ? body.bot_token.trim() : ""
    if (!isBotTokenShape(token)) return json({ error: "Paste the bot token from BotFather (it looks like 123456789:AA...)" }, 400)
    const me = await tgCall(token, "getMe")
    if (!me.ok) return json({ error: `Telegram refused the token: ${me.description}` }, 400)
    const key = await secretBoxKey()
    const row = {
      tenant_id: tenant,
      bot_username: String(me.result.username || ""),
      bot_id: Number(me.result.id) || null,
      bot_token: await sealSecret(key, token, tenant, "telegram"),
      webhook_secret_token: await sealSecret(key, randomToken(32).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64), tenant, "telegram"),
      token_last4: last4(token),
      is_active: true,
      webhook_registered_at: null,
      last_test_status: "untested",
      last_test_message: "",
      updated_at: new Date().toISOString(),
      created_by: ctx.caller.appUserId,
    }
    const { data, error } = await svc.from("tenant_telegram_bots").upsert(row, { onConflict: "tenant_id" }).select(TG_META).single()
    if (error) return json({ error: "Could not save" }, 500)
    return json({ bot: data, webhook_url: hookUrl })
  }

  if (action === "telegram_register" || action === "telegram_test") {
    const { data: bot } = await svc.from("tenant_telegram_bots").select("id, bot_token, webhook_secret_token").eq("tenant_id", tenant).maybeSingle()
    if (!bot) return json({ error: "Save the bot token first" }, 409)
    const key = await secretBoxKey()
    const token = await openSecret(key, bot.bot_token, tenant, "telegram")
    let ok = false
    let message = ""
    let registered: string | null = null
    if (action === "telegram_register") {
      const secret = await openSecret(key, bot.webhook_secret_token, tenant, "telegram")
      const r = await tgCall(token, "setWebhook", { url: hookUrl, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true })
      ok = r.ok
      message = ok ? "Webhook registered. Team members can now link in My Space." : r.description
      if (ok) registered = new Date().toISOString()
    } else {
      const r = await tgCall(token, "getWebhookInfo")
      const url = String(r.result.url || "")
      ok = r.ok && url === hookUrl
      message = !r.ok ? r.description : ok ? `Connected${r.result.last_error_message ? `, last error: ${scrubToken(String(r.result.last_error_message))}` : ""}` : "The webhook is not registered. Press Test and register webhook."
    }
    const { data } = await svc
      .from("tenant_telegram_bots")
      .update({ last_tested_at: new Date().toISOString(), last_test_status: ok ? "ok" : "failed", last_test_message: message, ...(registered ? { webhook_registered_at: registered } : {}) })
      .eq("id", bot.id)
      .select(TG_META)
      .single()
    return json({ ok, message, bot: data })
  }

  if (action === "telegram_disconnect") {
    const { data: bot } = await svc.from("tenant_telegram_bots").select("id, bot_token").eq("tenant_id", tenant).maybeSingle()
    if (bot) {
      try {
        await tgCall(await openSecret(await secretBoxKey(), bot.bot_token, tenant, "telegram"), "deleteWebhook", { drop_pending_updates: true })
      } catch {
        // The stored token is deleted below either way.
      }
      await svc.from("telegram_user_links").delete().eq("tenant_id", tenant)
      await svc.from("tenant_telegram_bots").delete().eq("id", bot.id)
    }
    return json({ ok: true })
  }
  return null
}

const pill = (row: { is_active?: boolean; last_test_status?: string } | null) =>
  !row || !row.is_active ? "not_configured" : row.last_test_status === "failed" ? "needs_attention" : "connected"

export const integrationExtensions = {
  /** Extra status pills for the Integrations Hub. */
  async status(svc: SupabaseClient, tenant: string): Promise<Record<string, string>> {
    const [tg, comp] = await Promise.all([
      svc.from("tenant_telegram_bots").select("is_active, last_test_status, webhook_registered_at").eq("tenant_id", tenant).maybeSingle(),
      complianceExtension.status(svc, tenant),
    ])
    const t = tg.data as { is_active?: boolean; last_test_status?: string; webhook_registered_at?: string | null } | null
    return { telegram: t && !t.webhook_registered_at && t.is_active ? "needs_attention" : pill(t), ...comp }
  },
  /** Handles an admin action, or returns null when the action is not theirs. */
  async handle(action: string, ctx: ExtensionContext): Promise<Response | null> {
    if (action.startsWith("telegram_")) return await telegram(action, ctx)
    if (action.startsWith("compliance_") || action.startsWith("einvoice_")) return await complianceExtension.handle(action, ctx)
    return null
  },
}
