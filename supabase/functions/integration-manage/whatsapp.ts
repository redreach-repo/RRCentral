// WhatsApp numbers for integration-manage: Embedded Signup (v4) with
// Coexistence, several numbers per tenant (company or personal), members of a
// company number, and the manual credential form (Advanced).
//
// Who may do what:
//   company numbers: admins (connect, rename, members, test, disconnect).
//   personal numbers: their owner (any active member who is not a viewer).
//   viewers: nothing.
// Tokens, app secrets, verify tokens and PINs are sealed (HM_SECRET_BOX_KEY)
// before they are stored and are never returned or logged.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import type { Caller } from "../_shared/phase4Http.ts"
import { secretBoxKey } from "../_shared/phase4Http.ts"
import { last4, openSecret, randomDigits, randomToken, sealSecret, sha256Hex } from "../_shared/phase4.bundle.js"
import { functionsBase, graph, LOCAL_DISCONNECT, META_ID, metaApp, scrub, UUID, WA_ACCOUNT_META } from "../_shared/whatsappAccounts.ts"

type Json = (body: unknown, status?: number) => Response
export type WaContext = { body: Record<string, unknown>; svc: SupabaseClient; tenant: string; caller: Caller; json: Json; admin: boolean }

type Account = Record<string, unknown> & {
  id: string
  tenant_id: string
  scope: "company" | "user"
  owner_user_id: string | null
  connection_method: "manual" | "embedded_signup"
  onboarding_type: "cloud_api" | "coexistence"
  phone_number_id: string
  is_active: boolean
  status: string
}

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const FINISH_EVENTS = ["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", "FINISH_ONLY_WABA"]
const SIGNUP_MINUTES = 10
const SYNC_HOURS = 24

const manualWebhookUrl = (tenant: string) => `${functionsBase()}/whatsapp-webhook?tenant=${tenant}`
const appWebhookUrl = () => `${functionsBase()}/whatsapp-webhook`

/** The pill on the Integrations Hub for all of a tenant's numbers. */
export async function whatsappPill(svc: SupabaseClient, tenant: string): Promise<string> {
  const { data } = await svc
    .from("tenant_whatsapp_configs")
    .select("is_active, status, last_test_status, disconnection_reason")
    .eq("tenant_id", tenant)
  const rows = (data || []) as { is_active: boolean; status: string; last_test_status: string; disconnection_reason: string }[]
  const active = rows.filter((r) => r.is_active)
  const failed = active.some((r) => r.last_test_status === "failed" || r.status === "needs_attention")
  // A number Meta disconnected (not one a person disconnected here) needs a look.
  const droppedByMeta = rows.some((r) => !r.is_active && (r.status === "disconnected" || r.status === "offboarded") && r.disconnection_reason && r.disconnection_reason !== LOCAL_DISCONNECT)
  if (failed || droppedByMeta) return "needs_attention"
  return active.length ? "connected" : "not_configured"
}

async function loadAccount(ctx: WaContext, id: unknown): Promise<Account | null> {
  const accountId = clean(id, 40)
  if (!UUID.test(accountId)) return null
  const { data } = await ctx.svc.from("tenant_whatsapp_configs").select(WA_ACCOUNT_META).eq("id", accountId).eq("tenant_id", ctx.tenant).maybeSingle()
  return (data as unknown as Account | null) || null
}

/** Owner for a personal number, admin for a company number. */
function canManage(ctx: WaContext, a: Account): boolean {
  if (ctx.caller.role === "viewer") return false
  return a.scope === "user" ? a.owner_user_id === ctx.caller.appUserId : ctx.admin
}

async function masked(ctx: WaContext, id: string) {
  const { data } = await ctx.svc.from("tenant_whatsapp_configs").select(WA_ACCOUNT_META).eq("id", id).maybeSingle()
  return data
}

/** The tenant's manual company number (the Advanced form), or the one named. */
async function manualAccount(ctx: WaContext): Promise<Account | null> {
  if (ctx.body.account_id) {
    const a = await loadAccount(ctx, ctx.body.account_id)
    return a && a.connection_method === "manual" && a.scope === "company" ? a : null
  }
  const { data } = await ctx.svc
    .from("tenant_whatsapp_configs")
    .select(WA_ACCOUNT_META)
    .eq("tenant_id", ctx.tenant)
    .eq("connection_method", "manual")
    .eq("scope", "company")
    .order("created_at", { ascending: true })
    .limit(1)
  return ((data || [])[0] as unknown as Account | undefined) || null
}

