/**
 * Phase 4: connect, test and disconnect a tenant's own integrations
 * (WhatsApp Business Cloud API, Telegram bot, tax and e-invoicing providers),
 * and the status of every integration for the Integrations Hub.
 *
 * Auth: signed-in member, checked with their own JWT (verify_jwt is off and the
 * check is here). "status" is open to every member and returns pills only.
 * WhatsApp actions (whatsapp.ts) let any member who is not a viewer connect and
 * manage their OWN number; company numbers and everything else need an admin
 * (Owner or Admin) of the tenant.
 * Embedded Signup also needs the secrets META_APP_ID and META_APP_SECRET.
 * Credentials are sealed with AES-256-GCM (secret HM_SECRET_BOX_KEY) before
 * they are stored and are never returned: replies carry masked metadata only.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, secretBoxKey, serviceDb } from "../_shared/phase4Http.ts"
import { functionsBase } from "../_shared/whatsappAccounts.ts"
import { integrationExtensions } from "./extensions.ts"
import { handleWhatsApp, whatsappPill } from "./whatsapp.ts"

const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")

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
      whatsappPill(svc, tenant),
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
        whatsapp: wa,
        ...ext,
      },
    })
  }

  // E-invoice validate and send: Finance (managers) and admins, checked in compliance.ts.
  if (action.startsWith("einvoice_")) {
    const handled = await integrationExtensions.handle(action, { body, svc, tenant, caller, json, functionsBase: functionsBase() })
    return handled || json({ error: "Unknown action" }, 400)
  }

  // WhatsApp numbers: personal numbers are managed by their owner, so these
  // actions do their own checks (company numbers and manual credentials: admins).
  const wa = await handleWhatsApp(action, { body, svc, tenant, caller, json, admin })
  if (wa) return wa

  if (!admin) return json({ error: "Only an admin can manage integrations" }, 403)

  const handled = await integrationExtensions.handle(action, { body, svc, tenant, caller, json, functionsBase: functionsBase() })
  if (handled) return handled
  return json({ error: "Unknown action" }, 400)
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
