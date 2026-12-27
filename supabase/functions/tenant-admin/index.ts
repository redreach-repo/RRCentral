// Red Reach platform admin actions on company signups (HighMast multi-tenant).
//
// Signed-in platform admin only: the caller's own JWT runs every RPC, and each
// RPC checks rr_is_platform_admin() in the database (an admin of any other
// workspace is refused there too).
//
// Actions (POST JSON):
//   approve     { request_id, industry_preset?, module_flags? }
//               New isolated workspace + single-use 7 day setup link, welcome
//               email through the platform Zoho Mail connection.
//   info        { request_id, note }   Request more info (emails the contact)
//   decline     { request_id, note }   Decline with a reason (emails the contact)
//   reissue     { tenant_id }          New setup link; older unused links stop
//   set_status  { tenant_id, status }  active or suspended
//
// Replies carry invite_url so the admin can copy the link when email is not
// connected (emailed: false).
// Optional secret: HIGHMAST_APP_URL (default https://highmast.redreach.ae).
// Deploy: Actions > Deploy Edge Functions (verify_jwt = false; checks the JWT itself).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, serviceDb } from "../_shared/phase4Http.ts"
import { platformTenantId } from "../_shared/tenantScope.ts"
import { zohoMailer } from "../_shared/zohoMail.ts"
import { reviewEmail, setupUrl, welcomeEmail } from "../tenant-signup/signup.ts"

const appUrl = () => (Deno.env.get("HIGHMAST_APP_URL") || "https://highmast.redreach.ae").replace(/\/$/, "")
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function platformName(): Promise<string> {
  const { data } = await serviceDb().from("tenants").select("name").eq("id", platformTenantId()).maybeSingle()
  return (data?.name as string) || "HighMast"
}

async function send(to: string, mail: { subject: string; body: string; html?: string }): Promise<boolean> {
  try {
    const mailer = await zohoMailer(serviceDb(), platformTenantId())
    if (!mailer) return false
    await mailer([{ to, ...mail }])
    return true
  } catch (e) {
    console.error("tenant-admin mail", (e as Error).message)
    return false
  }
}

Deno.serve(withErrorLog("tenant-admin", async (req: Request) => {
  const cors = corsFor(req)
  const reply = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return reply({ error: "POST only" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return reply({ error: "Sign in first" }, 401)
  const { data: isPlatform } = await caller.userDb.rpc("rr_is_platform_admin")
  if (isPlatform !== true) return reply({ error: "Only Red Reach platform admins can do this" }, 403)

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = String(body.action || "")
  const db = caller.userDb

  if (action === "approve") {
    if (!UUID.test(String(body.request_id || ""))) return reply({ error: "Pick a request" }, 400)
    const { data, error } = await db.rpc("rr_platform_approve_signup", {
      p_request: body.request_id,
      p_industry_preset: typeof body.industry_preset === "string" ? body.industry_preset : null,
      p_module_flags: typeof body.module_flags === "string" ? body.module_flags : null,
    })
    if (error || !data) return reply({ error: error?.message || "Could not approve" }, 400)
    const r = data as { tenant_id: string; token: string; expires_at: string; email: string; company_name: string; contact_name: string }
    const url = setupUrl(appUrl(), r.token)
    const emailed = await send(r.email, welcomeEmail({
      contactName: r.contact_name, companyName: r.company_name, url, expiresAt: r.expires_at, platformName: await platformName(),
    }))
    return reply({ ok: true, tenant_id: r.tenant_id, invite_url: url, expires_at: r.expires_at, email: r.email, emailed })
  }

  if (action === "info" || action === "decline") {
    if (!UUID.test(String(body.request_id || ""))) return reply({ error: "Pick a request" }, 400)
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : ""
    if (action === "info" && !note) return reply({ error: "Write what you need to know" }, 400)
    const status = action === "info" ? "info_requested" : "declined"
    const { error } = await db.rpc("rr_platform_set_signup_status", { p_request: body.request_id, p_status: status, p_note: note })
    if (error) return reply({ error: error.message }, 400)
    const { data: row } = await db.from("tenant_signup_requests").select("work_email, contact_name, company_name").eq("id", body.request_id).maybeSingle()
    const emailed = row
      ? await send(row.work_email, reviewEmail({ contactName: row.contact_name, companyName: row.company_name, status, note, platformName: await platformName() }))
      : false
    return reply({ ok: true, status, emailed })
  }

  if (action === "reissue") {
    if (!UUID.test(String(body.tenant_id || ""))) return reply({ error: "Pick a company" }, 400)
    const { data, error } = await db.rpc("rr_platform_reissue_invite", { p_tenant: body.tenant_id })
    if (error || !data) return reply({ error: error?.message || "Could not send a new link" }, 400)
    const r = data as { token: string; expires_at: string; email: string; company_name: string }
    const { data: reqRow } = await serviceDb().from("tenants").select("signup_request_id").eq("id", body.tenant_id).maybeSingle()
    let contact = ""
    if (reqRow?.signup_request_id) {
      const { data: sr } = await db.from("tenant_signup_requests").select("contact_name").eq("id", reqRow.signup_request_id).maybeSingle()
      contact = sr?.contact_name || ""
    }
    const url = setupUrl(appUrl(), r.token)
    const emailed = await send(r.email, welcomeEmail({
      contactName: contact, companyName: r.company_name, url, expiresAt: r.expires_at, platformName: await platformName(),
    }))
    return reply({ ok: true, invite_url: url, expires_at: r.expires_at, email: r.email, emailed })
  }

  if (action === "set_status") {
    if (!UUID.test(String(body.tenant_id || ""))) return reply({ error: "Pick a company" }, 400)
    const status = String(body.status || "")
    if (status !== "active" && status !== "suspended") return reply({ error: "Status must be active or suspended" }, 400)
    const { error } = await db.rpc("rr_platform_set_tenant_status", { p_tenant: body.tenant_id, p_status: status })
    if (error) return reply({ error: error.message }, 400)
    return reply({ ok: true, status })
  }

  return reply({ error: "Unknown action" }, 400)
}))
