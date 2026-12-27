// One-Link Client Portal (HighMast Phase 1B).
//
// Staff (signed in; admin, manager or Sales who may see the client):
//   POST { action: "create", client_id, project_id?, days, label?, show_*?, allow_approve? }
//        -> { link, url_token }   the token is shown once; only the row is stored
//   (revoke is the rr_client_link_revoke() database call from the app)
//
// Client (no sign in, token in the body):
//   POST { token }                                         the portal view
//   POST { token, action: "approve_quote", quote_id, signer_name, signer_title?,
//          signer_email?, typed_signature, agreed: true }  approve and e-sign
//
// Fail closed: a bad or altered token answers 403, an expired or revoked
// link 410. Every read is filtered by the link's tenant AND client AND (when
// set) project, and only records meant for clients are returned: quotes and
// invoices that are not drafts, milestones of the linked project, and project
// updates and files ticked "Share with client". Files are handed out as
// signed storage URLs that last 10 minutes.
//
// Secrets: CLIENT_LINK_SECRET (32+ characters, Supabase Edge Function secret).
// Deploy: Actions > Deploy Edge Functions (verify_jwt = false in supabase/config.toml).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply, serviceDb } from "../_shared/phase4Http.ts"
import { rateLimitAllow } from "../_shared/rateLimit.ts"
import {
  linkRowProblem,
  quoteDigest,
  signClientLink,
  statusFor,
  verifyClientLink,
  type ClientLinkClaims,
  type LinkRowState,
} from "../_shared/clientLinkToken.ts"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHARE_ROLES = new Set(["admin", "manager", "sales"])
const APPROVABLE = new Set(["Finalized", "Sent"])
const MESSAGES = {
  forbidden: "This link is not valid. Ask us for a new one.",
  expired: "This link has expired or was turned off. Ask us for a new one.",
}

