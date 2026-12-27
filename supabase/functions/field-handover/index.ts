// HighMast Field Handover (samples, delivery notes, drop-off links, receipts).
//
// Driver / courier (no sign in, single-use drop-off token in the body):
//   POST { action: "view", token }                       what to hand over (no prices)
//   POST { action: "upload_urls", token, photos: 0..3, photo_ext? }  signed upload URLs under the record folder
//   POST { action: "submit", token, recipient_name, photo_paths, signature_path, gps? }
//        -> the token is used once (rr_handover_dropoff_complete), the team is alerted,
//           and the client gets the receipt email when an email is on file.
//
// Client (no sign in, 90 day receipt token):
//   POST { action: "receipt", token }                    the Magic Receipt (fresh 10 minute image URLs)
//   POST { action: "client_action", token, choice: "approved_for_quote" | "ready_for_pickup" }
//
// Team (signed in admin, manager or Sales; reads go through their own session):
//   POST { action: "send_receipt", target_type, target_id, to, cc? }  branded HTML email (Zoho Mail)
//   POST { action: "receipt_link", target_type, target_id }           a receipt link for WhatsApp
//   POST { action: "ai_status" }                                      is an AI provider connected
//   POST { action: "ai_items", text }                                 spoken words -> item rows
//   POST { action: "ai_photo", image_base64, image_type }             photo -> item description
//
// Media never passes through this function or Vercel: the browser uploads
// straight to the private handover-media bucket. Receipts are HTML email plus
// a web page the client can print or save as PDF; no PDF service is used.
//
// Fail closed: a bad token answers 404, a used or expired drop-off link 410.
// Deploy: Actions > Deploy Edge Functions (verify_jwt = false in supabase/config.toml).
// Optional secret: HIGHMAST_APP_URL (default https://highmast.redreach.ae).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { AiCapReached, AiNotConfigured, callTenantAi, callerFrom, corsFor, jsonReply, serviceDb, tenantProvider } from "../_shared/phase4Http.ts"
import { rateLimitAllow } from "../_shared/rateLimit.ts"
import { readAppSettings } from "../_shared/appSecrets.ts"
import { zohoMailer } from "../_shared/zohoMail.ts"
import {
  buildReceiptEmail,
  cleanAiItems,
  gpsAreaLabel,
  handoverTokenState,
  HANDOVER_BUCKET,
  isHandoverToken,
  isUnderPrefix,
  makeHandoverToken,
  parseSpokenItems,
  sha256Hex,
  tokenExpiry,
} from "./fieldHandover.bundle.js"

type ReceiptKind = "sample" | "return" | "delivery"

type SB = ReturnType<typeof serviceDb>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
const TEAM_ROLES = new Set(["admin", "manager", "sales"])
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const appUrl = () => (Deno.env.get("HIGHMAST_APP_URL") || "https://highmast.redreach.ae").replace(/\/$/, "")
const clientIp = (req: Request) =>
  (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 64) || req.headers.get("cf-connecting-ip") || "anon"

type TokenRow = {
  id: string
  tenant_id: string
  purpose: string
  target_type: "sample_loan" | "delivery_note"
  target_id: string
  stage: "handover" | "return"
  expires_at: string
  used_at: string | null
}

type Handover = {
  kind: ReceiptKind
  reference: string
  clientName: string
  contactName: string
  contactEmail: string
  contactPhone: string
  recipientName: string
  handedOverBy: string
  site: string
  givenAt: string
  returnDueDate: string | null
  signedAt: string | null
  gps: unknown
  signaturePath: string | null
  photoPaths: string[]
  items: Array<{ name: string; qty: number }>
  status: string
  clientAction: string | null
}

async function company(sb: SB, tenantId: string) {
  // The handover's own workspace letterhead, never another company's.
  const s = await readAppSettings(sb, ["companyName", "trn", "address", "logoUrl", "brandPrimary"], tenantId)
  return {
    name: s.companyName || "HighMast",
    trn: s.trn || "",
    address: s.address || "",
    logoUrl: /^https:\/\//.test(s.logoUrl) ? s.logoUrl : "",
    brandColor: /^#[0-9a-f]{6}$/i.test(s.brandPrimary) ? s.brandPrimary : "#CB292C",
  }
}