async function testAccount(ctx: WaContext, accountId: string) {
  const { data: cfg } = await ctx.svc.from("tenant_whatsapp_configs").select("id, phone_number_id, access_token").eq("id", accountId).eq("tenant_id", ctx.tenant).maybeSingle()
  if (!cfg || !cfg.access_token) return ctx.json({ error: "Connect this number first" }, 409)
  let ok = false
  let message = ""
  let display = ""
  let verified = ""
  try {
    const token = await openSecret(await secretBoxKey(), cfg.access_token, ctx.tenant, "whatsapp")
    const r = await graph(`${cfg.phone_number_id}?fields=display_phone_number,verified_name`, token)
    ok = r.ok
    display = String(r.body.display_phone_number || "")
    verified = String(r.body.verified_name || "")
    message = ok ? `Connected: ${display} ${verified ? `(${verified})` : ""}`.trim() : r.error
  } catch (e) {
    message = scrub(e instanceof Error ? e.message : "Could not reach Meta")
  }
  const { data } = await ctx.svc
    .from("tenant_whatsapp_configs")
    .update({
      last_tested_at: new Date().toISOString(),
      last_test_status: ok ? "ok" : "failed",
      last_test_message: message,
      ...(display ? { display_phone: display } : {}),
      ...(verified ? { verified_name: verified } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", cfg.id)
    .select(WA_ACCOUNT_META)
    .single()
  return ctx.json({ ok, message, config: data, account: data })
}

/** Soft disconnect: the sealed secrets are deleted, the row and its conversations stay. */
async function disconnectAccount(ctx: WaContext, a: Account) {
  await ctx.svc
    .from("tenant_whatsapp_configs")
    .update({
      access_token: null,
      app_secret: null,
      webhook_verify_token: null,
      registration_pin: null,
      token_last4: "",
      is_active: false,
      status: "disconnected",
      disconnected_at: new Date().toISOString(),
      disconnection_reason: LOCAL_DISCONNECT,
      updated_at: new Date().toISOString(),
    })
    .eq("id", a.id)
    .eq("tenant_id", ctx.tenant)
  return ctx.json({
    ok: true,
    account: await masked(ctx, a.id),
    phone_hint: a.onboarding_type === "coexistence"
      ? "Also disconnect on the phone: WhatsApp Business app, Settings, Account, Business Platform, Disconnect Account."
      : undefined,
  })
}

/** Starts the phone app sync (contacts, then history). Each can be asked only once, within 24 hours of onboarding. */
async function startSync(ctx: WaContext, a: { id: string; phone_number_id: string }, token: string, only: { contacts: boolean; history: boolean }) {
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = {}
  const notes: string[] = []
  if (only.contacts) {
    const r = await graph(`${a.phone_number_id}/smb_app_data`, token, { method: "POST", body: { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" } })
    if (r.ok) {
      patch.contacts_sync_requested_at = now
      patch.contacts_sync_request_id = clean(String(r.body.request_id || ""), 120)
    } else notes.push(`Contacts sync: ${r.error}`)
  }
  if (only.history) {
    const r = await graph(`${a.phone_number_id}/smb_app_data`, token, { method: "POST", body: { messaging_product: "whatsapp", sync_type: "history" } })
    if (r.ok) {
      patch.history_sync_requested_at = now
      patch.history_sync_request_id = clean(String(r.body.request_id || ""), 120)
    } else notes.push(`History sync: ${r.error}`)
  }
  if (Object.keys(patch).length) await ctx.svc.from("tenant_whatsapp_configs").update({ ...patch, updated_at: now }).eq("id", a.id)
  return notes
}

type SignupSession = { id: string; tenant_id: string; user_id: string; scope: "company" | "user"; expires_at: string; used_at: string | null; pending_access_token: string | null; pending_waba_id: string; pending_business_id: string; pending_finish_event: string }

/**
 * Finishes Embedded Signup with a business token: reads the number, subscribes
 * the app to the WABA, registers Cloud API numbers (never Coexistence ones),
 * stores the account and starts the phone app sync for Coexistence.
 */
async function finishSignup(ctx: WaContext, scope: "company" | "user", token: string, tokenExpiresIn: number, ids: { phoneNumberId: string; wabaId: string; businessId: string; finishEvent: string }) {
  const num = await graph(`${ids.phoneNumberId}?fields=display_phone_number,verified_name,is_on_biz_app,platform_type`, token)
  if (!num.ok) return ctx.json({ error: `Meta did not return the number: ${num.error}` }, 502)
  const isOnBizApp = num.body.is_on_biz_app === true
  const platformType = clean(String(num.body.platform_type || ""), 40)
  const coexistence = ids.finishEvent === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || (isOnBizApp && platformType === "CLOUD_API")

  // One number, one workspace. In this workspace, only the same owner (or an admin for a company number) may reconnect it.
  const { data: existing } = await ctx.svc.from("tenant_whatsapp_configs").select("id, tenant_id, scope, owner_user_id").eq("phone_number_id", ids.phoneNumberId).maybeSingle()
  if (existing && existing.tenant_id !== ctx.tenant) return ctx.json({ error: "This WhatsApp number is already connected to another workspace" }, 409)
  if (existing && (existing.scope !== scope || (scope === "user" && existing.owner_user_id !== ctx.caller.appUserId))) {
    return ctx.json({ error: "This WhatsApp number is already connected in this workspace by someone else" }, 409)
  }

  const sub = await graph(`${ids.wabaId}/subscribed_apps`, token, { method: "POST" })
  if (!sub.ok) return ctx.json({ error: `Meta did not let HighMast subscribe to this WhatsApp account: ${sub.error}` }, 502)

  const key = await secretBoxKey()
  let pinSealed: string | null = null
  let status = "connected"
  let testStatus = "ok"
  let testMessage = "Connected through Embedded Signup"
  if (!coexistence) {
    // Cloud API numbers need /register with a two step PIN. Coexistence numbers must never be registered through the API.
    const pin = randomDigits(6)
    const reg = await graph(`${ids.phoneNumberId}/register`, token, { method: "POST", body: { messaging_product: "whatsapp", pin } })
    if (reg.ok) {
      pinSealed = await sealSecret(key, pin, ctx.tenant, "whatsapp")
    } else if (!/already registered/i.test(reg.error)) {
      status = "needs_attention"
      testStatus = "failed"
      testMessage = `Registration: ${reg.error}`
    }
  }

  const now = new Date()
  const row: Record<string, unknown> = {
    tenant_id: ctx.tenant,
    scope,
    owner_user_id: scope === "user" ? ctx.caller.appUserId : null,
    phone_number_id: ids.phoneNumberId,
    waba_id: ids.wabaId,
    meta_business_id: ids.businessId,
    display_phone: clean(String(num.body.display_phone_number || ""), 40),
    verified_name: clean(String(num.body.verified_name || ""), 200),
    is_on_biz_app: isOnBizApp,
    platform_type: platformType,
    connection_method: "embedded_signup",
    onboarding_type: coexistence ? "coexistence" : "cloud_api",
    access_token: await sealSecret(key, token, ctx.tenant, "whatsapp"),
    app_secret: null,
    webhook_verify_token: null,
    token_last4: last4(token),
    token_expires_at: tokenExpiresIn > 0 ? new Date(now.getTime() + tokenExpiresIn * 1000).toISOString() : null,
    is_active: true,
    status,
    disconnected_at: null,
    disconnection_reason: "",
    last_tested_at: now.toISOString(),
    last_test_status: testStatus,
    last_test_message: testMessage,
    updated_at: now.toISOString(),
    ...(pinSealed ? { registration_pin: pinSealed } : {}),
    ...(coexistence ? { sync_deadline_at: new Date(now.getTime() + SYNC_HOURS * 3600 * 1000).toISOString() } : {}),
  }
  if (!existing) row.created_by = ctx.caller.appUserId
  const saved = existing
    ? await ctx.svc.from("tenant_whatsapp_configs").update(row).eq("id", existing.id).select("id, phone_number_id").single()
    : await ctx.svc.from("tenant_whatsapp_configs").insert(row).select("id, phone_number_id").single()
  if (saved.error || !saved.data) {
    const dup = /duplicate|unique/i.test(saved.error?.message || "")
    return ctx.json({ error: dup ? "This WhatsApp number is already connected to another workspace" : "Could not save the number" }, dup ? 409 : 500)
  }

  let notes: string[] = []
  if (coexistence) notes = await startSync(ctx, saved.data, token, { contacts: true, history: true })
  return ctx.json({ ok: true, account: await masked(ctx, saved.data.id), notes })
}

/** Handles every whatsapp_* action. Returns null when the action is not a WhatsApp one. */
export async function handleWhatsApp(action: string, ctx: WaContext): Promise<Response | null> {
  if (!action.startsWith("whatsapp_")) return null
  const { svc, tenant, caller, json, admin, body } = ctx
  if (caller.role === "viewer") return json({ error: "Viewers cannot manage WhatsApp" }, 403)

  // ------------------------------------------------------------ list
  if (action === "whatsapp_accounts_list") {
    // Through the caller's own session: row level security decides what is visible.
    const { data, error } = await caller.userDb.from("tenant_whatsapp_configs").select(WA_ACCOUNT_META).order("created_at", { ascending: true })
    if (error) return json({ error: "Could not load WhatsApp numbers" }, 500)
    const accounts = (data || []) as unknown as Account[]
    const ownerIds = [...new Set(accounts.map((a) => a.owner_user_id).filter(Boolean))] as string[]
    const owners: Record<string, string> = {}
    if (ownerIds.length) {
      const { data: people } = await caller.userDb.from("app_users").select("id, name, email").in("id", ownerIds)
      for (const p of people || []) owners[p.id] = p.name || p.email
    }
    let members: unknown[] = []
    let people: unknown[] = []
    if (admin) {
      const [m, u] = await Promise.all([
        caller.userDb.from("whatsapp_account_members").select("account_id, user_id, can_send"),
        caller.userDb.from("app_users").select("id, name, email, role").eq("active", true).neq("role", "viewer").order("name"),
      ])
      members = m.data || []
      people = u.data || []
    }
    return json({
      accounts: accounts.map((a) => ({ ...a, owner_name: a.owner_user_id ? owners[a.owner_user_id] || "" : "" })),
      members,
      people,
      me: caller.appUserId,
      is_admin: admin,
      embedded_signup_ready: metaApp() !== null,
      app_webhook_url: appWebhookUrl(),
      manual_webhook_url: admin ? manualWebhookUrl(tenant) : undefined,
    })
  }

  // ------------------------------------------------------------ Embedded Signup
  if (action === "whatsapp_signup_start") {
    const scope = clean(body.scope, 10)
    if (scope !== "company" && scope !== "user") return json({ error: "Choose a company number or your own number" }, 400)
    if (scope === "company" && !admin) return json({ error: "Only an admin can connect a company number" }, 403)
    if (!metaApp()) return json({ error: "Embedded Signup is not configured on the server yet" }, 503)
    // At most a few open sessions per person; old ones are cleared.
    await svc.from("whatsapp_signup_sessions").delete().eq("tenant_id", tenant).eq("user_id", caller.appUserId).lt("expires_at", new Date().toISOString())
    const state = randomToken(24)
    const { error } = await svc.from("whatsapp_signup_sessions").insert({
      tenant_id: tenant,
      user_id: caller.appUserId,
      scope,
      nonce_hash: await sha256Hex(state),
      expires_at: new Date(Date.now() + SIGNUP_MINUTES * 60000).toISOString(),
    })
    if (error) return json({ error: "Could not start the signup" }, 500)
    return json({ state, expires_in: SIGNUP_MINUTES * 60 })
  }

  if (action === "whatsapp_signup_complete") {
    const state = clean(body.state, 100)
    if (!state) return json({ error: "The signup expired. Start again." }, 400)
    const { data: s } = await svc
      .from("whatsapp_signup_sessions")
      .select("id, tenant_id, user_id, scope, expires_at, used_at, pending_access_token, pending_waba_id, pending_business_id, pending_finish_event")
      .eq("nonce_hash", await sha256Hex(state))
      .maybeSingle()
    const session = s as SignupSession | null
    // Bound to the person and workspace that started it, short lived, single use.
    if (!session || session.tenant_id !== tenant || session.user_id !== caller.appUserId) return json({ error: "This signup does not belong to you. Start again." }, 403)
    if (Date.parse(session.expires_at) <= Date.now()) return json({ error: "The signup expired. Start again." }, 410)
    const scope = session.scope
    if (body.scope && clean(body.scope, 10) !== scope) return json({ error: "The signup was started for another kind of number. Start again." }, 400)
    if (scope === "company" && !admin) return json({ error: "Only an admin can connect a company number" }, 403)
    const app = metaApp()
    if (!app) return json({ error: "Embedded Signup is not configured on the server yet" }, 503)

    const phoneNumberId = clean(body.phone_number_id, 30)
    if (phoneNumberId && !META_ID.test(phoneNumberId)) return json({ error: "That phone number ID is not valid" }, 400)

    // Second step of a multi number WABA: the person picked a number; the business token is already sealed on the session.
    if (session.used_at) {
      if (!session.pending_access_token || !phoneNumberId) return json({ error: "This signup was already used. Start again." }, 409)
      const token = await openSecret(await secretBoxKey(), session.pending_access_token, tenant, "whatsapp")
      await svc.from("whatsapp_signup_sessions").update({ pending_access_token: null, expires_at: new Date().toISOString() }).eq("id", session.id)
      return finishSignup(ctx, scope, token, 0, { phoneNumberId, wabaId: session.pending_waba_id, businessId: session.pending_business_id, finishEvent: session.pending_finish_event })
    }

    // Mark used first (only one caller can win), then exchange the code.
    const { data: claimed } = await svc.from("whatsapp_signup_sessions").update({ used_at: new Date().toISOString() }).eq("id", session.id).is("used_at", null).select("id")
    if (!claimed?.length) return json({ error: "This signup was already used. Start again." }, 409)

    const code = typeof body.code === "string" ? body.code.trim() : ""
    const wabaId = clean(body.waba_id, 30)
    const businessId = clean(body.business_id, 30)
    const finishEvent = FINISH_EVENTS.includes(clean(body.finish_event, 60)) ? clean(body.finish_event, 60) : "FINISH"
    if (!code || code.length > 2048 || /\s/.test(code)) return json({ error: "Meta did not return a sign in code. Start again." }, 400)
    if (!META_ID.test(wabaId)) return json({ error: "Meta did not return a WhatsApp Business Account ID" }, 400)
    if (businessId && !META_ID.test(businessId)) return json({ error: "That business ID is not valid" }, 400)

    let token = ""
    let expiresIn = 0
    try {
      const u = new URL(`https://graph.facebook.com/${(Deno.env.get("META_GRAPH_VERSION") || "v23.0").replace(/[^v0-9.]/g, "")}/oauth/access_token`)
      u.searchParams.set("client_id", app.appId)
      u.searchParams.set("client_secret", app.appSecret)
      u.searchParams.set("code", code)
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) })
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
      if (!r.ok || typeof j.access_token !== "string") {
        const err = (j.error || {}) as Record<string, unknown>
        return json({ error: `Meta did not accept the sign in: ${scrub(String(err.message || `answered ${r.status}`))}` }, 502)
      }
      token = j.access_token
      expiresIn = Number(j.expires_in || 0)
    } catch {
      return json({ error: "Could not reach Meta. Try again." }, 502)
    }

    if (!phoneNumberId) {
      // Session info carried no number (multi WABA flows): list the WABA's numbers and let the person pick.
      const list = await graph(`${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`, token)
      const numbers = ((list.body.data || []) as Record<string, unknown>[])
        .map((n) => ({ id: String(n.id || ""), display_phone_number: String(n.display_phone_number || ""), verified_name: String(n.verified_name || "") }))
        .filter((n) => META_ID.test(n.id))
      if (numbers.length === 1) return finishSignup(ctx, scope, token, expiresIn, { phoneNumberId: numbers[0].id, wabaId, businessId, finishEvent })
      if (!numbers.length) return json({ error: "This WhatsApp Business Account has no phone numbers yet" }, 409)
      await svc.from("whatsapp_signup_sessions").update({
        pending_access_token: await sealSecret(await secretBoxKey(), token, tenant, "whatsapp"),
        pending_waba_id: wabaId,
        pending_business_id: businessId,
        pending_finish_event: finishEvent,
        expires_at: new Date(Date.now() + SIGNUP_MINUTES * 60000).toISOString(),
      }).eq("id", session.id)
      return json({ needs_pick: true, numbers })
    }
    return finishSignup(ctx, scope, token, expiresIn, { phoneNumberId, wabaId, businessId, finishEvent })
  }

  // ------------------------------------------------------------ per number
  if (action === "whatsapp_account_update") {
    const a = await loadAccount(ctx, body.account_id)
    if (!a || !canManage(ctx, a)) return json({ error: "You cannot change this number" }, 403)
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof body.label === "string") patch.label = clean(body.label, 80)
    if (a.scope === "user" && (body.admin_visibility === "owner_only" || body.admin_visibility === "admins_read")) patch.admin_visibility = body.admin_visibility
    if (a.scope === "company" && typeof body.is_active === "boolean") {
      if (body.is_active && a.status === "disconnected") return json({ error: "Connect this number again first" }, 409)
      patch.is_active = body.is_active
    }
    const { data, error } = await svc.from("tenant_whatsapp_configs").update(patch).eq("id", a.id).select(WA_ACCOUNT_META).single()
    if (error) return json({ error: "Could not save" }, 500)
    return json({ account: data })
  }

  if (action === "whatsapp_account_members_set") {
    if (!admin) return json({ error: "Only an admin can choose who uses a company number" }, 403)
    const a = await loadAccount(ctx, body.account_id)
    if (!a || a.scope !== "company") return json({ error: "Unknown company number" }, 404)
    const list = Array.isArray(body.members) ? body.members.slice(0, 500) : []
    const rows = list
      .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>) : {}))
      .filter((m) => UUID.test(String(m.user_id || "")))
      .map((m) => ({ account_id: a.id, tenant_id: tenant, user_id: String(m.user_id), can_send: m.can_send !== false }))
    if (rows.length) {
      const ids = [...new Set(rows.map((r) => r.user_id))]
      const { data: people } = await svc.from("app_users").select("id").eq("tenant_id", tenant).in("id", ids)
      if ((people || []).length !== ids.length) return json({ error: "Everyone must be in this workspace" }, 400)
    }
    await svc.from("whatsapp_account_members").delete().eq("account_id", a.id)
    if (rows.length) {
      const { error } = await svc.from("whatsapp_account_members").insert(rows)
      if (error) return json({ error: "Could not save who uses this number" }, 500)
    }
    const { data } = await svc.from("whatsapp_account_members").select("account_id, user_id, can_send").eq("account_id", a.id)
    return json({ members: data || [] })
  }

  if (action === "whatsapp_account_test") {
    const a = await loadAccount(ctx, body.account_id)
    if (!a || !canManage(ctx, a)) return json({ error: "You cannot test this number" }, 403)
    return testAccount(ctx, a.id)
  }

  if (action === "whatsapp_account_disconnect") {
    const a = await loadAccount(ctx, body.account_id)
    if (!a || !canManage(ctx, a)) return json({ error: "You cannot disconnect this number" }, 403)
    return disconnectAccount(ctx, a)
  }

  if (action === "whatsapp_account_sync_retry") {
    const a = await loadAccount(ctx, body.account_id)
    if (!a || !canManage(ctx, a)) return json({ error: "You cannot change this number" }, 403)
    if (a.onboarding_type !== "coexistence") return json({ error: "Only numbers that also use the WhatsApp Business app sync" }, 400)
    const deadline = Date.parse(String(a.sync_deadline_at || ""))
    if (!Number.isFinite(deadline) || deadline <= Date.now()) return json({ error: "The 24 hour sync window has passed. Meta allows the sync only within 24 hours of connecting." }, 409)
    const want = { contacts: !a.contacts_sync_requested_at, history: !a.history_sync_requested_at }
    if (!want.contacts && !want.history) return json({ error: "The sync was already started. Meta allows it once." }, 409)
    const { data: cfg } = await svc.from("tenant_whatsapp_configs").select("id, phone_number_id, access_token").eq("id", a.id).single()
    if (!cfg?.access_token) return json({ error: "Connect this number again first" }, 409)
    const token = await openSecret(await secretBoxKey(), cfg.access_token, tenant, "whatsapp")
    const notes = await startSync(ctx, cfg, token, want)
    return json({ ok: notes.length === 0, notes, account: await masked(ctx, a.id) })
  }

  // ------------------------------------------------------------ manual credentials (Advanced, admins only)
  if (!admin) return json({ error: "Only an admin can manage the manual WhatsApp credentials" }, 403)

  if (action === "whatsapp_get") {
    const a = await manualAccount(ctx)
    return json({ config: a, webhook_url: manualWebhookUrl(tenant), app_webhook_url: appWebhookUrl() })
  }

  if (action === "whatsapp_save") {
    const phoneNumberId = clean(body.phone_number_id, 30)
    const wabaId = clean(body.waba_id, 30)
    if (!META_ID.test(phoneNumberId)) return json({ error: "Enter the Phone number ID from Meta (digits only)" }, 400)
    if (wabaId && !META_ID.test(wabaId)) return json({ error: "The WhatsApp Business Account ID is digits only" }, 400)
    const token = typeof body.access_token === "string" ? body.access_token.trim() : ""
    const appSecret = typeof body.app_secret === "string" ? body.app_secret.trim() : ""
    const existing = await manualAccount(ctx)
    const { data: sealedNow } = existing
      ? await svc.from("tenant_whatsapp_configs").select("access_token, app_secret, webhook_verify_token").eq("id", existing.id).single()
      : { data: null }
    if ((!existing || !sealedNow?.access_token) && !token) return json({ error: "Paste the access token" }, 400)
    if ((!existing || !sealedNow?.app_secret) && !appSecret) return json({ error: "Paste the app secret" }, 400)
    if (token && (token.length < 20 || /\s/.test(token))) return json({ error: "That does not look like a Meta access token" }, 400)
    if (appSecret && !/^[A-Za-z0-9]{16,64}$/.test(appSecret)) return json({ error: "That does not look like a Meta app secret" }, 400)
    const { data: other } = await svc.from("tenant_whatsapp_configs").select("id, tenant_id").eq("phone_number_id", phoneNumberId).maybeSingle()
    if (other && other.tenant_id !== tenant) return json({ error: "This WhatsApp number is already connected to another workspace" }, 409)
    if (other && other.id !== existing?.id) return json({ error: "This number is already connected here with Embedded Signup" }, 409)

    const key = await secretBoxKey()
    const row: Record<string, unknown> = {
      tenant_id: tenant,
      scope: "company",
      owner_user_id: null,
      connection_method: "manual",
      onboarding_type: "cloud_api",
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      is_active: body.is_active !== false,
      status: body.is_active === false ? "disconnected" : "connected",
      disconnected_at: null,
      disconnection_reason: "",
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
    if (!existing || !sealedNow?.webhook_verify_token || body.rotate_verify_token === true) {
      verifyToken = randomToken(24)
      row.webhook_verify_token = await sealSecret(key, verifyToken, tenant, "whatsapp")
    }
    if (!existing) row.created_by = caller.appUserId
    const res = existing
      ? await svc.from("tenant_whatsapp_configs").update(row).eq("id", existing.id).select(WA_ACCOUNT_META).single()
      : await svc.from("tenant_whatsapp_configs").insert(row).select(WA_ACCOUNT_META).single()
    if (res.error) {
      const dup = /duplicate|unique/i.test(res.error.message)
      return json({ error: dup ? "This WhatsApp number is already connected to another workspace" : "Could not save" }, dup ? 409 : 500)
    }
    // The verify token is shown once, so it can be pasted into Meta. It is never shown again.
    return json({ config: res.data, verify_token: verifyToken || undefined, webhook_url: manualWebhookUrl(tenant) })
  }

  if (action === "whatsapp_test") {
    const a = await manualAccount(ctx)
    if (!a) return json({ error: "Connect WhatsApp first" }, 409)
    return testAccount(ctx, a.id)
  }

  if (action === "whatsapp_disconnect") {
    const a = await manualAccount(ctx)
    if (!a) return json({ ok: true })
    return disconnectAccount(ctx, a)
  }

  return json({ error: "Unknown action" }, 400)
}
