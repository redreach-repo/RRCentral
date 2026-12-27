// Legal document e-sign (NDAs and agreements). The counterparty opens a
// private link on any phone or computer, no account needed, reads the PDF and
// signs by drawing or typing their signature. Deploy with Verify JWT OFF
// (supabase/config.toml): the link token is the key; countersign checks the
// signed in user itself, and remind checks the schedule secret.
//
//   POST { token }                                   headline (view)
//   POST { token, action: "pdf" }                    the PDF (signed copy once signed)
//   POST { token, action: "sign", name, email, date, agreed: true,
//          method: "drawn" | "typed", typed_font?, signature_png }
//   POST { token, action: "comment", name, email, body }   review or sign links
//   POST { action: "countersign", document_id, method: "drawn" | "typed" | "saved",
//          typed_font?, name, signature_png? }      signed in manager/admin (aal2)
//   POST { action: "remind" } + header x-cron-secret = LEGAL_SIGN_CRON_SECRET
//
// On sign: SHA-256 of the PDF as sent, a signature page and a Completion
// Certificate (signer, email, IP, browser, UTC and Dubai time, document hash,
// assent note) are added with pdf-lib, the hash of the result is stored, the
// vault row is marked signed, the PDF is filed to Google Drive + Customer files
// when Drive is connected, obligations are opened, and both sides get an email
// (Zoho Mail, when connected) with a link to the signed copy.
//
// The signing record is an electronic assent capture, not a UAE Qualified or
// Advanced Electronic Signature (Decree-Law 46/2021). Tokens are hashed at rest.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1"
import {
  LEGAL_SIGN_COMPLIANCE_NOTE,
  completionCertificateLines,
  defaultObligationsOnSign,
  dueReminders,
  hashLegalSignToken,
  isEmailLike,
  isLegalSignToken,
  isSignMethod,
  legalDocLabel,
  legalSignLink,
  legalSignLinkState,
  legalSignView,
  newLegalSignToken,
  pdfSafeText,
  reminderEmail,
  sha256Hex,
  signedCopyEmail,
  signerProblem,
  signProblem,
  utcStamp,
} from "./legalDocuments.bundle.js"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { driveUploader } from "../_shared/googleDrive.ts"
import { serviceRoleKey } from "../_shared/supabaseKeys.ts"
import { zohoMailer } from "../_shared/zohoMail.ts"
import { platformTenantId } from "../_shared/tenantScope.ts"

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
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  }
}

const NOT_VALID = "This link does not work any more. Ask Red Reach for a new one."
const APP_URL = (Deno.env.get("APP_URL") || "https://highmast.redreach.ae").replace(/\/$/, "")

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function pngDataUrlToBytes(dataUrl: string): Uint8Array | null {
  const m = /^data:image\/png;base64,(.+)$/i.exec(dataUrl.trim())
  if (!m) return null
  try {
    return b64ToBytes(m[1])
  } catch {
    return null
  }
}

function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || ""
}

/** Claims of a token already checked by auth.getUser (aal, sub). */
function tokenClaims(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split(".")[1] || ""
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")
    return JSON.parse(atob(b64)) as Record<string, unknown>
  } catch {
    return {}
  }
}

type Signer = {
  name: string
  email: string
  role: "counterparty" | "countersigner"
  method: string
  signedAt: string
  ip: string
  userAgent: string
  png: string
}

function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = pdfSafeText(text, 2000).split(/\s+/)
  const lines: string[] = []
  let cur = ""
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}

async function drawSignaturePage(pdf: PDFDocument, s: Signer, title: string) {
  const page = pdf.addPage([595.28, 841.89]) // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  let y = 780
  const heading = s.role === "countersigner" ? "Countersignature" : "Electronic signature"
  page.drawText(heading, { x: 50, y, size: 16, font: bold, color: rgb(0.1, 0.1, 0.1) })
  y -= 28
  for (const line of [
    `Document: ${pdfSafeText(title, 80)}`,
    `Signed by: ${pdfSafeText(s.name, 80)}${s.email ? ` <${pdfSafeText(s.email, 80)}>` : ""}`,
    `Time: ${utcStamp(s.signedAt)}`,
    `Method: ${s.method === "typed" ? "typed signature" : s.method === "saved" ? "saved signature (internal)" : "drawn signature"}`,
  ]) {
    page.drawText(line, { x: 50, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) })
    y -= 18
  }
  y -= 12
  const png = pngDataUrlToBytes(s.png)
  if (png) {
    try {
      const img = await pdf.embedPng(png)
      const w = Math.min(280, img.width)
      const h = (img.height / img.width) * w
      page.drawImage(img, { x: 50, y: y - h, width: w, height: h })
    } catch {
      page.drawText("(Signature image could not be embedded.)", { x: 50, y, size: 10, font })
    }
  }
}