/** One record, read with the given client (service for links, the caller's own session for the team). */
async function loadHandover(sb: SB, type: string, id: string, tenantId: string | null, stage: "handover" | "return" = "handover"): Promise<Handover | null> {
  if (type === "sample_loan") {
    let q = sb.from("sample_loans").select("*, clients(company_name, email, mobile)").eq("id", id)
    if (tenantId) q = q.eq("tenant_id", tenantId)
    const { data: s } = await q.maybeSingle()
    if (!s) return null
    const { data: items } = await sb.from("sample_loan_items").select("item_name, qty_given, qty_returned, sort_order")
      .eq("sample_loan_id", id).order("sort_order")
    const ret = stage === "return"
    // deno-lint-ignore no-explicit-any
    const c = (s as any).clients || {}
    return {
      kind: ret ? "return" : "sample",
      reference: s.sample_code,
      clientName: c.company_name || s.contact_name || "",
      contactName: s.contact_name || "",
      contactEmail: s.contact_email || c.email || "",
      contactPhone: s.contact_phone || c.mobile || "",
      recipientName: s.recipient_name || "",
      handedOverBy: s.handed_over_by || "",
      site: s.site_location || "",
      givenAt: ret ? (s.returned_at || s.return_signed_at || s.updated_at) : s.given_at,
      returnDueDate: ret ? null : s.return_due_date,
      signedAt: ret ? s.return_signed_at : s.handover_signed_at,
      gps: ret ? null : s.handover_gps,
      signaturePath: ret ? s.return_signature_path : s.handover_signature_path,
      photoPaths: (ret ? s.return_photo_paths : s.handover_photo_paths) || [],
      items: ((items || []) as Array<{ item_name: string; qty_given: number; qty_returned: number }>).map((i) => ({
        name: i.item_name,
        qty: ret ? i.qty_returned : i.qty_given,
      })).filter((i) => i.qty > 0),
      status: s.status,
      clientAction: s.client_action_status,
    }
  }
  if (type === "delivery_note") {
    let q = sb.from("delivery_notes").select("*").eq("id", id)
    if (tenantId) q = q.eq("tenant_id", tenantId)
    const { data: d } = await q.maybeSingle()
    if (!d) return null
    let li = sb.from("line_items").select("description, qty, line_no").eq("doc_type", "DeliveryNote").eq("reference", d.reference_number)
    if (tenantId) li = li.eq("tenant_id", tenantId)
    const { data: lines } = await li.order("line_no")
    return {
      kind: "delivery",
      reference: d.reference_number || "Delivery note",
      clientName: d.client || "",
      contactName: d.recipient_name || d.received_by || "",
      contactEmail: d.recipient_email || "",
      contactPhone: d.recipient_phone || "",
      recipientName: d.recipient_name || d.received_by || "",
      handedOverBy: d.handed_over_by || "",
      site: d.site_location || d.ship_to || "",
      givenAt: d.delivered_signed_at || d.delivery_date || d.date || d.created_at,
      returnDueDate: null,
      signedAt: d.delivered_signed_at,
      gps: d.delivered_gps,
      signaturePath: d.delivered_signature_path,
      photoPaths: d.delivery_photo_paths || [],
      items: ((lines || []) as Array<{ description: string; qty: number }>).map((l) => ({ name: l.description, qty: Number(l.qty) || 0 }))
        .filter((l) => l.name && l.qty > 0),
      status: d.status,
      clientAction: null,
    }
  }
  return null
}

async function signedUrls(sb: SB, paths: string[], seconds: number): Promise<string[]> {
  if (!paths.length) return []
  const { data } = await sb.storage.from(HANDOVER_BUCKET).createSignedUrls(paths, seconds)
  return (data || []).map((r: { signedUrl?: string | null }) => r.signedUrl || "").filter(Boolean)
}

async function tokenRow(sb: SB, token: string): Promise<TokenRow | null> {
  const { data } = await sb.from("handover_tokens").select("id, tenant_id, purpose, target_type, target_id, stage, expires_at, used_at")
    .eq("token_hash", await sha256Hex(token)).maybeSingle()
  return (data as TokenRow) || null
}

/** A new 90 day receipt link (only the hash is stored). */
async function newReceiptLink(sb: SB, tenantId: string, type: string, id: string, stage: string, by: string | null): Promise<string> {
  const token = makeHandoverToken()
  const { error } = await sb.from("handover_tokens").insert({
    tenant_id: tenantId,
    token_hash: await sha256Hex(token),
    purpose: "client_receipt",
    target_type: type,
    target_id: id,
    stage,
    expires_at: tokenExpiry("client_receipt"),
    created_by: by,
  })
  if (error) throw new Error("Could not make the receipt link")
  return `${appUrl()}/receipt#t=${token}`
}

