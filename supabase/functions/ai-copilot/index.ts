/**
 * Phase 4B: HighMast AI Copilot gateway. One endpoint, eight workflows (plus
 * the two hidden Import Data helpers import_map and import_extract), the
 * tenant's own AI key (BYOK).
 *
 * Security:
 *   - The caller's JWT is required. Every business read uses the caller's own
 *     session, so row level security, the Sales lock and HR permissions apply
 *     exactly as in the app. The service role only reads the sealed key and
 *     writes the usage log (see _shared/phase4Http.ts).
 *   - Salary, IBAN, Emirates ID, passport and secret fields are removed before
 *     anything is sent to the provider, whatever the caller's role.
 *   - Read-only or draft-only: this function never writes business records.
 *   - Monthly token cap per tenant; usage logged per call.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { AiCapReached, AiNotConfigured, callTenantAi, callerFrom, corsFor, jsonReply } from "../_shared/phase4Http.ts"
import { loadBriefing } from "../_shared/briefingData.ts"
import {
  DRAFT_KINDS,
  citations,
  compactContext,
  isImportWorkflow,
  isWorkflow,
  parseBusinessCard,
  parseImportMapping,
  parseImportRows,
  parseReceipt,
  systemPrompt,
} from "../_shared/phase4.bundle.js"

type Row = Record<string, unknown>
const MAX_IMAGE_BYTES = 6 * 1024 * 1024

async function rows(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  try {
    const { data, error } = await q
    return error ? [] : ((data || []) as Row[])
  } catch {
    return []
  }
}

function keywords(q: string): string[] {
  return Array.from(new Set(q.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((w) => w.length > 2))).slice(0, 4)
}

function like(v: string) {
  return `%${v.replace(/[%_,()]/g, " ").trim()}%`
}

Deno.serve(withErrorLog("ai-copilot", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return json({ error: "Sign in first" }, 401)
  if (caller.role === "viewer") return json({ error: "Viewers cannot use the Copilot" }, 403)
  const db = caller.userDb

  const body = (await req.json().catch(() => ({}))) as Row
  const workflow = body.workflow
  if (!isWorkflow(workflow) && !isImportWorkflow(workflow)) return json({ error: "Pick a workflow" }, 400)
  const importFields = Array.isArray(body.fields)
    ? (body.fields as Row[]).filter((f) => typeof f?.key === "string").slice(0, 40).map((f) => ({ key: String(f.key).slice(0, 60), label: String(f.label || f.key).slice(0, 80) }))
    : []
  const importHeaders = Array.isArray(body.headers) ? (body.headers as unknown[]).map((h) => String(h).slice(0, 120)).slice(0, 80) : []
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 4000) : ""
  const pasted = typeof body.text === "string" ? body.text.slice(0, 20000) : ""
  const screen = typeof body.screen === "string" ? body.screen.slice(0, 80) : ""
  const clientId = typeof body.client_id === "string" && /^[0-9a-f-]{36}$/i.test(body.client_id) ? body.client_id : ""
  const draftKind = DRAFT_KINDS.includes(body.draft_kind as never) ? (body.draft_kind as (typeof DRAFT_KINDS)[number]) : "email"

  let context: unknown = {}
  let briefing: unknown = undefined
  let userContent: unknown[] | string = question || "Go."

  try {
    if (workflow === "briefing") {
      briefing = await loadBriefing(db)
      context = briefing
    } else if (workflow === "ask") {
      if (!question) return json({ error: "Type a question" }, 400)
      const words = keywords(question)
      const found: Row[] = []
      for (const w of words.length ? words : [""]) {
        const pat = like(w)
        const [cl, qu, inv] = await Promise.all([
          rows(db.from("clients").select("id, company_name, trn, email, mobile").ilike("company_name", pat).is("deleted_at", null).limit(5)),
          rows(db.from("quotations").select("id, reference_number, client, date, amount, currency, status, valid_until").or(`client.ilike.${pat},reference_number.ilike.${pat}`).is("deleted_at", null).order("date", { ascending: false }).limit(8)),
          rows(db.from("invoices").select("id, reference_number, client, date, amount, currency, status, payment_status").or(`client.ilike.${pat},reference_number.ilike.${pat}`).is("deleted_at", null).order("date", { ascending: false }).limit(8)),
        ])
        for (const c of cl) found.push({ type: "client", path: `/clients/${c.id}`, ...c })
        for (const q of qu) found.push({ type: "quote", path: `/quotations?ref=${encodeURIComponent(String(q.reference_number))}`, ...q })
        for (const i of inv) found.push({ type: "invoice", path: `/invoices?ref=${encodeURIComponent(String(i.reference_number))}`, ...i })
      }
      context = { records: found.slice(0, 40) }
    } else if (workflow === "draft") {
      if (!question && !clientId) return json({ error: "Say what the draft is about" }, 400)
      if (clientId) {
        const [client] = await rows(db.from("clients").select("id, company_name, primary_contact, email").eq("id", clientId).limit(1))
        const quotes = client ? await rows(db.from("quotations").select("reference_number, date, amount, currency, status, valid_until").eq("client", String(client.company_name)).order("date", { ascending: false }).limit(5)) : []
        context = { client, quotes }
      }
    } else if (workflow === "clause_review") {
      let textToReview = pasted
      if (!textToReview && typeof body.document_id === "string") {
        const [doc] = await rows(db.from("legal_documents").select("title, body_md").eq("id", body.document_id).limit(1))
        textToReview = String(doc?.body_md || "")
      }
      if (!textToReview.trim()) return json({ error: "Paste the clauses or open an agreement" }, 400)
      userContent = `Review these clauses:\n\n${textToReview}`
    } else if (workflow === "receipt" || workflow === "card") {
      const b64 = typeof body.image_base64 === "string" ? body.image_base64.replace(/^data:[^,]+,/, "") : ""
      const type = typeof body.image_type === "string" && /^image\/(jpeg|png|webp|heic|heif)$/.test(body.image_type) ? body.image_type : "image/jpeg"
      if (!b64) return json({ error: "Add a photo" }, 400)
      if ((b64.length * 3) / 4 > MAX_IMAGE_BYTES) return json({ error: "The photo is too large (6 MB at most)" }, 400)
      userContent = [{ type: "text", text: workflow === "receipt" ? "Read this receipt." : "Read this business card." }, { type: "image", mediaType: type, base64: b64 }]
    } else if (workflow === "import_map") {
      // Only the headers and up to 3 sample rows leave the browser, never the whole file.
      if (!importHeaders.length || !importFields.length) return json({ error: "Send the headers and fields" }, 400)
      const sample = Array.isArray(body.sample) ? (body.sample as unknown[]).slice(0, 3).map((r) => (Array.isArray(r) ? r.slice(0, 80).map((c) => String(c).slice(0, 120)) : [])) : []
      userContent = JSON.stringify({ headers: importHeaders, sample, fields: importFields })
    } else if (workflow === "import_extract") {
      if (!importFields.length) return json({ error: "Pick what to import" }, 400)
      const images = Array.isArray(body.images) ? (body.images as Row[]).slice(0, 4) : []
      const parts: unknown[] = [{ type: "text", text: `Fields: ${JSON.stringify(importFields)}${pasted ? `\n\nDocument text:\n${pasted}` : ""}` }]
      let bytes = 0
      for (const img of images) {
        const b64 = typeof img.base64 === "string" ? img.base64.replace(/^data:[^,]+,/, "") : ""
        const type = typeof img.type === "string" && /^image\/(jpeg|png|webp)$/.test(img.type) ? img.type : "image/jpeg"
        if (!b64) continue
        bytes += (b64.length * 3) / 4
        if (bytes > MAX_IMAGE_BYTES) return json({ error: "The pages are too large (6 MB at most per file)" }, 400)
        parts.push({ type: "image", mediaType: type, base64: b64 })
      }
      if (parts.length === 1 && !pasted.trim()) return json({ error: "Add a PDF or image" }, 400)
      userContent = parts
    } else if (workflow === "dossier" || workflow === "commitments") {
      if (!clientId) return json({ error: "Open a client page first" }, 400)
      const [client] = await rows(db.from("clients").select("id, company_name, primary_contact, email, mobile, address, trn, website, notes, account_id").eq("id", clientId).limit(1))
      if (!client) return json({ error: "Client not found or not yours to see" }, 404)
      const name = String(client.company_name)
      const [quotes, invoices, contracts, agreements, activity] = await Promise.all([
        rows(db.from("quotations").select("reference_number, date, amount, currency, status, valid_until, notes").eq("client", name).is("deleted_at", null).order("date", { ascending: false }).limit(15)),
        rows(db.from("invoices").select("reference_number, date, amount, currency, status, payment_status").eq("client", name).is("deleted_at", null).order("date", { ascending: false }).limit(15)),
        rows(db.from("service_contracts").select("title, start_date, end_date, status").eq("client_id", clientId).limit(10)),
        rows(db.from("legal_documents").select("id, title, doc_type, status, end_date").eq("client_id", clientId).is("deleted_at", null).limit(10)),
        client.account_id ? rows(db.from("account_activities").select("kind, body, created_at").eq("account_id", String(client.account_id)).order("created_at", { ascending: false }).limit(40)) : Promise.resolve([]),
      ])
      context = {
        client: { ...client, path: `/clients/${clientId}` },
        quotes: quotes.map((q) => ({ ...q, path: `/quotations?ref=${encodeURIComponent(String(q.reference_number))}` })),
        invoices: invoices.map((i) => ({ ...i, path: `/invoices?ref=${encodeURIComponent(String(i.reference_number))}` })),
        contracts,
        agreements: agreements.map((a) => ({ ...a, path: `/agreements/${a.id}` })),
        timeline: activity,
      }
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Could not read your records" }, 500)
  }

  const system = `${systemPrompt(workflow, { draftKind, screen })}\n\nDATA (JSON, already limited to what this user may see):\n${compactContext(context)}`
  const messages = [{ role: "user", content: Array.isArray(userContent) ? userContent : String(userContent) }]
  try {
    const out = await callTenantAi({
      tenantId: caller.tenantId,
      appUserId: caller.appUserId,
      feature: String(workflow),
      system,
      messages,
      json: workflow === "receipt" || workflow === "card" || isImportWorkflow(workflow),
      reasoning: workflow === "clause_review" || workflow === "dossier",
      maxTokens: workflow === "import_extract" ? 8000 : workflow === "dossier" || workflow === "clause_review" ? 2000 : 1000,
    })
    const reply: Row = { text: out.text, citations: citations(out.text), model: out.model, provider: out.provider }
    if (briefing) reply.briefing = briefing
    if (workflow === "receipt") reply.draft = parseReceipt(out.text)
    if (workflow === "card") reply.draft = parseBusinessCard(out.text)
    if (workflow === "import_map") reply.mapping = parseImportMapping(out.text, importHeaders, importFields.map((f) => f.key))
    if (workflow === "import_extract") reply.rows = parseImportRows(out.text, importFields.map((f) => f.key))
    return json(reply)
  } catch (e) {
    if (e instanceof AiNotConfigured) return json({ error: e.message, code: "not_configured", briefing }, 409)
    if (e instanceof AiCapReached) return json({ error: e.message, code: "cap_reached", briefing }, 429)
    return json({ error: e instanceof Error ? e.message : "AI call failed", briefing }, 502)
  }
}, { secrets: ["HM_SECRET_BOX_KEY"] }))