async function drawCertificate(
  pdf: PDFDocument,
  input: { title: string; reference: string; company: string; documentSha256: string; signers: Signer[] },
) {
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const mono = await pdf.embedFont(StandardFonts.Courier)
  let page: PDFPage = pdf.addPage([595.28, 841.89])
  let y = 790
  const room = (h: number) => {
    if (y - h < 60) {
      page = pdf.addPage([595.28, 841.89])
      y = 790
    }
  }
  page.drawText("Completion certificate", { x: 50, y, size: 18, font: bold, color: rgb(0.1, 0.1, 0.1) })
  y -= 24
  page.drawText(`Issued ${utcStamp(new Date().toISOString())} by HighMast`, { x: 50, y, size: 9, font, color: rgb(0.4, 0.4, 0.4) })
  y -= 24
  for (const l of completionCertificateLines(input)) {
    const isHash = /SHA-256/.test(l.label)
    const valueFont = isHash ? mono : font
    const size = isHash ? 8.5 : 10
    const lines = wrapText(l.value, valueFont, size, 330)
    room(14 * lines.length + 4)
    page.drawText(pdfSafeText(l.label, 60), { x: 50, y, size: 10, font: /^\d/.test(l.label) ? bold : font, color: rgb(0.25, 0.25, 0.25) })
    for (const v of lines) {
      page.drawText(v, { x: 215, y, size, font: valueFont, color: rgb(0.1, 0.1, 0.1) })
      y -= 14
    }
    y -= 2
  }
  y -= 12
  const note = wrapText(LEGAL_SIGN_COMPLIANCE_NOTE, font, 9, 495)
  room(12 * note.length + 30)
  page.drawText("About this record", { x: 50, y, size: 10, font: bold })
  y -= 14
  for (const n of note) {
    page.drawText(n, { x: 50, y, size: 9, font, color: rgb(0.3, 0.3, 0.3) })
    y -= 12
  }
  y -= 6
  for (const n of wrapText(
    "Tamper check: the SHA-256 above is of the document exactly as sent. HighMast also keeps the SHA-256 of this signed file; any change to the file changes that value.",
    font,
    9,
    495,
  )) {
    room(12)
    page.drawText(n, { x: 50, y, size: 9, font, color: rgb(0.3, 0.3, 0.3) })
    y -= 12
  }
}

/** Unsigned PDF + every signature page + one completion certificate. */
async function buildSignedPdf(
  unsignedB64: string,
  input: { title: string; reference: string; company: string; documentSha256: string; signers: Signer[] },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(b64ToBytes(unsignedB64))
  for (const s of input.signers) await drawSignaturePage(pdf, s, input.title)
  await drawCertificate(pdf, input)
  return await pdf.save()
}

type LinkRow = {
  id: string
  legal_document_id: string
  created_at: string
  expires_at: string | null
  revoked_at: string | null
  last_opened_at: string | null
  signed_at: string | null
  signed_name: string
  purpose?: string
}

type DocRow = {
  id: string
  tenant_id?: string
  company_name: string
  crm_id: string
  doc_type: string
  title: string
  status: string
  party_name: string
  party_email: string
  party_company: string
  template_id: string | null
  created_by?: string
  sent_at?: string | null
  agreement_number?: string
  version_no?: number
}

type SigRow = {
  id: string
  link_id: string
  signed_name: string
  signed_at: string
  signature_png_base64: string
  signed_pdf_base64: string
  ip: string
  user_agent: string
  signer_email?: string
  method?: string
  signer_role?: string
  document_sha256?: string
}