async function sendReceiptEmail(sb: SB, h: Handover, to: string, cc: string, receiptUrl: string, tenantId: string) {
  const mailer = await zohoMailer(sb, tenantId).catch(() => null)
  if (!mailer) return { sent: false, error: "Email is not connected yet (Settings, Zoho Mail)." }
  const [sig] = h.signaturePath ? await signedUrls(sb, [h.signaturePath], 7 * 86400) : []
  const photos = await signedUrls(sb, h.photoPaths.slice(0, 3), 7 * 86400)
  const mail = buildReceiptEmail({
    kind: h.kind,
    company: await company(sb, tenantId),
    reference: h.reference,
    clientName: h.clientName,
    recipientName: h.recipientName,
    handedOverBy: h.handedOverBy,
    site: h.site,
    items: h.items,
    givenAt: h.givenAt,
    returnDueDate: h.returnDueDate,
    signedAt: h.signedAt,
    gpsArea: gpsAreaLabel(h.gps),
    signatureUrl: sig || null,
    photoUrls: photos,
    receiptUrl,
  })
  const r = await mailer([{ to, cc: cc || undefined, subject: mail.subject, body: mail.text, html: mail.html }])
  return r.sent === 1 ? { sent: true } : { sent: false, error: r.errors[0] || "Email failed" }
}

const STATE_REPLY: Record<string, [string, number]> = {
  invalid: ["This link is not valid. Ask the sender for a new one.", 404],
  used: ["This drop-off link was already used. The handover is signed.", 410],
  expired: ["This link has expired. Ask the sender for a new one.", 410],
}

