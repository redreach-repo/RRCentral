// Phase 4 shared helpers for the BYOK Edge Functions: CORS, JSON replies,
// the signed-in caller (their own session, so row level security applies),
// the tenant and role checks, the secret box key and the tenant AI provider.
//
// Rule: a service-role client is used only to read or write the sealed
// credential rows and usage logs, never to read business data for a person.

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { publicApiKey, serviceRoleKey } from "./supabaseKeys.ts"
import { withSecurityHeaders } from "./securityHeaders.ts"
import {
  AI_PROVIDERS,
  buildChatRequest,
  capAllows,
  estimateCostUsd,
  importSecretBoxKey,
  monthStartIso,
  openSecret,
  parseChatResponse,
  scrubEmDashes,
} from "./phase4.bundle.js"

const DEFAULT_ORIGINS = [
  "https://redreach-repo.github.io",
  "https://highmast.redreach.ae",
  "https://redreach.ae",
  "https://www.redreach.ae",
  "http://localhost:5173",
  "http://localhost:4173",
]

export function corsFor(req: Request): Record<string, string> {
  const raw = Deno.env.get("ALLOWED_ORIGINS")
  const allowed = raw ? raw.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean) : DEFAULT_ORIGINS
  const origin = req.headers.get("Origin") || ""
  return withSecurityHeaders({
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  })
}

export function jsonReply(cors: Record<string, string>) {
  return (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } })
}

export type Caller = {
  userDb: SupabaseClient
  userId: string
  appUserId: string
  email: string
  tenantId: string
  role: string
}

/** The signed-in person, through their own JWT. Null when not signed in or not an active member. */
export async function callerFrom(req: Request): Promise<Caller | null> {
  const url = Deno.env.get("SUPABASE_URL") || ""
  const anon = publicApiKey() || ""
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim()
  if (!url || !anon || !jwt) return null
  const userDb = createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } })
  const { data: who } = await userDb.auth.getUser(jwt)
  if (!who?.user) return null
  return callerForClient(userDb, who.user.id, who.user.email || "")
}

export async function callerForClient(userDb: SupabaseClient, userId: string, email: string): Promise<Caller | null> {
  const { data: me } = await userDb.from("app_users").select("id, role, tenant_id, active").ilike("email", email).maybeSingle()
  if (!me || !me.active || !me.tenant_id) return null
  return { userDb, userId, appUserId: me.id, email, tenantId: me.tenant_id, role: me.role }
}

export function serviceDb(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") || ""
  const key = serviceRoleKey() || ""
  if (!url || !key) throw new Error("Server misconfigured")
  return createClient(url, key, { auth: { persistSession: false } })
}

let cachedKey: Promise<CryptoKey> | null = null
export function secretBoxKey(): Promise<CryptoKey> {
  if (!cachedKey) cachedKey = importSecretBoxKey(Deno.env.get("HM_SECRET_BOX_KEY"))
  return cachedKey
}

export type TenantProvider = {
  id: string
  provider: keyof typeof AI_PROVIDERS
  base_url: string
  default_fast_model: string
  default_reasoning_model: string
  audio_model: string
  monthly_token_limit: number | null
  apiKey: string
}

/** The tenant's default active provider (or the given one), decrypted in memory only. */
export async function tenantProvider(tenantId: string, providerId?: string): Promise<TenantProvider | null> {
  const svc = serviceDb()
  let q = svc
    .from("tenant_ai_providers")
    .select("id, provider, base_url, default_fast_model, default_reasoning_model, audio_model, monthly_token_limit, encrypted_api_key, is_default")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
  if (providerId) q = q.eq("id", providerId)
  const { data } = await q.order("is_default", { ascending: false }).limit(1)
  const row = data?.[0]
  if (!row) return null
  const apiKey = await openSecret(await secretBoxKey(), row.encrypted_api_key, tenantId, "ai_key")
  return { ...row, apiKey }
}

export async function monthTokens(tenantId: string): Promise<number> {
  const { data } = await serviceDb()
    .from("tenant_ai_usage_logs")
    .select("prompt_tokens, completion_tokens")
    .eq("tenant_id", tenantId)
    .gte("created_at", monthStartIso())
    .limit(50000)
  return (data || []).reduce((s: number, r: { prompt_tokens: number; completion_tokens: number }) => s + r.prompt_tokens + r.completion_tokens, 0)
}

export type AiCall = {
  tenantId: string
  appUserId: string | null
  feature: string
  channel?: "app" | "telegram" | "whatsapp" | "mcp" | "system"
  system: string
  messages: unknown[]
  reasoning?: boolean
  json?: boolean
  maxTokens?: number
}

export class AiNotConfigured extends Error {}
export class AiCapReached extends Error {}

/** One AI call with the tenant's own key: cap check, call, usage log. Output has em dashes removed. */
export async function callTenantAi(call: AiCall): Promise<{ text: string; model: string; provider: string }> {
  const p = await tenantProvider(call.tenantId)
  if (!p) throw new AiNotConfigured("No AI provider is connected. An admin can add one in Settings, AI and API keys.")
  const used = await monthTokens(call.tenantId)
  if (!capAllows(used, p.monthly_token_limit).ok) throw new AiCapReached("This month's AI token limit has been reached. An admin can raise it in Settings.")
  const info = AI_PROVIDERS[p.provider]
  const model = (call.reasoning ? p.default_reasoning_model || info.reasoningModel : p.default_fast_model || info.fastModel) || p.default_fast_model
  const req = buildChatRequest({
    provider: p.provider,
    apiKey: p.apiKey,
    baseUrl: p.base_url || undefined,
    model,
    system: call.system,
    messages: call.messages,
    json: call.json,
    maxTokens: call.maxTokens,
  })
  const started = Date.now()
  let ok = true
  let result = { text: "", promptTokens: 0, completionTokens: 0 }
  try {
    const res = await fetch(req.url, { ...(req.init as RequestInit), signal: AbortSignal.timeout(60_000) })
    const body = await res.json().catch(() => ({}))
    if (!res.ok && !(body as { error?: unknown }).error) throw new Error(`Provider replied ${res.status}`)
    result = parseChatResponse(p.provider, body)
  } catch (e) {
    ok = false
    throw new Error(`The AI provider did not answer: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300))
  } finally {
    await serviceDb().from("tenant_ai_usage_logs").insert({
      tenant_id: call.tenantId,
      user_id: call.appUserId,
      provider: p.provider,
      model,
      feature: call.feature,
      channel: call.channel || "app",
      prompt_tokens: result.promptTokens,
      completion_tokens: result.completionTokens,
      estimated_cost_usd: estimateCostUsd(model, result.promptTokens, result.completionTokens),
      latency_ms: Date.now() - started,
      ok,
    })
  }
  return { text: scrubEmDashes(result.text), model, provider: p.provider }
}
