// Admin-only: create or update a Supabase Auth user password for a member of
// the caller's OWN workspace (multi-tenant, 2026-12-27). The target email must
// already be an app_users row in the same tenant, so one company's admin can
// never set another company's password. The platform (Red Reach) workspace
// keeps its @redreach.ae rule.
// staff, or reset another person's two step sign in (lost phone).
// Both need the admin's own session to have finished two step sign in (aal2).
// The only admin's own lost phone is recovered from the Supabase dashboard
// (docs/TWO_STEP_RECOVERY.md), never from here.
// Deploy: Actions, "Deploy Edge Functions" (manage-auth-user, Verify JWT off).
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { serviceRoleKey } from "../_shared/supabaseKeys.ts"
import { z } from "npm:zod@4"

const DEFAULT_ORIGINS = [
  "https://redreach-repo.github.io",
  "https://highmast.redreach.ae",
  "https://redreach.ae",
  "https://www.redreach.ae",
  "http://localhost:5173",
  "http://localhost:4173",
]

const ALLOWED_DOMAIN = "redreach.ae"
const MIN_PASSWORD_LEN = 8

function allowedOrigins(): string[] {
  const raw = Deno.env.get("ALLOWED_ORIGINS")
  if (!raw) return DEFAULT_ORIGINS
  return raw.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean)
}

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") || ""
  const allowed = allowedOrigins()
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  }
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function json(status: number, body: unknown, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  })
}

function adminClient() {
  const url = Deno.env.get("SUPABASE_URL")
  const key = serviceRoleKey()
  if (!url || !key) throw new Error("Function is missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

/**
 * The target must be a team member of the caller's own workspace. The platform
 * workspace (Red Reach) also keeps its company domain rule.
 */
async function assertSameTenantMember(admin: ReturnType<typeof adminClient>, email: string, callerEmail: string) {
  if (!email.includes("@")) throw new HttpError(400, "Enter a valid email")
  const esc = (v: string) => v.replace(/[\\%_]/g, "\\$&")
  const [{ data: me }, { data: member }] = await Promise.all([
    admin.from("app_users").select("tenant_id").ilike("email", esc(callerEmail)).maybeSingle(),
    admin.from("app_users").select("tenant_id").ilike("email", esc(email)).maybeSingle(),
  ])
  if (!me?.tenant_id || !member || member.tenant_id !== me.tenant_id) {
    throw new HttpError(404, "Add this person under Settings, Users first (they must be in your workspace)")
  }
  const { data: tenant } = await admin.from("tenants").select("is_platform_admin").eq("id", me.tenant_id).maybeSingle()
  if (tenant?.is_platform_admin && !email.endsWith(`@${ALLOWED_DOMAIN}`)) {
    throw new HttpError(400, `Only @${ALLOWED_DOMAIN} emails are allowed in this workspace`)
  }
}

/** Claims of a token already checked by auth.getUser (aal, sub). */
export function tokenClaims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1] || ""
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")
    return JSON.parse(atob(b64)) as Record<string, unknown>
  } catch {
    return {}
  }
}

const SetPasswordBody = z.object({
  action: z.literal("set_password").optional(),
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().min(MIN_PASSWORD_LEN).max(200),
  name: z.string().trim().max(120).optional(),
})

const SignInBlockBody = z.object({
  action: z.enum(["block_sign_in", "restore_sign_in"]),
  email: z.string().trim().toLowerCase().max(254),
})

const ResetTwoStepBody = z.object({
  action: z.literal("reset_two_step"),
  email: z.string().trim().toLowerCase().max(254),
  reason: z.string().trim().min(3).max(200),
})

async function requireAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || ""
  const jwt = auth.replace(/^Bearer\s+/i, "").trim()
  if (!jwt) throw new HttpError(401, "Sign in first")
  const admin = adminClient()
  const { data, error } = await admin.auth.getUser(jwt)
  const email = data?.user?.email?.toLowerCase()
  if (error || !email) throw new HttpError(401, "Sign in first")
  const { data: member } = await admin
    .from("app_users")
    .select("active, role")
    .ilike("email", email.replace(/[\\%_]/g, "\\$&"))
    .maybeSingle()
  if (!member?.active || member.role !== "admin") {
    throw new HttpError(403, "Only admins can set login passwords")
  }
  if (tokenClaims(jwt).aal !== "aal2") {
    throw new HttpError(403, "Finish two step sign in on your own account first")
  }
  return { admin, email, userId: data.user!.id }
}

/** Find auth user id by email (paginated list — team is small). */
async function findAuthUserId(
  admin: ReturnType<typeof adminClient>,
  email: string,
): Promise<string | null> {
  const target = email.toLowerCase()
  let page = 1
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new HttpError(500, error.message)
    const hit = (data.users || []).find((u) => (u.email || "").toLowerCase() === target)
    if (hit) return hit.id
    if (!data.users?.length || data.users.length < 200) return null
    page += 1
    if (page > 20) return null
  }
}

