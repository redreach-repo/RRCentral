// Public company signup for HighMast (gated: Red Reach approves first).
//
// Actions (POST JSON, no sign in needed; verify_jwt = false):
//   register      { company_name, industry, team_size, country, currency,
//                   contact_name, work_email, phone, current_tools,
//                   website (hidden honeypot, must be empty), started_at }
//                 Stores a tenant_signup_requests row (pending) and alerts the
//                 platform admins (in-app + Telegram through the alert router).
//   invite_check  { token }  -> company, email, state of a setup link
//   invite_accept { token, password, name }
//                 Creates the login (email confirmed) and the first admin of the
//                 new workspace. The link works once.
//
// Anti-spam: honeypot + minimum fill time (bots get a fake "received"),
// 5 requests per hour per IP, 3 per day per email, 20 setup tries per hour per IP.
// The raw setup token is never stored: only its SHA-256 hash.
//
// Deploy: Actions > Deploy Edge Functions (verify_jwt = false).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { corsFor, jsonReply, serviceDb } from "../_shared/phase4Http.ts"
import { rateLimitAllow as rateLimitRpc } from "../_shared/rateLimit.ts"
import { ipKey, isSetupToken, looksLikeBot, parseSignup, passwordProblem, sha256Hex } from "./signup.ts"

const RECEIVED = { ok: true, message: "Request received. Our team will review and email your workspace invite shortly." }

const INVITE_PROBLEM: Record<string, string> = {
  invalid: "This setup link is not valid. Check you copied the whole link from your email.",
  used: "This setup link was already used. Sign in with the email and password you chose.",
  revoked: "This setup link was replaced by a newer one. Use the latest email from us.",
  expired: "This setup link has expired. Reply to the invite email and we will send a new one.",
  suspended: "This workspace is paused. Contact the HighMast team.",
}

// deno-lint-ignore no-explicit-any
const rateLimitAllow = (sb: any, key: string, limit: number, windowSeconds: number) => rateLimitRpc(sb, key, limit, windowSeconds)

function clientIp(req: Request): string {
  return (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim()
}

Deno.serve(withErrorLog("tenant-signup", async (req: Request) => {
  const cors = corsFor(req)
  const reply = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return reply({ error: "POST only" }, 405)

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== "object") return reply({ error: "Send JSON" }, 400)
  const action = String(body.action || "")
  const sb = serviceDb()
  const ipHash = await ipKey(clientIp(req))

  if (action === "register") {
    if (looksLikeBot(body)) return reply(RECEIVED)
    const parsed = parseSignup(body)
    if (!parsed.ok) return reply({ error: parsed.error }, 400)
    const v = parsed.value
    const byIp = await rateLimitAllow(sb, `tenant-signup:ip:${ipHash}`, 5, 3600)
    const byEmail = await rateLimitAllow(sb, `tenant-signup:email:${(await sha256Hex(v.work_email)).slice(0, 32)}`, 3, 86400)
    if (!byIp.allowed || !byEmail.allowed) return reply({ error: "Too many requests. Please try again later." }, 429)

    const { data: row, error } = await sb.from("tenant_signup_requests").insert({ ...v, source_ip_hash: ipHash }).select("id").single()
    if (error || !row) return reply({ error: "Could not save your request. Please try again." }, 500)
    const { error: notifyError } = await sb.rpc("rr_platform_notify_signup", { p_request: row.id })
    if (notifyError) console.error("tenant-signup notify", notifyError.message)
    return reply(RECEIVED)
  }

  if (action === "invite_check" || action === "invite_accept") {
    if (!isSetupToken(body.token)) return reply({ state: "invalid", error: INVITE_PROBLEM.invalid }, 400)
    const tries = await rateLimitAllow(sb, `tenant-setup:ip:${ipHash}`, 20, 3600)
    if (!tries.allowed) return reply({ error: "Too many tries. Please wait an hour." }, 429)
    const tokenHash = await sha256Hex(body.token)

    const { data: peek, error: peekError } = await sb.rpc("rr_tenant_invite_peek", { p_token_hash: tokenHash })
    if (peekError) return reply({ error: "Could not check this link. Please try again." }, 500)
    const info = (peek || { state: "invalid" }) as Record<string, unknown>
    const state = String(info.state || "invalid")
    if (state !== "ok") return reply({ state, error: INVITE_PROBLEM[state] || INVITE_PROBLEM.invalid }, 400)

    if (action === "invite_check") {
      return reply({
        state,
        company_name: info.company_name,
        email: info.email,
        contact_name: info.contact_name,
        industry_preset: info.industry_preset,
        currency: info.currency,
        country: info.country,
        expires_at: info.expires_at,
      })
    }

    const problem = passwordProblem(body.password)
    if (problem) return reply({ error: problem }, 400)
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : String(info.contact_name || "")

    // Claim the invite first (row lock, once), then create the login.
    const { data: used, error: useError } = await sb.rpc("rr_tenant_invite_consume", { p_token_hash: tokenHash, p_name: name })
    if (useError || !used) return reply({ error: "This setup link can no longer be used." }, 400)
    const claim = used as { email: string; invite_id: string; tenant_id: string; company_name: string }

    const { error: authError } = await sb.auth.admin.createUser({
      email: claim.email,
      password: body.password as string,
      email_confirm: true,
      user_metadata: { full_name: name },
    })
    if (authError) {
      await sb.rpc("rr_tenant_invite_release", { p_invite: claim.invite_id })
      const exists = /already|registered|exists/i.test(authError.message || "")
      return reply({
        error: exists
          ? "A HighMast login already exists for this email. Contact the HighMast team to link it to your new workspace."
          : "Could not create your login. Please try again.",
      }, exists ? 409 : 500)
    }
    return reply({ ok: true, email: claim.email, company_name: claim.company_name })
  }

  return reply({ error: "Unknown action" }, 400)
}))
