/**
 * Phase 4C: send one WhatsApp message through the tenant's own Cloud API number,
 * after a person pressed Send (confirm: true). Never called by the AI.
 *
 * Free text only inside WhatsApp's 24 hour service window (since the client's
 * last message); otherwise an approved template. The client must be readable by
 * the caller under row level security (Sales locked to own clients stay locked).
 * The message is stored and lands on the client timeline.
 *
 * Which number it goes out from (several numbers per tenant):
 *   account_id given: it must be this tenant's, active, and the caller must be
 *     allowed to send on it (rr_wa_can_use_account: owner of a personal number;
 *     admins, members with can_send, or all staff when it has no members, for a
 *     company number). Otherwise 403.
 *   not given: the thread's own number, else the caller's own number, else the
 *     tenant's only company number the caller may use; still unclear: 409.
 * The 24 hour window counts only the client's messages to THAT number.
 *
 * Auth: signed-in member who is not a viewer (verify_jwt is off; checked here).
 * Secret needed: HM_SECRET_BOX_KEY.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { openSecret, sendPayload, sendProblem, toWaNumber } from "../_shared/phase4.bundle.js"
import { GRAPH } from "../_shared/whatsappAccounts.ts"

type WaSendInput =
  | { kind: "text"; to: string; text: string }
  | { kind: "template"; to: string; template: string; language: string; params: string[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")

Deno.serve(withErrorLog("whatsapp-cloud-send", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return json({ error: "Sign in first" }, 401)
  if (caller.role === "viewer") return json({ error: "Viewers cannot send messages" }, 403)

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (body.confirm !== true) return json({ error: "Press Send to confirm" }, 400)

  const clientId = clean(body.client_id, 40)
  let clientName = ""
  if (clientId) {
    if (!UUID.test(clientId)) return json({ error: "Unknown client" }, 400)
    // Read through the caller's own session: no access, no send.
    const { data: c } = await caller.userDb.from("clients").select("id, company_name").eq("id", clientId).maybeSingle()
    if (!c) return json({ error: "You cannot message this client" }, 403)
    clientName = c.company_name
  }
  const to = toWaNumber(clean(body.to, 40))
  const input: WaSendInput =
    clean(body.kind, 10) === "template"
      ? {
        kind: "template",
        to,
        template: clean(body.template, 512),
        language: clean(body.language, 10) || "en",
        params: Array.isArray(body.params) ? body.params.slice(0, 10).map((p) => clean(p, 1024)) : [],
      }
      : { kind: "text", to, text: typeof body.text === "string" ? body.text : "" }

  // Which business number: the caller's choice, else the thread's, else theirs, else the only company one.
  const svc = serviceDb()
  type Cfg = { id: string; tenant_id: string; phone_number_id: string; access_token: string | null; is_active: boolean; status: string; scope: string; owner_user_id: string | null }
  const CFG_COLS = "id, tenant_id, phone_number_id, access_token, is_active, status, scope, owner_user_id"
  const canUse = async (id: string) => {
    const { data } = await caller.userDb.rpc("rr_wa_can_use_account", { p_account: id })
    return data === true
  }
  let accountId = clean(body.account_id, 40)
  if (accountId) {
    if (!UUID.test(accountId) || !(await canUse(accountId))) return json({ error: "You cannot send from this WhatsApp number" }, 403)
  } else {
    // The thread's own number: the latest message with this client or number that the caller can read.
    let q = caller.userDb.from("whatsapp_messages").select("account_id").not("account_id", "is", null).order("created_at", { ascending: false }).limit(1)
    q = clientId ? q.eq("client_id", clientId) : q.eq("contact_phone", to)
    const { data: thread } = await q
    const threadAccount = String(thread?.[0]?.account_id || "")
    if (threadAccount && (await canUse(threadAccount))) accountId = threadAccount
    let ambiguous = false
    if (!accountId) {
      const { data: mine } = await svc.from("tenant_whatsapp_configs").select("id").eq("tenant_id", caller.tenantId).eq("scope", "user").eq("owner_user_id", caller.appUserId).eq("is_active", true)
      if ((mine || []).length === 1) accountId = mine![0].id
      else if ((mine || []).length > 1) ambiguous = true
    }
    if (!accountId && !ambiguous) {
      const { data: company } = await svc.from("tenant_whatsapp_configs").select("id").eq("tenant_id", caller.tenantId).eq("scope", "company").eq("is_active", true)
      const usable: string[] = []
      for (const c of company || []) if (await canUse(c.id)) usable.push(c.id)
      if (usable.length === 1) accountId = usable[0]
      else if (usable.length > 1) ambiguous = true
    }
    if (ambiguous) return json({ error: "Choose which WhatsApp number to send from" }, 409)
    if (!accountId) return json({ error: "WhatsApp is not connected. An admin can connect it in Settings, WhatsApp, or connect your own number there." }, 409)
  }
  const { data: cfgRow } = await svc.from("tenant_whatsapp_configs").select(CFG_COLS).eq("id", accountId).eq("tenant_id", caller.tenantId).maybeSingle()
  const cfg = cfgRow as Cfg | null
  // Never another tenant's number.
  if (!cfg) return json({ error: "You cannot send from this WhatsApp number" }, 403)
  if (!cfg.is_active || !cfg.access_token || cfg.status === "disconnected" || cfg.status === "offboarded") {
    return json({ error: "This WhatsApp number is disconnected. Connect it again in Settings, WhatsApp." }, 409)
  }

  // Last inbound message from this contact ON THIS NUMBER, through the caller's session.
  const { data: last } = await caller.userDb
    .from("whatsapp_messages")
    .select("created_at")
    .eq("account_id", cfg.id)
    .eq("contact_phone", to)
    .eq("direction", "inbound")
    .order("created_at", { ascending: false })
    .limit(1)
  const problem = sendProblem(input, last?.[0]?.created_at ?? null, new Date().toISOString())
  if (problem) return json({ error: problem }, 400)

  let waId = ""
  let status: "sent" | "failed" = "failed"
  let error = ""
  try {
    const token = await openSecret(await secretBoxKey(), cfg.access_token, caller.tenantId, "whatsapp")
    const r = await fetch(`${GRAPH()}/${cfg.phone_number_id}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(sendPayload(input)),
      signal: AbortSignal.timeout(20000),
    })
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (r.ok) {
      waId = String(((j.messages as Record<string, unknown>[] | undefined) || [])[0]?.id || "")
      status = "sent"
    } else {
      error = String((j.error as Record<string, unknown> | undefined)?.message || `Meta answered ${r.status}`).slice(0, 300)
    }
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : "Could not reach WhatsApp"
  }

  const { data: row } = await svc
    .from("whatsapp_messages")
    .insert({
      tenant_id: caller.tenantId,
      account_id: cfg.id,
      source: "cloud_api",
      client_id: clientId || null,
      contact_phone: to,
      contact_name: clientName,
      direction: "outbound",
      channel: "cloud_api",
      wa_message_id: waId || null,
      template_name: input.kind === "template" ? input.template : "",
      body_text: input.kind === "text" ? input.text.trim() : `Template ${input.template}${input.params.length ? `: ${input.params.join(", ")}` : ""}`.slice(0, 4096),
      status,
      error_text: error,
      doc_type: ["quotation", "invoice", "agreement", "delivery_note"].includes(clean(body.doc_type, 20)) ? clean(body.doc_type, 20) : "",
      doc_ref: clean(body.doc_ref, 60),
      user_id: caller.appUserId,
    })
    .select("id, status, wa_message_id, created_at, account_id")
    .single()

  if (status === "failed") return json({ error: error || "WhatsApp refused the message", message: row }, 502)
  return json({ ok: true, message: row })
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