Deno.serve(withErrorLog("manage-auth-user", async (req: Request) => {
  const cors = corsHeadersFor(req)
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors })
  }
  if (req.method !== "POST") {
    return json(405, { error: "POST only" }, cors)
  }

  try {
    const { admin, email: callerEmail, userId: callerId } = await requireAdmin(req)
    const raw = (await req.json().catch(() => ({}))) as { action?: string }

    if (raw.action === "reset_two_step") {
      const parsed = ResetTwoStepBody.safeParse(raw)
      if (!parsed.success) throw new HttpError(400, "Send the person's email and a short reason")
      const { email, reason } = parsed.data
      await assertSameTenantMember(admin, email, callerEmail)
      if (email === callerEmail) {
        throw new HttpError(400, "You cannot reset your own two step here. Use Remove my authenticator, or the Supabase dashboard if you lost your phone (docs/TWO_STEP_RECOVERY.md).")
      }
      const targetId = await findAuthUserId(admin, email)
      if (!targetId || targetId === callerId) throw new HttpError(404, "No sign in found for that email")
      const { data: factors, error: listErr } = await admin.auth.admin.mfa.listFactors({ userId: targetId })
      if (listErr) throw new HttpError(500, listErr.message)
      let removed = 0
      for (const f of factors?.factors || []) {
        const { error: delErr } = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: targetId })
        if (delErr) throw new HttpError(500, delErr.message)
        removed += 1
      }
      // Sign the person out everywhere so the next sign in asks them to set up a new authenticator.
      // (auth.admin.signOut takes a session token, not a user id, so delete the sessions in SQL.)
      await admin.rpc("rr_auth_revoke_sessions", { p_auth_user: targetId }).then(() => undefined, () => undefined)
      await admin.from("audit_log").insert({
        table_name: "auth.mfa_factors",
        operation: "DELETE",
        row_id: targetId,
        actor_email: callerEmail,
        changed_fields: ["two_step_reset"],
        new_data: { email, removed, reason },
      })
      return json(200, { ok: true, removed, email }, cors)
    }

    // Offboarding (Phase 1B): the app first calls rr_offboard_member (access off,
    // WhatsApp/Telegram rights removed, sessions deleted, audit row). This blocks
    // the sign in itself, so a password or magic link cannot start a new session.
    if (raw.action === "block_sign_in" || raw.action === "restore_sign_in") {
      const parsed = SignInBlockBody.safeParse(raw)
      if (!parsed.success) throw new HttpError(400, "Send the person's email")
      const { email, action } = parsed.data
      if (email === callerEmail) throw new HttpError(400, "You cannot block your own sign in")
      const { data: member } = await admin
        .from("app_users")
        .select("active, tenant_id")
        .ilike("email", email.replace(/[\\%_]/g, "\\$&"))
        .maybeSingle()
      const { data: me } = await admin
        .from("app_users")
        .select("tenant_id")
        .ilike("email", callerEmail.replace(/[\\%_]/g, "\\$&"))
        .maybeSingle()
      if (!member || member.tenant_id !== me?.tenant_id) throw new HttpError(404, "No team member with that email here")
      if (action === "block_sign_in" && member.active) throw new HttpError(409, "Offboard the person first")
      const targetId = await findAuthUserId(admin, email)
      if (!targetId) return json(200, { ok: true, email, blocked: action === "block_sign_in", note: "No sign in existed" }, cors)
      const { error } = await admin.auth.admin.updateUserById(targetId, {
        ban_duration: action === "block_sign_in" ? "876000h" : "none",
      })
      if (error) throw new HttpError(500, error.message)
      let revoked = 0
      if (action === "block_sign_in") {
        const { data } = await admin.rpc("rr_auth_revoke_sessions", { p_auth_user: targetId })
        revoked = Number(data) || 0
      }
      await admin.from("audit_log").insert({
        tenant_id: member.tenant_id,
        table_name: "auth.users",
        operation: "SECURITY",
        row_id: targetId,
        actor_email: callerEmail,
        changed_fields: [action],
        new_data: { event: action, email, tenant_id: member.tenant_id, sessions_revoked: revoked },
      })
      return json(200, { ok: true, email, blocked: action === "block_sign_in", sessions_revoked: revoked }, cors)
    }

    const parsed = SetPasswordBody.safeParse(raw)
    if (!parsed.success) {
      throw new HttpError(400, `Send an email and a password of at least ${MIN_PASSWORD_LEN} characters`)
    }
    const { email, password } = parsed.data
    const name = parsed.data.name || ""

    await assertSameTenantMember(admin, email, callerEmail)

    const existingId = await findAuthUserId(admin, email)
    if (existingId) {
      const { error } = await admin.auth.admin.updateUserById(existingId, {
        password,
        email_confirm: true,
        user_metadata: name ? { name } : undefined,
      })
      if (error) throw new HttpError(400, error.message)
      return json(200, { ok: true, created: false, email }, cors)
    }

    const { error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: name ? { name } : {},
    })
    if (error) throw new HttpError(400, error.message)
    return json(200, { ok: true, created: true, email }, cors)
  } catch (e) {
    if (e instanceof HttpError) {
      return json(e.status, { error: e.message }, cors)
    }
    return json(500, { error: e instanceof Error ? e.message : "Server error" }, cors)
  }
}))
