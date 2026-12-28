// Lead intake: website forms, WhatsApp click to chat links and the AI CRM
// landing page all arrive here. Deploy with Verify JWT OFF (supabase/config.toml).
//
//   GET  ?form_token=1        a token for a website form (good 3 s to 2 h), plus
//                             the CAPTCHA site key when Turnstile is on
//   GET  ?wa=1&text=..&utm_*  counts a WhatsApp click, then sends it to wa.me
//   POST {name, email, phone, company, message, channel, pipeline, utm_*, page_url,
//         form_token, captcha_token, client_ref}
//   POST {action: "confirm", client_ref, email}   with x-lead-secret only (WordPress)
//
// client_ref is the website form's own random id. With it, the enquiry is
// claimed (a "pending" website_inquiries row, unique per tenant) right after
// the form token, CAPTCHA and limits pass and before any CRM write, so a
// retry never makes a second CRM record and a half-finished run is finished
// later. "confirm" only reports or finishes such a claim; it never creates a
// lead, so the server path cannot go round the CAPTCHA or the limits.
//
// A POST needs the shared LEAD_INTAKE_SECRET in x-lead-secret (for servers,
// such as the landing page) or a form token plus CAPTCHA (for browsers).
// This is the only way a public enquiry gets in: anon has no INSERT on
// website_inquiries (20261375090400). Browser posts are limited per sender
// (hashed IP) and then by a global breaker, in atomic rr_rate_limit_hit
// buckets; created_at is always the server clock. CAPTCHA: set
// LEAD_CAPTCHA_PROVIDER to turnstile (with LEAD_CAPTCHA_SITE_KEY and
// LEAD_CAPTCHA_SECRET) or to none on purpose; unset refuses browser posts.
// The rules (matching, owner, tokens, limits) are in app/src/lib/leadIntake.ts, bundled.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import {
  captchaConfig,
  checkLeadLimits,
  claimCutoff,
  claimMatchesEmail,
  claimVerdict,
  formTokenProblem,
  LEAD_OWNER_KEYS,
  LEAD_WHATSAPP_KEY,
  leadFromClaim,
  leadSourceLabel,
  makeFormToken,
  matchContact,
  matchCrm,
  nextAccountReference,
  parseClientRef,
  parseLead,
  pickLeadOwner,
  senderHash,
  senderIp,
  turnstileProblem,
  whatsappRedirect,
} from "./leadIntake.bundle.js"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { serviceRoleKey } from "../_shared/supabaseKeys.ts"
import { platformTenantId, scopedDb } from "../_shared/tenantScope.ts"

// The bundle is plain JS; these mirror app/src/lib/leadIntake.ts.
type IntakeLead = {
  name: string
  company: string
  email: string
  phone: string
  message: string
  vertical: string
  channel: string
  pipeline: string
  utm: { source: string; medium: string; campaign: string; term: string; content: string }
  page_url: string
}
type LeadLimitKind = "lead" | "click"
type LeadLimitResult = "ok" | "sender" | "global"

const DEFAULT_ORIGINS = [
  "https://redreach-repo.github.io",
  "https://highmast.redreach.ae",
  "https://redreach.ae",
  "https://www.redreach.ae",
  "http://localhost:5173",
  "http://localhost:4173",
]

function corsHeadersFor(req: Request): Record<string, string> {
  const raw = Deno.env.get("ALLOWED_ORIGINS")
  const allowed = raw ? raw.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean) : DEFAULT_ORIGINS
  const origin = req.headers.get("Origin") || ""
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-lead-secret",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  }
}

/** What a claim (a website_inquiries row with a client_ref) carries between runs. */
const CLAIM_COLUMNS =
  "id, status, claimed_at, client_ref, name, company, email, phone, vertical, message, channel, pipeline, " +
  "utm_source, utm_medium, utm_campaign, utm_term, utm_content, page_url, crm_id, account_id, deal_id, owner_user_id, matched"

const today = () => new Date().toISOString().slice(0, 10)

/** A value for a PostgREST or() filter, quoted so commas and brackets stay data. */
const q = (v: string) => `"${v.replace(/["\\]/g, "")}"`

/** Filters that find possible matches; the bundled rules then pick the real one. */
function matchFilters(lead: { email: string; phone: string }, emailCols: string[], phoneCols: string[]): string {
  const last7 = lead.phone.replace(/\D/g, "").slice(-7)
  return [
    ...(lead.email ? emailCols.map((c) => `${c}.ilike.${q(lead.email)}`) : []),
    ...(last7.length === 7 ? phoneCols.map((c) => `${c}.ilike.${q(`%${last7}%`)}`) : []),
  ].join(",")
}