function refOf(doc: DocRow): string {
  if (!doc.agreement_number) return ""
  return `${doc.agreement_number}${doc.version_no && doc.version_no > 1 ? ` v${doc.version_no}` : ""}`
}

/** The sending company: the document's own workspace (multi-tenant). */
async function senderCompany(sb: SupabaseClient, tenantId: string = platformTenantId()): Promise<string> {
  const { data } = await sb.from("app_settings").select("value").eq("key", "companyName").eq("tenant_id", tenantId).maybeSingle()
  return (typeof data?.value === "string" && data.value.trim()) || "HighMast"
}

async function insertSignature(sb: SupabaseClient, row: Record<string, unknown>) {
  const { error } = await sb.from("legal_signatures").insert(row)
  if (!error) return
  // Before 20261360090000 the audit columns do not exist: keep the basic record.
  const basic = { ...row }
  for (const k of ["signer_email", "method", "typed_font", "document_sha256", "signed_pdf_sha256", "signer_role", "signed_by_user"]) {
    delete basic[k]
  }
  const retry = await sb.from("legal_signatures").insert(basic)
  if (retry.error) throw new Error(retry.error.message)
}

async function fileToDrive(
  sb: SupabaseClient,
  doc: DocRow,
  input: { fileName: string; bytes: Uint8Array; signedAt: string; who: string; date: string },
): Promise<{ driveUrl: string; customerDocumentId: string | null }> {
  try {
    const uploader = await driveUploader(sb)
    if (!uploader || !doc.crm_id) return { driveUrl: "", customerDocumentId: null }
    const { data: crm } = await sb.from("crm").select("id, company_name, drive_folder_url").eq("id", doc.crm_id).maybeSingle()
    if (!crm) return { driveUrl: "", customerDocumentId: null }
    const folder = await uploader.ensureClientFolder(crm as { id: string; company_name: string; drive_folder_url?: string | null })
    const saved = await uploader.upload({
      folderId: folder.id,
      filename: input.fileName,
      contentType: "application/pdf",
      bytes: input.bytes,
    })
    const docId = crypto.randomUUID()
    await sb.from("customer_documents").insert({
      id: docId,
      company_name: doc.company_name,
      crm_id: doc.crm_id,
      category: doc.doc_type === "nda" ? "signed_nda" : "signed_contract",
      title: `Signed ${doc.title || legalDocLabel(doc.doc_type)} - ${input.who}`,
      file_name: input.fileName,
      drive_url: saved.url,
      related_ref: refOf(doc) || doc.id.slice(0, 8),
      notes: `Signed electronically on ${input.date} by ${input.who}`,
      storage_provider: "google_drive",
      uploaded_by: "legal-sign",
      uploaded_at: input.signedAt,
    })
    return { driveUrl: saved.url, customerDocumentId: docId }
  } catch (e) {
    console.error("legal-sign Drive archive failed", e instanceof Error ? e.message : e)
    return { driveUrl: "", customerDocumentId: null }
  }
}

async function sendMail(sb: SupabaseClient, messages: { to: string; subject: string; body: string }[], tenantId: string = platformTenantId()) {
  const list = messages.filter((m) => isEmailLike(m.to))
  if (!list.length) return { sent: 0, errors: [] as string[], configured: true }
  try {
    const mailer = await zohoMailer(sb, tenantId)
    if (!mailer) return { sent: 0, errors: [], configured: false }
    const r = await mailer(list)
    return { ...r, configured: true }
  } catch (e) {
    return { sent: 0, errors: [e instanceof Error ? e.message : String(e)], configured: true }
  }
}

async function logActivity(sb: SupabaseClient, action: string, doc: DocRow, details: string, by: string) {
  try {
    await sb.from("activity_log").insert({
      action,
      entity: "legal_document",
      reference: refOf(doc) || doc.id.slice(0, 8),
      details: `${doc.company_name} · ${details}`.slice(0, 500),
      user_email: by,
      crm_id: doc.crm_id || null,
    })
  } catch {
    // Activity is a convenience; never block signing on it.
  }
}

