/**
 * Phase 4B: save, rotate, test and revoke a tenant's own AI provider key.
 *
 * Auth: signed-in admin of the tenant (checked with their own JWT; verify_jwt
 * is off and the check is here). The key is sealed with AES-256-GCM before it
 * is stored and is never returned: replies carry masked metadata only.
 * Secret needed: HM_SECRET_BOX_KEY (32 random bytes, base64).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import {
  AI_PROVIDERS,
  baseUrlProblem,
  buildPingRequest,
  isProviderId,
  last4,
  openSecret,
  parseChatResponse,
  sealSecret,
} from "../_shared/phase4.bundle.js"

const META = "id, provider, label, base_url, default_fast_model, default_reasoning_model, audio_model, key_last4, monthly_token_limit, is_active, is_default, last_tested_at, last_test_status, last_test_message, created_at, updated_at"

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")

Deno.serve(withErrorLog("ai-provider-manage", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return json({ error: "Sign in first" }, 401)
  const { data: isAdmin } = await caller.userDb.rpc("rr_is_admin")
  if (isAdmin !== true) return json({ error: "Only an admin can manage AI keys" }, 403)

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = clean(body.action, 20)
  const svc = serviceDb()
  const tenant = caller.tenantId

  if (action === "list") {
    const { data, error } = await svc.from("tenant_ai_providers").select(META).eq("tenant_id", tenant).order("created_at")
    if (error) return json({ error: error.message }, 500)
    return json({ providers: data || [] })
  }

  if (action === "save") {
    const id = clean(body.id, 40)
    const provider = clean(body.provider, 30)
    if (!isProviderId(provider)) return json({ error: "Pick a provider" }, 400)
    const baseUrl = clean(body.base_url, 300)
    if (provider === "openai_compatible" && !baseUrl) return json({ error: "Enter the endpoint base URL" }, 400)
    if (baseUrl) {
      const problem = baseUrlProblem(baseUrl)
      if (problem) return json({ error: problem }, 400)
    }
    const apiKey = typeof body.api_key === "string" ? body.api_key.trim() : ""
    if (!id && !apiKey) return json({ error: "Paste the API key" }, 400)
    if (apiKey && (apiKey.length < 12 || apiKey.length > 400 || /\s/.test(apiKey))) return json({ error: "That does not look like an API key" }, 400)
    const limitRaw = body.monthly_token_limit
    const limit = limitRaw === null || limitRaw === "" || limitRaw === undefined ? null : Math.max(0, Math.floor(Number(limitRaw)))
    if (limit !== null && !Number.isFinite(limit)) return json({ error: "Token limit must be a number" }, 400)
    const info = AI_PROVIDERS[provider as keyof typeof AI_PROVIDERS]
    const row: Record<string, unknown> = {
      tenant_id: tenant,
      provider,
      label: clean(body.label, 80) || info.label,
      base_url: baseUrl,
      default_fast_model: clean(body.default_fast_model, 120) || info.fastModel,
      default_reasoning_model: clean(body.default_reasoning_model, 120) || info.reasoningModel,
      audio_model: clean(body.audio_model, 120) || info.audioModel,
      monthly_token_limit: limit,
      is_active: body.is_active !== false,
      updated_at: new Date().toISOString(),
    }
    if (apiKey) {
      row.encrypted_api_key = await sealSecret(await secretBoxKey(), apiKey, tenant, "ai_key")
      row.key_last4 = last4(apiKey)
      row.last_test_status = "untested"
      row.last_test_message = ""
    }
    const wantDefault = body.is_default === true
    if (wantDefault) await svc.from("tenant_ai_providers").update({ is_default: false }).eq("tenant_id", tenant)
    let saved
    if (id) {
      const { data, error } = await svc.from("tenant_ai_providers").update({ ...row, ...(wantDefault ? { is_default: true } : {}) }).eq("id", id).eq("tenant_id", tenant).select(META).maybeSingle()
      if (error) return json({ error: error.message }, 400)
      if (!data) return json({ error: "Not found" }, 404)
      saved = data
    } else {
      const { count } = await svc.from("tenant_ai_providers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant)
      const { data, error } = await svc.from("tenant_ai_providers").insert({ ...row, is_default: wantDefault || !count, created_by: caller.appUserId }).select(META).single()
      if (error) return json({ error: error.message }, 400)
      saved = data
    }
    return json({ provider: saved })
  }

  if (action === "delete") {
    const id = clean(body.id, 40)
    const { error } = await svc.from("tenant_ai_providers").delete().eq("id", id).eq("tenant_id", tenant)
    if (error) return json({ error: error.message }, 400)
    return json({ ok: true })
  }

  if (action === "test") {
    const id = clean(body.id, 40)
    const { data: row } = await svc
      .from("tenant_ai_providers")
      .select("id, provider, base_url, default_fast_model, encrypted_api_key")
      .eq("id", id)
      .eq("tenant_id", tenant)
      .maybeSingle()
    if (!row) return json({ error: "Not found" }, 404)
    let status = "failed"
    let message = ""
    try {
      const key = await openSecret(await secretBoxKey(), row.encrypted_api_key, tenant, "ai_key")
      const ping = buildPingRequest(row.provider, key, row.default_fast_model || AI_PROVIDERS[row.provider as keyof typeof AI_PROVIDERS].fastModel, row.base_url || undefined)
      const res = await fetch(ping.url, { ...(ping.init as RequestInit), signal: AbortSignal.timeout(20_000) })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(String((out as { error?: { message?: string } }).error?.message || `HTTP ${res.status}`))
      parseChatResponse(row.provider, out)
      status = "ok"
      message = "Connected"
    } catch (e) {
      // Never echo anything that could contain the key.
      message = (e instanceof Error ? e.message : String(e)).replace(/(sk|xai|AIza)[-_A-Za-z0-9]{8,}/g, "[key]").slice(0, 200)
    }
    const { data } = await svc
      .from("tenant_ai_providers")
      .update({ last_tested_at: new Date().toISOString(), last_test_status: status, last_test_message: message })
      .eq("id", id)
      .eq("tenant_id", tenant)
      .select(META)
      .single()
    return json({ provider: data, ok: status === "ok", message })
  }

  return json({ error: "Unknown action" }, 400)
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
