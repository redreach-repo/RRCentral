/**
 * Phase 4C: send one WhatsApp message through the tenant's own Cloud API number,
 * after a person pressed Send (confirm: true). Never called by the AI.
 *
 * Free text only inside WhatsApp's 24 hour service window (since the client's
 * last message); otherwise an approved template. The client must be readable by
 * the caller under row level security (Sales locked to own clients stay locked).
 * The message is stored and lands on the client timeline.
 *
 * Auth: signed-in member who is not a viewer (verify_jwt is off; checked here).
 * Secret needed: HM_SECRET_BOX_KEY.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { openSecret, sendPayload, sendProblem, toWaNumber } from "../_shared/phase4.bundle.js"

type WaSendInput =
  | { kind: "text"; to: string; text: string }
  | { kind: "template"; to: string; template: string; language: string; params: string[] }

const GRAPH = () => `https://graph.facebook.com/${(Deno.env.get("META_GRAPH_VERSION") || "v23.0").replace(/[^v0-9.]/g, "")}`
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

  // Last inbound message from this number, through the caller's session.
  const { data: last } = await caller.userDb
    .from("whatsapp_messages")
    .select("created_at")
    .eq("contact_phone", to)
    .eq("direction", "inbound")
    .order("created_at", { ascending: false })
    .limit(1)
  const problem = sendProblem(input, last?.[0]?.created_at ?? null, new Date().toISOString())
  if (problem) return json({ error: problem }, 400)

  const svc = serviceDb()
  const { data: cfg } = await svc
    .from("tenant_whatsapp_configs")
    .select("phone_number_id, access_token, is_active")
    .eq("tenant_id", caller.tenantId)
    .maybeSingle()
  if (!cfg || !cfg.is_active) return json({ error: "WhatsApp is not connected. An admin can connect it in Settings, Integrations." }, 409)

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
    .select("id, status, wa_message_id, created_at")
    .single()

  if (status === "failed") return json({ error: error || "WhatsApp refused the message", message: row }, 502)
  return json({ ok: true, message: row })
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