Deno.serve(withErrorLog("lead-intake", async (req) => {
  const cors = corsHeadersFor(req)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
    })
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })

  // Fail closed: without the secret there are no tokens and no leads.
  const secret = Deno.env.get("LEAD_INTAKE_SECRET") || ""
  if (!secret) return json({ error: "LEAD_INTAKE_SECRET is not set" }, 503)
  const url = Deno.env.get("SUPABASE_URL")
  const key = serviceRoleKey()
  if (!url || !key) return json({ error: "Server misconfigured" }, 500)
  // Red Reach's own job: every query is limited to the platform tenant (multi-tenant, 2026-12-27).
  const sb = scopedDb(createClient(url, key, { auth: { persistSession: false } }), platformTenantId())

  const params = new URL(req.url).searchParams
  const ip = senderIp(req.headers)
  const ipHash = await senderHash(ip, secret)
  const captcha = captchaConfig((k: string) => Deno.env.get(k))
  if (captcha.mode === "misconfigured") console.error(`lead-intake: CAPTCHA ${captcha.problem}; browser posts are refused`)

  /** Per sender, then the global breaker (atomic buckets, not row counts). Fails closed. */
  const limit = async (kind: LeadLimitKind): Promise<LeadLimitResult> => {
    try {
      return await checkLeadLimits(async (key: string, max: number, windowSeconds: number) => {
        const { data, error } = await sb.rpc("rr_rate_limit_hit", { p_key: key, p_limit: max, p_window_seconds: windowSeconds })
        if (error) throw new Error(error.message)
        return data === true
      }, kind, ipHash) as LeadLimitResult
    } catch (e) {
      console.error("lead-intake: rate limit check failed", e instanceof Error ? e.message : e)
      return "global"
    }
  }

  const loadSettings = async (): Promise<Record<string, string>> => {
    const { data } = await sb
      .from("app_settings")
      .select("key, value")
      .in("key", [...Object.values(LEAD_OWNER_KEYS), LEAD_WHATSAPP_KEY, "whatsappCountryCode"])
    const out: Record<string, string> = {}
    for (const r of (data || []) as { key: string; value: string }[]) out[r.key] = r.value
    return out
  }

  if (req.method === "GET") {
    if (params.get("form_token") === "1") {
      return json({
        form_token: await makeFormToken(secret),
        captcha: captcha.mode === "turnstile" ? { provider: "turnstile", site_key: captcha.siteKey } : null,
      })
    }
    if (params.get("wa") === "1") {
      const target = whatsappRedirect(await loadSettings(), params.get("text") || "")
      // A click is counted, not a lead: the person has not told us who they are yet.
      if ((await limit("click")) === "ok") {
        const u = (k: string) => (params.get(`utm_${k}`) || "").slice(0, 200)
        const utm = { source: u("source"), medium: u("medium"), campaign: u("campaign"), term: u("term"), content: u("content") }
        await sb.from("website_inquiries").insert({
          name: "WhatsApp click",
          email: "",
          status: "click",
          channel: "whatsapp",
          source: leadSourceLabel({ channel: "whatsapp", utm }),
          utm_source: utm.source,
          utm_medium: utm.medium,
          utm_campaign: utm.campaign,
          utm_term: utm.term,
          utm_content: utm.content,
          page_url: (params.get("page") || req.headers.get("referer") || "").slice(0, 500),
          ip_hash: ipHash,
        })
      }
      return new Response(null, { status: 302, headers: { ...cors, Location: target, "Cache-Control": "no-store" } })
    }
    return json({ error: "Not found" }, 404)
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw) return json({ error: "Send the lead as JSON" }, 400)
  const bySecret = (req.headers.get("x-lead-secret") || "") === secret
  const clientRef = parseClientRef(raw.client_ref)
  if (clientRef === null) return json({ error: "That form id is not valid, reload the page" }, 400)

  /** The claim row for this client_ref, if one exists. */
  const findClaim = async (ref: string): Promise<Record<string, unknown> | null> => {
    const { data, error } = await sb.from("website_inquiries").select(CLAIM_COLUMNS).eq("client_ref", ref).limit(1).maybeSingle()
    if (error) throw new Error(`Could not read the enquiry: ${error.message}`)
    return (data as unknown as Record<string, unknown> | null) || null
  }
  /** Take over a claim whose run stopped half way. Atomic: only one caller gets the row back. */
  const takeOver = async (id: string): Promise<Record<string, unknown> | null> => {
    const { data, error } = await sb
      .from("website_inquiries")
      .update({ claimed_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "pending")
      .or(`claimed_at.is.null,claimed_at.lt.${q(claimCutoff())}`)
      .select(CLAIM_COLUMNS)
    if (error) throw new Error(`Could not take over the enquiry: ${error.message}`)
    return ((data || []) as unknown as Record<string, unknown>[])[0] || null
  }
  /** Answer for an enquiry already claimed under the same client_ref. */
  const settleExisting = async (row: Record<string, unknown>): Promise<Response> => {
    const verdict = claimVerdict(row as { status: string; claimed_at: string | null })
    if (verdict === "done") return json({ ok: true, accepted: true, duplicate: true, matched: row.matched === true })
    if (verdict === "busy") return json({ error: "This enquiry is being saved. Try again in a few minutes." }, 409)
    const mine = await takeOver(String(row.id))
    if (!mine) return json({ error: "This enquiry is being saved. Try again in a few minutes." }, 409)
    return await finish(mine)
  }

  /** The website_inquiries fields of a lead. */
  const inquiryFields = (l: IntakeLead) => ({
    name: l.name || l.company,
    company: l.company,
    email: l.email,
    phone: l.phone,
    vertical: l.vertical,
    message: l.message,
    channel: l.channel,
    pipeline: l.pipeline,
    source: leadSourceLabel(l),
    utm_source: l.utm.source,
    utm_medium: l.utm.medium,
    utm_campaign: l.utm.campaign,
    utm_term: l.utm.term,
    utm_content: l.utm.content,
    page_url: l.page_url,
  })

  /** Save progress on the claim, so a run that stops half way never repeats a CRM insert. */
  const checkpoint = async (claimId: string, patch: Record<string, unknown>) => {
    const { error } = await sb.from("website_inquiries").update(patch).eq("id", claimId)
    if (error) throw new Error(`Could not save the enquiry: ${error.message}`)
  }

  /** Put the lead into the CRM (or the AI CRM) and keep the enquiry. With a claim, every step is safe to repeat. */
  async function intake(l: IntakeLead, claim: Record<string, unknown> | null): Promise<Response> {
    const claimId = claim ? String(claim.id) : ""
    const done = {
      crm: claim && typeof claim.crm_id === "string" ? claim.crm_id : "",
      account: claim && typeof claim.account_id === "string" ? claim.account_id : "",
      deal: claim && typeof claim.deal_id === "string" ? claim.deal_id : "",
      owner: claim && typeof claim.owner_user_id === "string" ? claim.owner_user_id : "",
    }
    const settings = await loadSettings()
    const cc = settings.whatsappCountryCode || "971"
    const { data: users } = await sb.from("app_users").select("id, name, email, active")
    const activeUsers = ((users || []) as { id: string; name: string; email: string; active: boolean | null }[]).filter(
      (u) => u.active !== false,
    )
    let ownerId: string | null = done.owner || null
    if (!ownerId) {
      const owner = pickLeadOwner(settings, activeUsers.map((u) => u.id))
      if (owner.last) await sb.from("app_settings").upsert({ key: LEAD_OWNER_KEYS.last, value: owner.last }, { onConflict: "tenant_id,key" })
      ownerId = owner.ownerId
      if (claimId && ownerId) await checkpoint(claimId, { owner_user_id: ownerId })
    }
    const ownerUser = activeUsers.find((u) => u.id === ownerId)
    const source = leadSourceLabel(l)
    const note = [
      `New lead from ${source}`,
      l.vertical ? `Desk: ${l.vertical}` : "",
      l.page_url ? `Page: ${l.page_url}` : "",
      l.message,
    ].filter(Boolean).join("\n")

    let accountId: string | null = done.account || null
    let crmId = done.crm
    let dealId = done.deal
    let matched = claim ? claim.matched === true : false

    if (l.pipeline === "ai_crm") {
      // A claim that already names its account is finished only if that account exists.
      let accountReady = false
      if (accountId) {
        const { data: existing } = await sb.from("accounts").select("id").eq("id", accountId).limit(1).maybeSingle()
        accountReady = !!existing
      }
      if (!accountReady && !accountId) {
        // Phone first, then email, across AI CRM account contacts.
        const filters = matchFilters(l, ["email"], ["phone", "whatsapp"])
        const { data: candidates } = await sb
          .from("account_contacts")
          .select("id, account_id, name, email, phone, whatsapp, accounts!inner(type)")
          .eq("accounts.type", "ai_crm_client")
          .or(filters)
          .limit(50)
        const contact = matchContact((candidates || []) as { id: string; account_id: string; email: string; phone: string; whatsapp: string }[], l, cc)
        if (contact) {
          accountId = contact.account_id
          matched = true
          accountReady = true
          if (claimId) await checkpoint(claimId, { account_id: accountId, matched: true })
        }
      }
      if (!accountReady) {
        // Saved before the insert: a retry re-uses this id, so it can never add a second account.
        const newId = accountId || crypto.randomUUID()
        if (claimId && !accountId) await checkpoint(claimId, { account_id: newId })
        const { data: refRows } = await sb.from("accounts").select("reference").eq("type", "ai_crm_client")
        const refs = ((refRows || []) as { reference: string }[]).map((r) => r.reference)
        for (let attempt = 0; attempt < 5 && !accountReady; attempt++) {
          const reference = nextAccountReference("ai_crm_client", refs)
          const { error } = await sb
            .from("accounts")
            .insert({
              id: newId,
              type: "ai_crm_client",
              name: l.company || l.name,
              reference,
              status: "prospect",
              owner_user_id: ownerId,
              source,
              notes: note,
              created_by: "lead-intake",
            })
          if (!error) {
            accountReady = true
          } else if (error.code === "23505") {
            // Either a parallel run already added this very account (done), or the reference is taken (try the next).
            const { data: same } = await sb.from("accounts").select("id").eq("id", newId).limit(1).maybeSingle()
            if (same) accountReady = true
            else refs.push(reference)
          } else {
            throw new Error(`Could not add the account: ${error.message}`)
          }
        }
        if (!accountReady) throw new Error("Could not find a free account reference")
        accountId = newId
      }
      // A new account (not a matched contact) gets its primary contact once, also when a run stopped before it.
      if (!matched) {
        const { data: hasContact } = await sb.from("account_contacts").select("id").eq("account_id", accountId).limit(1).maybeSingle()
        if (!hasContact) {
          const { error } = await sb.from("account_contacts").insert({
            account_id: accountId,
            name: l.name,
            email: l.email,
            phone: l.phone,
            whatsapp: l.channel === "whatsapp" ? l.phone : "",
            is_primary: true,
          })
          // With a claim, stop so the retry adds it; without one (landing page) keep the lead, as before.
          if (error && claimId) throw new Error(`Could not add the contact: ${error.message}`)
          if (error) console.error("lead-intake: could not add the contact", error.message)
        }
      }
      if (!dealId) {
        // One open deal per account: a known contact with an open deal gets a note, not a second deal.
        const { data: open } = await sb
          .from("sales_deals")
          .select("id")
          .eq("account_id", accountId)
          .not("stage", "in", "(signed,lost)")
          .limit(1)
          .maybeSingle()
        if (open) {
          dealId = (open as { id: string }).id
        } else {
          const { data: deal, error } = await sb
            .from("sales_deals")
            .insert({
              account_id: accountId,
              stage: "lead",
              source,
              owner_user_id: ownerId,
              next_action: "Call the new lead",
              next_action_date: today(),
              notes: note,
              created_by: "lead-intake",
            })
            .select("id")
            .single()
          if (error) throw new Error(`Could not add the deal: ${error.message}`)
          dealId = (deal as { id: string }).id
        }
        if (claimId) await checkpoint(claimId, { deal_id: dealId })
        await sb.from("account_activities").insert({
          account_id: accountId,
          kind: "system",
          body: note,
          user_email: "lead-intake",
        })
      }
    } else {
      // A claim that already names its CRM row is finished only if that row exists.
      let crmDone = false
      if (crmId) {
        const { data: existing } = await sb.from("crm").select("id").eq("id", crmId).limit(1).maybeSingle()
        crmDone = !!existing
      }
      if (!crmDone) {
        // Contacts kept inside a CRM row are checked on the rows found by the row's own fields.
        const filters = matchFilters(l, ["email_phone"], ["mobile_number", "office_number", "email_phone"])
        const { data: rows } = await sb
          .from("crm")
          .select("id, pipeline_stage, mobile_number, office_number, email_phone, contacts, notes")
          .or(filters)
          .limit(50)
        const hit = matchCrm((rows || []) as { id: string; pipeline_stage: string; mobile_number: string; office_number: string; email_phone: string; contacts: { phone?: string; email?: string }[]; notes: string }[], l, cc)
        const stamp = new Date().toISOString()
        if (hit) {
          matched = true
          crmId = hit.id
          await sb
            .from("crm")
            .update({ notes: [note, hit.notes].filter(Boolean).join("\n\n").slice(0, 20000), updated_at: stamp, updated_by: "lead-intake" })
            .eq("id", hit.id)
          if (claimId) await checkpoint(claimId, { crm_id: crmId, matched: true })
        } else {
          crmId = crmId || crypto.randomUUID()
          // Saved before the insert: a retry re-uses this id, so it can never add a second row.
          if (claimId) await checkpoint(claimId, { crm_id: crmId })
          const { error } = await sb.from("crm").insert({
            id: crmId,
            company_name: l.company || l.name,
            primary_contact: l.name,
            email_phone: l.email,
            mobile_number: l.phone,
            office_number: "",
            notes: note,
            follow_up_date: today(),
            next_action: "Call the new lead",
            owner: ownerUser?.name || "",
            company_owner: "",
            address: "",
            website: "",
            trn: "",
            pipeline_stage: "Lead",
            quote_ref: "",
            outcome_reason: "",
            calendar_event_id: "",
            contacts: [{ id: crypto.randomUUID(), name: l.name, email: l.email, phone: l.phone, role: "Primary" }],
            created_by: "lead-intake",
            updated_by: "lead-intake",
            created_at: stamp,
            updated_at: stamp,
          })
          // 23505: the same id is already there (a parallel run), which is the row we want.
          if (error && error.code !== "23505") throw new Error(`Could not add the CRM lead: ${error.message}`)
        }
      }
    }

    const result = {
      status: "converted",
      crm_id: crmId,
      account_id: accountId,
      deal_id: dealId,
      owner_user_id: ownerId,
      matched,
    }
    if (claimId) {
      await checkpoint(claimId, result)
    } else {
      const { error: logError } = await sb.from("website_inquiries").insert({ ...inquiryFields(l), ...result, ip_hash: ipHash })
      if (logError) console.error("lead-intake: could not log the lead", logError.message)
    }
    return json({ ok: true, accepted: true, matched })
  }

  /** Finish a claim from what was stored on it (the lead that passed the checks). */
  async function finish(row: Record<string, unknown>): Promise<Response> {
    return await intake(leadFromClaim(row), row)
  }

  // WordPress asks, with the shared secret, whether lead-intake took a form
  // enquiry. It can only report or finish a claim that already passed the
  // CAPTCHA and limits in the visitor's browser: it never creates one.
  if (raw.action === "confirm") {
    if (!bySecret) return json({ error: "Not allowed" }, 401)
    if (!clientRef) return json({ error: "Give the form id" }, 400)
    const row = await findClaim(clientRef)
    if (!row || !claimMatchesEmail(row, raw.email)) return json({ ok: false, accepted: false }, 404)
    return await settleExisting(row)
  }

  if (!bySecret) {
    const problem = await formTokenProblem(String(raw.form_token || ""), secret)
    if (problem) return json({ error: problem }, 401)
  }
  const parsed = parseLead(raw)
  // A bot filled the hidden field: say thanks and keep nothing.
  if ("spam" in parsed && parsed.spam) return json({ ok: true })
  if ("error" in parsed) return json({ error: parsed.error }, 400)
  const lead = parsed.lead as IntakeLead
  if (!bySecret) {
    // CAPTCHA before the limiter, so bots without a pass cannot use up the buckets.
    if (captcha.mode === "misconfigured") return json({ error: "The website form is not set up yet. Email us instead." }, 503)
    if (captcha.mode === "turnstile") {
      const problem = await turnstileProblem(String(raw.captcha_token || ""), captcha.secret, ip, fetch)
      if (problem) return json({ error: problem }, 403)
    }
    const verdict = await limit("lead")
    if (verdict !== "ok") return json({ error: "Too many messages. Try again in a few minutes." }, 429)
  }

  // Without a form id (the landing page, older website versions) the lead is
  // kept once it is in the CRM, as before.
  if (!clientRef) return await intake(lead, null)

  // Claim the form id first: only one run can hold it, and it is kept before any CRM write.
  const { data: claimed, error: claimError } = await sb
    .from("website_inquiries")
    .insert({ ...inquiryFields(lead), status: "pending", client_ref: clientRef, claimed_at: new Date().toISOString(), ip_hash: ipHash })
    .select(CLAIM_COLUMNS)
    .single()
  if (claimError) {
    if (claimError.code !== "23505") throw new Error(`Could not save the enquiry: ${claimError.message}`)
    const row = await findClaim(clientRef)
    if (!row) return json({ error: "This enquiry is being saved. Try again in a few minutes." }, 409)
    return await settleExisting(row)
  }
  // A fresh claim: carry on with the lead exactly as it was posted.
  return await intake(lead, claimed as unknown as Record<string, unknown>)
}, { secrets: ["LEAD_INTAKE_SECRET"] }))