type LinkRow = LinkRowState & {
  label: string
  show_quotes: boolean
  show_invoices: boolean
  show_milestones: boolean
  show_updates: boolean
  allow_approve: boolean
  open_count: number
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const clientIp = (req: Request) =>
  (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 64) || req.headers.get("cf-connecting-ip") || ""

Deno.serve(withErrorLog("client-link", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "POST only" }, 405)

  const secret = Deno.env.get("CLIENT_LINK_SECRET") || ""
  if (secret.length < 32) return json({ error: "Client links are not set up yet (CLIENT_LINK_SECRET)." }, 503)
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = str(body.action, 30) || "view"

  // ------------------------------------------------------------ staff: create
  if (action === "create") {
    const caller = await callerFrom(req)
    if (!caller || !SHARE_ROLES.has(caller.role)) return json({ error: "Sign in as an admin, manager or Sales to share" }, 403)
    const clientId = str(body.client_id, 40)
    const projectId = str(body.project_id, 40)
    if (!UUID.test(clientId) || (projectId && !UUID.test(projectId))) return json({ error: "Choose a client" }, 400)
    const days = Math.trunc(Number(body.days) || 30)
    const flag = (k: string) => body[k] === undefined ? true : body[k] === true
    // Through the caller's own session: the database checks they may share this client and project.
    const { data, error } = await caller.userDb.rpc("rr_client_link_create", {
      p_client: clientId,
      p_project: projectId || null,
      p_days: days,
      p_label: str(body.label, 120),
      p_show_quotes: flag("show_quotes"),
      p_show_invoices: flag("show_invoices"),
      p_show_milestones: flag("show_milestones"),
      p_show_updates: flag("show_updates"),
      p_allow_approve: flag("allow_approve"),
    })
    if (error || !data) return json({ error: error?.message || "Could not make the link" }, 400)
    const link = data as LinkRow
    const token = await signClientLink(secret, {
      l: link.id,
      t: link.tenant_id,
      c: link.client_id,
      p: link.project_id || "",
      e: Math.floor(Date.parse(link.expires_at) / 1000),
    })
    return json({ link, url_token: token })
  }

  // ------------------------------------------------------------ client: check the token
  const now = new Date()
  const check = await verifyClientLink(secret, body.token, Math.floor(now.getTime() / 1000))
  if (!check.ok) return json({ error: MESSAGES[check.reason] }, statusFor(check.reason))
  const claims: ClientLinkClaims = check.claims
  const sb = serviceDb()

  const limited = await rateLimitAllow(sb as unknown as Parameters<typeof rateLimitAllow>[0], `client-link:${claims.l}:${clientIp(req) || "noip"}`, 60, 60)
  if (!limited.allowed && !limited.error) return json({ error: "Too many requests. Wait a minute and try again." }, 429)

  const { data: rowData } = await sb
    .from("client_portal_links")
    .select("id, tenant_id, client_id, project_id, expires_at, revoked_at, label, show_quotes, show_invoices, show_milestones, show_updates, allow_approve, open_count")
    .eq("id", claims.l)
    .maybeSingle()
  const link = rowData as LinkRow | null
  const problem = linkRowProblem(link, claims, now)
  if (problem || !link) return json({ error: MESSAGES[problem || "forbidden"] }, statusFor(problem || "forbidden"))

  const tenant = link.tenant_id
  const projectId = link.project_id

  // Which quotes and invoices this link may show. With a project: only the
  // project's quote(s) and the invoices raised for its milestones.
  const { data: projectData } = projectId
    ? await sb.from("delivery_projects").select("id, code, name, status, starts_on, ends_on, site_location, quotation_id, client_id, tenant_id")
      .eq("id", projectId).eq("tenant_id", tenant).eq("client_id", link.client_id).is("deleted_at", null).maybeSingle()
    : { data: null }
  if (projectId && !projectData) return json({ error: MESSAGES.forbidden }, 403)
  const project = projectData as Record<string, unknown> | null

  const { data: milestoneData } = projectId && (link.show_milestones || link.show_quotes || link.show_invoices)
    ? await sb.from("project_billing_schedules").select("id, milestone_label, pct, amount_aed, due_on, status, quotation_id, invoice_id")
      .eq("project_id", projectId).eq("tenant_id", tenant).neq("status", "canceled").order("due_on", { ascending: true, nullsFirst: false })
    : { data: [] }
  const milestones = (milestoneData || []) as Record<string, unknown>[]
  const projectQuoteIds = [project?.quotation_id, ...milestones.map((m) => m.quotation_id)].filter((x): x is string => typeof x === "string")
  const projectInvoiceIds = milestones.map((m) => m.invoice_id).filter((x): x is string => typeof x === "string")

  const quoteCols = "id, reference_number, date, valid_until, description, amount, quotation_currency, currency, status, client_id, tenant_id, revision, payment_terms"
  async function scopedQuotes(onlyId?: string) {
    if (!link!.show_quotes) return []
    let q = sb.from("quotations").select(quoteCols).eq("tenant_id", tenant).eq("client_id", link!.client_id).neq("status", "Draft")
    if (projectId) {
      if (!projectQuoteIds.length) return []
      q = q.in("id", projectQuoteIds)
    }
    if (onlyId) q = q.eq("id", onlyId)
    const { data } = await q.order("date", { ascending: false }).limit(50)
    return (data || []) as Record<string, unknown>[]
  }

  // ------------------------------------------------------------ client: approve and e-sign a quote
  if (action === "approve_quote") {
    if (!link.allow_approve) return json({ error: "Approving quotes is not turned on for this link." }, 403)
    const quoteId = str(body.quote_id, 40)
    const name = str(body.signer_name, 200)
    const typed = str(body.typed_signature, 200)
    const email = str(body.signer_email, 254)
    if (!UUID.test(quoteId)) return json({ error: "Choose a quote" }, 400)
    if (name.length < 2 || typed.length < 2) return json({ error: "Type your full name and your signature" }, 400)
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "That email does not look right" }, 400)
    if (body.agreed !== true) return json({ error: "Tick the box to agree to the quote" }, 400)
    const [quote] = await scopedQuotes(quoteId)
    // A quote outside this link answers like an unknown one.
    if (!quote) return json({ error: "That quote is not available on this link." }, 403)
    if (!APPROVABLE.has(String(quote.status))) return json({ error: "This quote can no longer be approved here." }, 409)
    const validUntil = String(quote.valid_until || "")
    if (validUntil && validUntil < now.toISOString().slice(0, 10)) return json({ error: "This quote has expired. Ask us to extend it." }, 409)

    const currency = String(quote.quotation_currency || quote.currency || "AED")
    const digest = await quoteDigest({
      id: quote.id, reference: quote.reference_number, revision: quote.revision, date: quote.date, valid_until: quote.valid_until,
      description: quote.description, amount: quote.amount, currency, payment_terms: quote.payment_terms,
    })
    const ip = clientIp(req)
    const ua = (req.headers.get("user-agent") || "").slice(0, 400)
    const signedAt = now.toISOString()
    const { error: sigErr } = await sb.from("client_portal_signatures").insert({
      tenant_id: tenant,
      link_id: link.id,
      quotation_id: quote.id,
      quote_reference: String(quote.reference_number || ""),
      quote_amount: Number(quote.amount) || 0,
      quote_currency: currency,
      quote_sha256: digest,
      signer_name: name,
      signer_title: str(body.signer_title, 120),
      signer_email: email,
      typed_signature: typed,
      signed_ip: ip,
      user_agent: ua,
      signed_at: signedAt,
    })
    // unique (quotation_id): a second press or second tab signs nothing twice.
    if (sigErr) return json({ error: sigErr.code === "23505" ? "This quote is already approved." : "Could not save your approval. Try again." }, sigErr.code === "23505" ? 409 : 500)
    await sb.from("quotations").update({ status: "Accepted", updated_by: `client-link (${name})` })
      .eq("id", quote.id).eq("tenant_id", tenant).in("status", [...APPROVABLE])
    await sb.from("audit_log").insert({
      tenant_id: tenant,
      table_name: "quotations",
      operation: "ESIGN",
      row_id: String(quote.id),
      actor_email: email ? `client:${email}` : "client",
      changed_fields: ["status", "client_signature"],
      new_data: {
        event: "quote_signed_by_client",
        tenant_id: tenant,
        link_id: link.id,
        quote_reference: quote.reference_number,
        quote_sha256: digest,
        signer_name: name,
        signer_title: str(body.signer_title, 120),
        signer_email: email,
        typed_signature: typed,
        signed_ip: ip,
        user_agent: ua,
        signed_at: signedAt,
      },
    })
    return json({ ok: true, signed_at: signedAt, quote_sha256: digest })
  }

  if (action !== "view") return json({ error: "Unknown action" }, 400)

  // ------------------------------------------------------------ client: the view
  await sb.from("client_portal_links").update({ last_opened_at: now.toISOString(), open_count: (link.open_count || 0) + 1 }).eq("id", link.id)

  const [{ data: clientRow }, { data: tenantRow }] = await Promise.all([
    sb.from("clients").select("company_name").eq("id", link.client_id).eq("tenant_id", tenant).maybeSingle(),
    sb.from("tenants").select("name").eq("id", tenant).maybeSingle(),
  ])
  if (!clientRow) return json({ error: MESSAGES.forbidden }, 403)

  const quotes = await scopedQuotes()
  const { data: sigs } = quotes.length
    ? await sb.from("client_portal_signatures").select("quotation_id, signer_name, signed_at").eq("tenant_id", tenant).in("quotation_id", quotes.map((q) => q.id as string))
    : { data: [] }
  const sigByQuote = new Map(((sigs || []) as { quotation_id: string; signer_name: string; signed_at: string }[]).map((s) => [s.quotation_id, s]))

  let invoices: Record<string, unknown>[] = []
  if (link.show_invoices && (!projectId || projectInvoiceIds.length)) {
    let q = sb.from("invoices").select("id, reference_number, date, amount, currency, status, payment_status, payment_terms")
      .eq("tenant_id", tenant).eq("client_id", link.client_id).not("status", "in", "(Draft,draft,Cancelled,cancelled)")
    if (projectId) q = q.in("id", projectInvoiceIds)
    const { data } = await q.order("date", { ascending: false }).limit(50)
    invoices = (data || []) as Record<string, unknown>[]
  }
  const invoiceById = new Map(invoices.map((i) => [i.id as string, i]))

  let updates: Record<string, unknown>[] = []
  let files: Record<string, unknown>[] = []
  if (projectId && link.show_updates) {
    const [{ data: u }, { data: f }] = await Promise.all([
      sb.from("project_updates").select("id, update_date, title, body, progress_pct").eq("project_id", projectId).eq("tenant_id", tenant)
        .eq("shared_with_client", true).is("deleted_at", null).order("update_date", { ascending: false }).limit(50),
      sb.from("project_room_files").select("id, kind, title, caption, taken_on, storage_path, file_name, mime_type, revision")
        .eq("project_id", projectId).eq("tenant_id", tenant).eq("shared_with_client", true).is("deleted_at", null)
        .order("taken_on", { ascending: false, nullsFirst: false }).limit(60),
    ])
    updates = (u || []) as Record<string, unknown>[]
    const prefix = `${tenant}/${projectId}/`
    files = await Promise.all(((f || []) as Record<string, unknown>[])
      .filter((x) => String(x.storage_path || "").startsWith(prefix))
      .map(async (x) => {
        const { data: signed } = await sb.storage.from("project-room").createSignedUrl(String(x.storage_path), 600)
        return {
          id: x.id, kind: x.kind, title: x.title || x.file_name, caption: x.caption, taken_on: x.taken_on,
          revision: x.revision, mime_type: x.mime_type, url: signed?.signedUrl || null,
        }
      }))
  }

  const today = now.toISOString().slice(0, 10)
  return json({
    company: (tenantRow as { name?: string } | null)?.name || "",
    client: (clientRow as { company_name: string }).company_name,
    label: link.label,
    expires_at: link.expires_at,
    allow_approve: link.allow_approve,
    project: project
      ? { code: project.code, name: project.name, status: project.status, starts_on: project.starts_on, ends_on: project.ends_on, site: project.site_location }
      : null,
    quotes: quotes.map((q) => {
      const sig = sigByQuote.get(q.id as string)
      const status = String(q.status)
      const expired = !!q.valid_until && String(q.valid_until) < today
      return {
        id: q.id, reference: q.reference_number, date: q.date, valid_until: q.valid_until, description: q.description,
        amount: Number(q.amount) || 0, currency: q.quotation_currency || q.currency || "AED",
        state: status === "Accepted" || sig ? "approved" : APPROVABLE.has(status) && !expired ? "waiting" : "closed",
        signed_by: sig?.signer_name || "", signed_at: sig?.signed_at || null,
      }
    }),
    invoices: invoices.map((i) => ({
      id: i.id, reference: i.reference_number, date: i.date, amount: Number(i.amount) || 0, currency: i.currency || "AED",
      paid: String(i.payment_status || "").toLowerCase() === "paid", payment_terms: i.payment_terms,
    })),
    milestones: link.show_milestones
      ? milestones.map((m) => {
        const inv = typeof m.invoice_id === "string" ? invoiceById.get(m.invoice_id) : undefined
        return {
          id: m.id, label: m.milestone_label, pct: Number(m.pct) || 0, amount: Number(m.amount_aed) || 0, due_on: m.due_on,
          status: inv && String(inv.payment_status || "").toLowerCase() === "paid" ? "paid" : String(m.status),
          invoice_reference: inv?.reference_number || "",
        }
      })
      : [],
    updates,
    files,
  })
}, { secrets: ["CLIENT_LINK_SECRET"] }))