Deno.serve(withErrorLog("legal-sign", async (req) => {
  const cors = corsHeadersFor(req)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
    })
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || ""
  const serviceKey = serviceRoleKey() || ""
  if (!supabaseUrl || !serviceKey) return json({ error: "Server misconfigured" }, 500)
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const now = new Date()

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === "string" ? body.action : "view"

  // ------------------------------------------------------------------
  // Scheduled reminders (no token; schedule secret)
  // ------------------------------------------------------------------
  if (action === "remind") {
    const secret = Deno.env.get("LEGAL_SIGN_CRON_SECRET") || ""
    if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Unauthorized" }, 401)
    const { data: links, error } = await sb
      .from("legal_sign_links")
      .select("*")
      .is("signed_at", null)
      .is("revoked_at", null)
      .gt("expires_at", now.toISOString())
      .limit(500)
    if (error) return json({ error: error.message }, 500)
    const senders = new Map<string, string>()
    const settingsByTenant = new Map<string, { days: number[]; before: number }>()
    let sent = 0
    let skipped = 0
    const failures: string[] = []
    for (const link of (links || []) as LinkRow[]) {
      if ((link.purpose || "sign") !== "sign") continue
      const { data: d } = await sb.from("legal_documents").select("*").eq("id", link.legal_document_id).maybeSingle()
      const doc = d as DocRow | null
      if (!doc || doc.status !== "sent") continue
      const tenant = doc.tenant_id || ""
      if (!settingsByTenant.has(tenant)) {
        const { data: st } = await sb.from("agreement_settings").select("reminder_days, reminder_days_before_expiry").eq("tenant_id", tenant).maybeSingle()
        settingsByTenant.set(tenant, {
          days: Array.isArray(st?.reminder_days) ? (st!.reminder_days as number[]) : [3, 7],
          before: typeof st?.reminder_days_before_expiry === "number" ? st.reminder_days_before_expiry : 2,
        })
      }
      const cfg = settingsByTenant.get(tenant)!
      const docTenant = tenant || platformTenantId()
      if (!senders.has(docTenant)) senders.set(docTenant, await senderCompany(sb, docTenant))
      const sender = senders.get(docTenant)!
      const { data: done } = await sb.from("legal_sign_reminders").select("kind, day_mark").eq("link_id", link.id)
      for (const due of dueReminders(link, now, (done || []) as { kind: string; day_mark: number }[], cfg.days, cfg.before)) {
        // Claim first: the unique key stops a second send of the same reminder.
        const claimId = crypto.randomUUID()
        const { error: claimError } = await sb.from("legal_sign_reminders").insert({
          id: claimId,
          tenant_id: doc.tenant_id,
          link_id: link.id,
          legal_document_id: doc.id,
          kind: due.kind,
          day_mark: due.day_mark,
          sent_to: doc.party_email || "",
          outcome: isEmailLike(doc.party_email || "") ? "sent" : "skipped",
          error: isEmailLike(doc.party_email || "") ? "" : "No signatory email",
        })
        if (claimError) continue
        if (!isEmailLike(doc.party_email || "")) {
          skipped++
          continue
        }
        const mail = reminderEmail({
          partyName: doc.party_name,
          title: doc.title || legalDocLabel(doc.doc_type),
          company: doc.company_name,
          sentAt: doc.sent_at || link.created_at,
          expiresAt: link.expires_at,
          kind: due.kind,
          senderCompany: sender,
        })
        const r = await sendMail(sb, [{ to: doc.party_email, ...mail }], docTenant)
        if (r.sent === 1) {
          sent++
          await logActivity(sb, "sign_reminder", doc, `reminder (${due.kind} ${due.day_mark}) to ${doc.party_email}`, "legal-sign")
        } else {
          const why = !r.configured ? "Zoho Mail is not connected" : r.errors[0] || "not sent"
          failures.push(why)
          await sb.from("legal_sign_reminders").update({ outcome: "failed", error: why.slice(0, 300) }).eq("id", claimId)
        }
      }
    }
    return json({ ok: true, sent, skipped, failed: failures.length, first_error: failures[0] || null })
  }

  // ------------------------------------------------------------------
  // Internal countersign (signed in manager or admin, two step finished)
  // ------------------------------------------------------------------
  if (action === "countersign") {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim()
    if (!jwt) return json({ error: "Sign in first" }, 401)
    const { data: who, error: whoError } = await sb.auth.getUser(jwt)
    const email = who?.user?.email?.toLowerCase() || ""
    if (whoError || !email) return json({ error: "Sign in first" }, 401)
    const { data: member } = await sb
      .from("app_users")
      .select("active, role, name, tenant_id")
      .ilike("email", email.replace(/[\\%_]/g, "\\$&"))
      .maybeSingle()
    if (!member?.active || (member.role !== "admin" && member.role !== "manager")) {
      return json({ error: "Only managers and admins can countersign." }, 403)
    }
    if (tokenClaims(jwt).aal !== "aal2") return json({ error: "Finish two step sign in first." }, 403)

    const documentId = typeof body.document_id === "string" ? body.document_id : ""
    const { data: d } = await sb.from("legal_documents").select("*").eq("id", documentId).maybeSingle()
    const doc = d as DocRow | null
    if (!doc || (doc.tenant_id && member.tenant_id && doc.tenant_id !== member.tenant_id)) {
      return json({ error: "That agreement was not found." }, 404)
    }
    if (doc.status !== "signed") return json({ error: "Countersign after the counterparty has signed." }, 409)

    const method = typeof body.method === "string" ? body.method : ""
    if (!isSignMethod(method)) return json({ error: "Draw, type or use your saved signature." }, 400)
    const name = (typeof body.name === "string" ? body.name.trim() : "") || String(member.name || email)
    let png = typeof body.signature_png === "string" ? body.signature_png.trim() : ""
    if (method === "saved") {
      const { data: saved, error: savedError } = await sb.rpc("rr_saved_signature_read", {
        p_tenant: member.tenant_id,
        p_email: email,
      })
      if (savedError || typeof saved !== "string") return json({ error: "You have no saved signature yet." }, 400)
      png = saved
    }
    if (!png.startsWith("data:image/png;base64,") || png.length < 80 || png.length > 600_000) {
      return json({ error: "Please draw or type your signature." }, 400)
    }

    const { data: sigRows } = await sb
      .from("legal_signatures")
      .select("*")
      .eq("legal_document_id", doc.id)
      .order("signed_at", { ascending: true })
    const sigs = (sigRows || []) as SigRow[]
    const first = sigs.find((s) => (s.signer_role || "counterparty") === "counterparty")
    if (!first) return json({ error: "No counterparty signature found." }, 409)
    if (sigs.some((s) => s.signer_role === "countersigner")) return json({ error: "This agreement is already countersigned." }, 409)
    const { data: pdfRow } = await sb.from("legal_sign_pdfs").select("pdf_base64").eq("link_id", first.link_id).maybeSingle()
    if (!pdfRow) return json({ error: "The original PDF was not found." }, 404)

    const signedAt = now.toISOString()
    const signers: Signer[] = [
      {
        name: first.signed_name,
        email: first.signer_email || doc.party_email || "",
        role: "counterparty",
        method: first.method || "drawn",
        signedAt: first.signed_at,
        ip: first.ip,
        userAgent: first.user_agent,
        png: first.signature_png_base64,
      },
      { name, email, role: "countersigner", method, signedAt, ip: clientIp(req), userAgent: req.headers.get("user-agent") || "", png },
    ]
    const unsigned = (pdfRow as { pdf_base64: string }).pdf_base64
    const docHash = first.document_sha256 || (await sha256Hex(b64ToBytes(unsigned)))
    const bytes = await buildSignedPdf(unsigned, {
      title: doc.title || legalDocLabel(doc.doc_type),
      reference: refOf(doc),
      company: doc.party_company || doc.company_name,
      documentSha256: docHash,
      signers,
    })
    const finalHash = await sha256Hex(bytes)

    // A link row of its own (never usable: random token, already signed).
    const linkId = crypto.randomUUID()
    const { error: linkError } = await sb.from("legal_sign_links").insert({
      id: linkId,
      legal_document_id: doc.id,
      label: `Countersign ${email}`,
      token_hash: await hashLegalSignToken(newLegalSignToken()),
      created_by: email,
      created_at: signedAt,
      expires_at: signedAt,
      signed_at: signedAt,
      signed_name: name,
      purpose: "countersign",
    })
    if (linkError) return json({ error: "Run the signing SQL (20261360090000) before countersigning." }, 503)
    await insertSignature(sb, {
      id: crypto.randomUUID(),
      link_id: linkId,
      legal_document_id: doc.id,
      signed_name: name,
      signed_date: signedAt.slice(0, 10),
      signed_at: signedAt,
      signature_png_base64: method === "saved" ? "" : png,
      signed_pdf_base64: bytesToB64(bytes),
      ip: clientIp(req),
      user_agent: req.headers.get("user-agent") || "",
      signer_email: email,
      method,
      typed_font: method === "typed" && typeof body.typed_font === "string" ? body.typed_font.slice(0, 40) : "",
      document_sha256: docHash,
      signed_pdf_sha256: finalHash,
      signer_role: "countersigner",
      signed_by_user: email,
    })
    const fileName = `Countersigned-${(refOf(doc) || doc.company_name || "agreement").replace(/[^\w.-]+/g, "_").slice(0, 50)}-${signedAt.slice(0, 10)}.pdf`
    const filed = await fileToDrive(sb, doc, { fileName, bytes, signedAt, who: name, date: signedAt.slice(0, 10) })
    if (filed.driveUrl) {
      await sb.from("legal_documents").update({ drive_url: filed.driveUrl, signed_file_name: fileName }).eq("id", doc.id)
    }
    await logActivity(sb, "countersign_agreement", doc, `countersigned by ${name} (${method})`, email)
    return json({ ok: true, signed_pdf_sha256: finalHash, drive_url: filed.driveUrl })
  }

  // ------------------------------------------------------------------
  // Token actions (counterparty, no account)
  // ------------------------------------------------------------------
  const token = typeof body.token === "string" ? body.token : ""
  if (!isLegalSignToken(token)) return json({ error: NOT_VALID }, 404)

  const { data: found } = await sb
    .from("legal_sign_links")
    .select("*")
    .eq("token_hash", await hashLegalSignToken(token))
    .maybeSingle()
  const link = found as LinkRow | null
  const purpose = link?.purpose || "sign"
  const state = link ? legalSignLinkState(link, now) : "revoked"
  if (!link || purpose === "countersign" || (state !== "active" && state !== "signed")) return json({ error: NOT_VALID }, 404)

  const { data: docRow } = await sb.from("legal_documents").select("*").eq("id", link.legal_document_id).maybeSingle()
  if (!docRow) return json({ error: NOT_VALID }, 404)
  const doc = docRow as DocRow

  if (action === "pdf") {
    // Once signed, the counterparty gets the signed copy with its certificate.
    if (state === "signed") {
      const { data: sig } = await sb
        .from("legal_signatures")
        .select("signed_pdf_base64")
        .eq("legal_document_id", doc.id)
        .order("signed_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      const signedB64 = (sig as { signed_pdf_base64?: string } | null)?.signed_pdf_base64 || ""
      if (signedB64) {
        return json({
          pdf_base64: signedB64,
          filename: `Signed-${(refOf(doc) || legalDocLabel(doc.doc_type)).replace(/[^\w.-]+/g, "_")}-${(doc.company_name || "document").slice(0, 40)}.pdf`,
        })
      }
    }
    const { data: pdf } = await sb.from("legal_sign_pdfs").select("pdf_base64").eq("link_id", link.id).maybeSingle()
    if (!pdf) return json({ error: "There is no PDF on this link." }, 404)
    const label = legalDocLabel(doc.doc_type)
    return json({
      pdf_base64: (pdf as { pdf_base64: string }).pdf_base64,
      filename: `${label.replace(/\s+/g, "-")}-${(doc.company_name || "document").slice(0, 40)}.pdf`,
    })
  }

  if (action === "comment") {
    if (state !== "active") return json({ error: "Comments are closed on this link." }, 409)
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 200) : ""
    const email = typeof body.email === "string" ? body.email.trim().slice(0, 254) : ""
    const text = typeof body.body === "string" ? body.body.trim() : ""
    if (name.length < 2) return json({ error: "Type your name." }, 400)
    if (!isEmailLike(email)) return json({ error: "Type your email address." }, 400)
    if (!text || text.length > 4000) return json({ error: "Write your comment (up to 4,000 characters)." }, 400)
    const since = new Date(now.getTime() - 86_400_000).toISOString()
    const { count: recent, error: countError } = await sb
      .from("legal_document_comments")
      .select("id", { count: "exact", head: true })
      .eq("legal_document_id", doc.id)
      .eq("author_kind", "counterparty")
      .gte("created_at", since)
    if (countError) return json({ error: "Comments are not switched on yet." }, 503)
    if ((recent ?? 0) >= 30) return json({ error: "Too many comments today. Please email Red Reach instead." }, 429)
    const { error: insertError } = await sb.from("legal_document_comments").insert({
      legal_document_id: doc.id,
      author_kind: "counterparty",
      author_name: name,
      author_email: email,
      body: text,
    })
    if (insertError) return json({ error: "Your comment could not be saved. Please try again." }, 500)
    await logActivity(sb, "agreement_comment", doc, `comment from ${name}`, email)
    return json({ ok: true })
  }

  if (action === "sign") {
    if (purpose !== "sign") return json({ error: "This link is for reading and comments only." }, 403)
    if (state === "signed") return json({ error: "This document was already signed." }, 409)
    if (doc.status === "void" || doc.status === "signed") {
      return json({ error: "This document can no longer be signed. Ask Red Reach for a new one." }, 409)
    }
    const name = typeof body.name === "string" ? body.name.trim() : ""
    const date = typeof body.date === "string" ? body.date : ""
    const signaturePng = typeof body.signature_png === "string" ? body.signature_png : ""
    const problem = signProblem({ name, date, agreed: body.agreed === true, signaturePng }, now)
    if (problem) return json({ error: problem }, 400)
    // Older pages send no email or method: treat as drawn, email optional.
    const email = typeof body.email === "string" ? body.email.trim() : ""
    const method = typeof body.method === "string" ? body.method : "drawn"
    const typedFont = typeof body.typed_font === "string" ? body.typed_font : ""
    if (email || method !== "drawn") {
      const p2 = signerProblem({ email, method, typedFont })
      if (p2) return json({ error: p2 }, 400)
    }

    const { data: pdfRow } = await sb.from("legal_sign_pdfs").select("pdf_base64").eq("link_id", link.id).maybeSingle()
    if (!pdfRow) return json({ error: "There is no PDF on this link." }, 404)
    const unsigned = (pdfRow as { pdf_base64: string }).pdf_base64

    const signedAt = now.toISOString()
    const { data: claimed } = await sb
      .from("legal_sign_links")
      .update({ signed_at: signedAt, signed_name: name })
      .eq("id", link.id)
      .is("signed_at", null)
      .select("id")
      .maybeSingle()
    if (!claimed) return json({ error: "This document was already signed." }, 409)

    const signer: Signer = {
      name,
      email,
      role: "counterparty",
      method,
      signedAt,
      ip: clientIp(req),
      userAgent: req.headers.get("user-agent") || "",
      png: signaturePng,
    }
    const docHash = await sha256Hex(b64ToBytes(unsigned))
    let signedBytes = b64ToBytes(unsigned)
    try {
      signedBytes = await buildSignedPdf(unsigned, {
        title: doc.title || legalDocLabel(doc.doc_type),
        reference: refOf(doc),
        company: doc.party_company || doc.company_name,
        documentSha256: docHash,
        signers: [signer],
      })
    } catch (e) {
      console.error("legal-sign stamp failed", e instanceof Error ? e.message : e)
    }
    const finalHash = await sha256Hex(signedBytes)
    const signedPdf = bytesToB64(signedBytes)

    await insertSignature(sb, {
      id: crypto.randomUUID(),
      link_id: link.id,
      legal_document_id: doc.id,
      signed_name: name,
      signed_date: date,
      signed_at: signedAt,
      signature_png_base64: signaturePng,
      signed_pdf_base64: signedPdf,
      ip: signer.ip,
      user_agent: signer.userAgent,
      signer_email: email,
      method,
      typed_font: method === "typed" ? typedFont : "",
      document_sha256: docHash,
      signed_pdf_sha256: finalHash,
      signer_role: "counterparty",
    })

    const fileName = `Signed-${(refOf(doc) || legalDocLabel(doc.doc_type)).replace(/[^\w.-]+/g, "_")}-${(doc.company_name || "client").replace(/[^\w.-]+/g, "_").slice(0, 40)}-${date}.pdf`
    const filed = await fileToDrive(sb, doc, { fileName, bytes: signedBytes, signedAt, who: name, date })

    await sb
      .from("legal_documents")
      .update({
        status: "signed",
        signed_at: signedAt,
        updated_at: signedAt,
        signed_file_name: fileName,
        drive_url: filed.driveUrl,
        customer_document_id: filed.customerDocumentId,
      })
      .eq("id", doc.id)

    try {
      let templateBody = ""
      if (doc.template_id) {
        const table = doc.doc_type === "service_agreement" ? "agreement_templates" : "nda_templates"
        const { data: tpl } = await sb.from(table).select("body").eq("id", doc.template_id).maybeSingle()
        templateBody = typeof tpl?.body === "string" ? tpl.body : ""
        if (!templateBody && table === "agreement_templates") {
          const { data: ndaTpl } = await sb.from("nda_templates").select("body").eq("id", doc.template_id).maybeSingle()
          templateBody = typeof ndaTpl?.body === "string" ? ndaTpl.body : ""
        }
      }
      // Agreements built from the clause library carry their clause markers in body_md.
      const bodyMd = typeof (docRow as Record<string, unknown>).body_md === "string" ? String((docRow as Record<string, unknown>).body_md) : ""
      const seeds = defaultObligationsOnSign({
        company_name: doc.company_name || "",
        crm_id: doc.crm_id || "",
        legal_document_id: doc.id,
        doc_type: doc.doc_type || "nda",
        signed_at: signedAt,
        created_by: "legal-sign",
        template_body: `${templateBody}\n${bodyMd}`,
      })
      if (seeds.length) {
        const { count } = await sb
          .from("contract_obligations")
          .select("id", { count: "exact", head: true })
          .eq("legal_document_id", doc.id)
        if (!count) {
          await sb.from("contract_obligations").insert(
            seeds.map((row: Record<string, unknown>) => ({ id: crypto.randomUUID(), ...row, created_at: signedAt, updated_at: signedAt })),
          )
        }
      }
    } catch (e) {
      // Board migration may not be applied yet; signing must still succeed.
      console.error("legal-sign obligation spawn failed", e instanceof Error ? e.message : e)
    }

    // Signed copy to both sides (links, not attachments: the mailer sends plain text).
    const sender = await senderCompany(sb, doc.tenant_id || platformTenantId())
    const title = doc.title || legalDocLabel(doc.doc_type)
    const internalTo = (doc.created_by || "").toLowerCase()
    const messages = [
      {
        to: email || doc.party_email,
        ...signedCopyEmail({
          to: "counterparty",
          partyName: name,
          title,
          reference: refOf(doc),
          company: doc.company_name,
          signedAt,
          downloadUrl: legalSignLink(APP_URL, token),
          senderCompany: sender,
        }),
      },
      {
        to: internalTo,
        ...signedCopyEmail({
          to: "internal",
          partyName: name,
          title,
          reference: refOf(doc),
          company: doc.company_name,
          signedAt,
          downloadUrl: filed.driveUrl,
          senderCompany: sender,
        }),
      },
    ]
    const mail = await sendMail(sb, messages, doc.tenant_id || platformTenantId())
    await logActivity(
      sb,
      "sign_agreement",
      doc,
      `signed by ${name} (${method}); copies emailed ${mail.sent}${mail.configured ? "" : " (Zoho Mail not connected)"}`,
      email || "legal-sign",
    )

    return json(legalSignView(doc, { ...link, signed_at: signedAt, signed_name: name, has_pdf: true }, now))
  }

  if (!link.last_opened_at || now.getTime() - Date.parse(link.last_opened_at) > 3_600_000) {
    await sb.from("legal_sign_links").update({ last_opened_at: now.toISOString() }).eq("id", link.id)
  }
  const { count } = await sb.from("legal_sign_pdfs").select("link_id", { count: "exact", head: true }).eq("link_id", link.id)
  return json(legalSignView(doc, { ...link, has_pdf: (count ?? 0) > 0 }, now))
}))