Deno.serve(withErrorLog("field-handover", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "POST only" }, 405)

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = str(body.action, 30)

  // ------------------------------------------------------------ team actions
  if (["send_receipt", "receipt_link", "ai_status", "ai_items", "ai_photo"].includes(action)) {
    const caller = await callerFrom(req)
    if (!caller || !TEAM_ROLES.has(caller.role)) return json({ error: "Sign in as an admin, manager or Sales" }, 403)
    const sb = serviceDb()

    if (action === "ai_status") {
      const p = await tenantProvider(caller.tenantId).catch(() => null)
      return json({ enabled: Boolean(p) })
    }
    if (action === "ai_items") {
      const text = str(body.text, 1000)
      if (!text) return json({ items: [] })
      try {
        const r = await callTenantAi({
          tenantId: caller.tenantId,
          appUserId: caller.appUserId,
          feature: "handover_voice_items",
          system:
            "You turn a spoken list of sample or delivery items into JSON. Reply only with {\"items\":[{\"item_name\":string,\"qty\":integer}]}. Keep sizes and colours in item_name. Never invent items.",
          messages: [{ role: "user", content: [{ type: "text", text }] }],
          json: true,
          maxTokens: 400,
        })
        let parsed: unknown = null
        try { parsed = JSON.parse(r.text.replace(/^```(?:json)?|```$/g, "").trim()) } catch { parsed = null }
        const items = cleanAiItems(parsed)
        return json({ items: items.length ? items : parseSpokenItems(text), ai: items.length > 0 })
      } catch (e) {
        // No provider or a failed call: the simple parser still helps.
        const fallback = e instanceof AiNotConfigured || e instanceof AiCapReached
        return json({ items: parseSpokenItems(text), ai: false, note: fallback ? e.message : "AI did not answer, used the simple reader" })
      }
    }
    if (action === "ai_photo") {
      const b64 = typeof body.image_base64 === "string" ? body.image_base64 : ""
      const type = /^image\/(jpeg|png|webp)$/.test(str(body.image_type, 20)) ? str(body.image_type, 20) : "image/jpeg"
      if (!b64 || b64.length > 1_400_000) return json({ error: "Photo missing or too large" }, 400)
      try {
        const r = await callTenantAi({
          tenantId: caller.tenantId,
          appUserId: caller.appUserId,
          feature: "handover_snap_to_fill",
          system:
            "You look at a photo of garments, uniforms or goods being handed over. Reply only with JSON {\"items\":[{\"item_name\":string,\"qty\":integer}]} naming what you can clearly see (type, colour, visible size). Use qty 1 when unsure. Never guess brands.",
          messages: [{ role: "user", content: [{ type: "text", text: "What items are in this handover photo?" }, { type: "image", mediaType: type, base64: b64 }] }],
          json: true,
          maxTokens: 300,
        })
        let parsed: unknown = null
        try { parsed = JSON.parse(r.text.replace(/^```(?:json)?|```$/g, "").trim()) } catch { parsed = null }
        return json({ items: cleanAiItems(parsed) })
      } catch (e) {
        if (e instanceof AiNotConfigured) return json({ error: e.message, disabled: true }, 409)
        return json({ error: e instanceof Error ? e.message : "AI failed" }, 502)
      }
    }

    const type = str(body.target_type, 20)
    const id = str(body.target_id, 40)
    const stage = str(body.stage, 10) === "return" ? "return" : "handover"
    if (!["sample_loan", "delivery_note"].includes(type) || !UUID.test(id)) return json({ error: "Choose a sample or delivery note" }, 400)
    // The caller's own session: row level security decides whether they may see it.
    const mine = await loadHandover(caller.userDb as unknown as SB, type, id, null, stage)
    if (!mine) return json({ error: "Not found, or you cannot see it" }, 404)
    const url = await newReceiptLink(sb, caller.tenantId, type, id, stage, caller.appUserId)
    if (action === "receipt_link") return json({ url })

    const to = str(body.to, 254).toLowerCase()
    const ccRaw = str(body.cc, 254).toLowerCase()
    if (!EMAIL.test(to)) return json({ error: "Enter the client's email" }, 400)
    if (ccRaw && !EMAIL.test(ccRaw)) return json({ error: "The CC email is not valid" }, 400)
    const mailLimit = await rateLimitAllow(sb as unknown as Parameters<typeof rateLimitAllow>[0], `field-handover:mail:${caller.appUserId}`, 30, 3600)
    if (!mailLimit.allowed && !mailLimit.error) {
      return json({ error: "Too many receipts this hour. Try again later." }, 429)
    }
    const sent = await sendReceiptEmail(sb, mine, to, ccRaw, url, caller.tenantId)
    if (!sent.sent) return json({ error: sent.error, url }, 502)
    const stamp = { receipt_emailed_at: new Date().toISOString(), receipt_emailed_to: [to, ccRaw].filter(Boolean).join(", ") }
    await caller.userDb.from(type === "sample_loan" ? "sample_loans" : "delivery_notes").update(stamp).eq("id", id)
    return json({ ok: true, url, sent_to: stamp.receipt_emailed_to })
  }

  // ------------------------------------------------------------ link actions
  const token = typeof body.token === "string" ? body.token : ""
  if (!isHandoverToken(token)) return json({ error: STATE_REPLY.invalid[0] }, 404)
  const sb = serviceDb()
  const limit = await rateLimitAllow(sb as unknown as Parameters<typeof rateLimitAllow>[0], `field-handover:${clientIp(req)}`, 120, 3600)
  if (!limit.allowed && !limit.error) return json({ error: "Too many tries. Wait a little and try again." }, 429)
  const row = await tokenRow(sb, token)
  const purpose = ["receipt", "client_action"].includes(action) ? "client_receipt" : "driver_dropoff"
  const state = handoverTokenState(row, purpose)
  if (state !== "ok" || !row) {
    const [msg, code] = STATE_REPLY[state] || STATE_REPLY.invalid
    return json({ error: msg, state }, code)
  }
  const h = await loadHandover(sb, row.target_type, row.target_id, row.tenant_id, row.stage)
  if (!h) return json({ error: STATE_REPLY.invalid[0] }, 404)
  const prefix = `${row.tenant_id}/${row.target_type}/${row.target_id}/`

  if (action === "view") {
    // Driver view: no prices, no CRM access.
    return json({
      company: { name: (await company(sb, row.tenant_id)).name },
      reference: h.reference,
      kind: h.kind,
      client: h.clientName,
      site: h.site,
      items: h.items,
      expires_at: row.expires_at,
    })
  }

  if (action === "upload_urls") {
    const count = Math.max(0, Math.min(3, Math.trunc(Number(body.photos) || 0)))
    const ext = str(body.photo_ext, 5) === "jpg" ? "jpg" : "webp"
    const stamp = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`
    const want = [
      { kind: "signature", path: `${prefix}${row.stage === "return" ? "return" : "dropoff"}-signature-${stamp}.png` },
      ...Array.from({ length: count }, (_, i) => ({ kind: "photo", path: `${prefix}${row.stage === "return" ? "return" : "dropoff"}-photo-${stamp}-${i}.${ext}` })),
    ]
    const out: Array<{ kind: string; path: string; token: string }> = []
    for (const w of want) {
      const { data, error } = await sb.storage.from(HANDOVER_BUCKET).createSignedUploadUrl(w.path)
      if (error || !data) return json({ error: "Could not prepare the upload. Try again." }, 502)
      out.push({ kind: w.kind, path: w.path, token: data.token })
    }
    return json({ bucket: HANDOVER_BUCKET, uploads: out })
  }

  if (action === "submit") {
    const recipient = str(body.recipient_name, 200)
    const signature = str(body.signature_path, 400)
    const photos = Array.isArray(body.photo_paths) ? body.photo_paths.map((p) => str(p, 400)).filter(Boolean).slice(0, 6) : []
    if (recipient.length < 2) return json({ error: "Enter the name of the person receiving" }, 400)
    if (!isUnderPrefix(signature, prefix) || photos.some((p) => !isUnderPrefix(p, prefix))) return json({ error: "Upload the signature first" }, 400)
    // The files must really be there (uploaded with the signed URLs above).
    const check = await signedUrls(sb, [signature, ...photos], 60)
    if (check.length !== 1 + photos.length) return json({ error: "Upload did not finish. Tap Retry save." }, 409)
    const g = body.gps && typeof body.gps === "object" ? body.gps as Record<string, unknown> : null
    const gps = g && Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lng))
      ? { lat: Number(g.lat), lng: Number(g.lng), accuracy: Number(g.accuracy) || null }
      : null
    const { error } = await sb.rpc("rr_handover_dropoff_complete", {
      p_hash: await sha256Hex(token),
      p_recipient: recipient,
      p_photos: photos,
      p_signature: signature,
      p_gps: gps,
    })
    if (error) {
      const m = String(error.message || "")
      if (/link_used/.test(m)) return json({ error: STATE_REPLY.used[0], state: "used" }, 410)
      if (/link_expired/.test(m)) return json({ error: STATE_REPLY.expired[0], state: "expired" }, 410)
      return json({ error: "Could not save the handover. Tap Retry save." }, 500)
    }
    // Receipt to the client when an email is on file (setting handoverAutoEmail = no turns it off).
    const signedNow = await loadHandover(sb, row.target_type, row.target_id, row.tenant_id, row.stage)
    let emailed = false
    try {
      const auto = (await readAppSettings(sb, ["handoverAutoEmail"], row.tenant_id)).handoverAutoEmail.toLowerCase() !== "no"
      if (auto && signedNow && EMAIL.test(signedNow.contactEmail)) {
        const url = await newReceiptLink(sb, row.tenant_id, row.target_type, row.target_id, row.stage, null)
        const r = await sendReceiptEmail(sb, signedNow, signedNow.contactEmail, "", url, row.tenant_id)
        emailed = r.sent
        if (emailed) {
          await sb.from(row.target_type === "sample_loan" ? "sample_loans" : "delivery_notes")
            .update({ receipt_emailed_at: new Date().toISOString(), receipt_emailed_to: signedNow.contactEmail })
            .eq("id", row.target_id).eq("tenant_id", row.tenant_id)
        }
      }
    } catch {
      emailed = false
    }
    return json({ ok: true, emailed })
  }

  if (action === "receipt") {
    const [sig] = h.signaturePath ? await signedUrls(sb, [h.signaturePath], 600) : []
    const photos = await signedUrls(sb, h.photoPaths.slice(0, 6), 600)
    const active = ["out", "partially_returned", "held_for_order"].includes(h.status)
    return json({
      company: await company(sb, row.tenant_id),
      kind: h.kind,
      reference: h.reference,
      client: h.clientName,
      recipient: h.recipientName,
      handed_over_by: h.handedOverBy,
      site: h.site,
      given_at: h.givenAt,
      return_due_date: h.returnDueDate,
      signed_at: h.signedAt,
      gps_area: gpsAreaLabel(h.gps),
      signature_url: sig || null,
      photo_urls: photos,
      items: h.items,
      status: h.status,
      client_actions: row.target_type === "sample_loan" && h.kind === "sample" && active,
      client_action_status: h.clientAction,
    })
  }

  if (action === "client_action") {
    const choice = str(body.choice, 30)
    if (!["approved_for_quote", "ready_for_pickup"].includes(choice)) return json({ error: "Choose an option" }, 400)
    const { error } = await sb.rpc("rr_sample_client_action", { p_hash: await sha256Hex(token), p_action: choice })
    if (error) {
      if (/sample_closed/.test(String(error.message))) return json({ error: "This sample is already closed. Thank you." }, 409)
      return json({ error: "Could not send that. Try again." }, 500)
    }
    return json({ ok: true, client_action_status: choice })
  }

  return json({ error: "Unknown action" }, 400)
}))
