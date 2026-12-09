/**
 * Apple Shortcuts / Siri Business Assistant API.
 *
 *   URL:  https://<project-ref>.supabase.co/functions/v1/apple-shortcuts
 *   Auth: Authorization: Bearer hmk_...  (AI connector key from Admin > AI connector)
 *
 * Reads: GET routes (unchanged).
 * Writes: POST /actions/propose → Siri asks Alfred → POST /actions/confirm.
 * Nothing irreversible runs without that confirmation. Never uses the service role.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { withSecurityHeaders } from "../_shared/securityHeaders.ts"
import { memberClient, resolveKey, type McpKey } from "../highmast-mcp/auth.ts"
import { confirmAction, listActions, proposeAction, type ActionContext } from "./actions.ts"
import { customerBilling, listProducts, searchDocuments } from "./catalog.ts"
import {
  briefing,
  customers,
  followUps,
  payments,
  performance,
  quotations,
  withAudit,
  type ShortcutsContext,
} from "./data.ts"
import { getDocumentPdf, getPaymentReceiptInfo, isPdfFile, type PdfRender } from "./pdfs.ts"
import { customerLookupResponse, sandboxQuote } from "./quoteActions.ts"
import { emailKey, phoneKey, scrubCost, testHeaderOn } from "./quoteApi.ts"
import { buildSandboxPdf, bytesToBase64 } from "./sandboxPdf.ts"
import { httpRenderer } from "../highmast-mcp/tools_pdf.ts"
import type { ToolContext } from "../highmast-mcp/tools.ts"
import { publicApiKey } from "../_shared/supabaseKeys.ts"

// Fresh quote PDFs on demand, same Vercel renderer as the AI connector (RENDER_PDF_URL).
const RENDER_PDF_URL = (Deno.env.get("RENDER_PDF_URL") || "").trim()
const mcpRenderer = /^https:\/\//.test(RENDER_PDF_URL)
  ? httpRenderer(RENDER_PDF_URL, { jwtSecret: Deno.env.get("MCP_JWT_SECRET") || "", anonKey: publicApiKey() || "" })
  : null

const CORS = withSecurityHeaders({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, content-type, accept, apikey, x-client-info, idempotency-key, x-shortcuts-test",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
})

function bearerToken(header: string | null | undefined): string {
  const m = String(header || "").match(/^Bearer\s+(\S+)\s*$/i)
  return m ? m[1] : ""
}

function isMcpKeyShape(key: string): boolean {
  return /^hmk_[A-Za-z0-9_-]{43}$/.test(key)
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  // Cost price never leaves HighMast through Shortcuts.
  return new Response(JSON.stringify(scrubCost(body)), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extra,
    },
  })
}

function pathOf(req: Request): string {
  const url = new URL(req.url)
  let path = url.pathname.replace(/^\/functions\/v1\/apple-shortcuts/, "") || "/"
  if (!path.startsWith("/")) path = `/${path}`
  if (path === "/apple-shortcuts" || path.startsWith("/apple-shortcuts/")) {
    path = path.slice("/apple-shortcuts".length) || "/"
  }
  return path.replace(/\/+$/, "") || "/"
}

function jwtSecret(): string {
  return Deno.env.get("MCP_JWT_SECRET") || ""
}

function pdfResponse(file: Uint8Array, name: string, testMode: boolean): Response {
  return new Response(new Uint8Array(file), {
    status: 200,
    headers: {
      ...CORS,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/["\\\r\n]/g, "")}"`,
      "Cache-Control": "no-store",
      "X-Shortcuts-Test-Mode": testMode ? "true" : "false",
    },
  })
}

/** Test key (mcp_keys.test_mode) or the X-Shortcuts-Test header. A test key can never switch it off. */
async function detectTestMode(req: Request, db: Awaited<ReturnType<typeof memberClient>>): Promise<boolean> {
  if (testHeaderOn(req.headers.get("X-Shortcuts-Test"))) return true
  try {
    const res = await db.rpc("rr_shortcuts_test_mode")
    return !res.error && res.data === true
  } catch {
    return false
  }
}

function ctxFor(key: McpKey, db: Awaited<ReturnType<typeof memberClient>>, testMode = false): ShortcutsContext & ActionContext {
  return {
    testMode,
    db,
    role: key.role,
    scope: key.scope,
    departments: key.departments || [],
    keyId: key.keyId,
    keyName: key.keyName,
    memberEmail: key.memberEmail,
    memberId: key.memberId,
    now: () => new Date(),
  }
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (!text.trim()) return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    return {}
  } catch {
    throw new Error("Body must be JSON.")
  }
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })

  const path = pathOf(req)
  const url = new URL(req.url)

  if (req.method === "GET" && (path === "/" || path === "/health")) {
    return json({
      ok: true,
      service: "apple-shortcuts",
      read_only: false,
      confirmation_required: true,
      auth: "Authorization: Bearer <hmk_… AI connector key>",
      routes: [
        "GET /briefing",
        "GET /customers?q=…|&id=…",
        "GET /customers/billing?id=…|&q=…",
        "GET /payments?overdue_only=true",
        "GET /quotations?pending_only=true",
        "GET /follow-ups?days_ahead=7",
        "GET /performance?year=2026",
        "GET /documents?type=&q=&reference=&from=&to=",
        "GET /products?q=&division_code=",
        "GET /pdf/quote?quote_id=|quote_number=",
        "GET /customers/lookup?email=…&phone=…",
        "POST /customers/propose { name, company, phone, email }",
        "POST /quotations/propose { customer_id, item_description, quantity, unit_rate, vat_excluded }",
        "POST /confirm { confirmation_id }",
        "GET /quotations/{quotation_id}/pdf?format=pdf",
        "GET /pdf/invoice?invoice_id=|invoice_number=",
        "GET /pdf/delivery-note?delivery_note_id=|delivery_note_number=",
        "GET /pdf/receipt?invoice_id=",
        "GET /actions",
        "POST /actions/propose",
        "POST /actions/confirm",
      ],
      write_flow:
        "POST /actions/propose → Siri speaks `speak` and asks Alfred → if yes, POST /actions/confirm { confirmation_id, confirm: true }",
      auth_notes: [
        "verify_jwt is false on this function; auth is the hashed hmk_ key via rr_mcp_resolve_key (same as highmast-mcp).",
        "401 unauthorized usually means missing Authorization header, key not shaped hmk_+43 chars, revoked/wrong key, or gateway stripping Bearer.",
        "Do not send Supabase anon JWT as the Bearer — only the AI connector hmk_ key.",
      ],
      exclusions: ["ctrm_next", "worship_church", "personal_brand_default", "auto_email", "auto_whatsapp"],
      test_mode: "Send header X-Shortcuts-Test: true, or use a key marked Test mode. Writes then go to the Shortcuts sandbox only.",
      cost_price: "Never sent or returned. Cost fields in a request are dropped.",
    })
  }

  const apiKey = bearerToken(req.headers.get("Authorization"))
  if (!apiKey) {
    return json(
      {
        error: "unauthorized",
        message:
          "Missing Authorization header. In Shortcuts use Get Contents of URL → Headers → Authorization = Bearer hmk_… (AI connector key). Do not use the Supabase anon key.",
        hint: "health_check",
      },
      401,
      { "WWW-Authenticate": 'Bearer realm="apple-shortcuts"' },
    )
  }
  if (!isMcpKeyShape(apiKey)) {
    return json(
      {
        error: "unauthorized",
        message:
          "Authorization Bearer must be a HighMast AI connector key shaped hmk_ + 43 characters. Partner hm_ keys and Supabase JWTs are refused.",
      },
      401,
      { "WWW-Authenticate": 'Bearer realm="apple-shortcuts"' },
    )
  }

  const who = await resolveKey(apiKey)
  if (!who.ok) {
    return json(
      {
        error: who.status === 429 ? "rate_limited" : who.status === 503 ? "not_ready" : "unauthorized",
        message: who.error,
      },
      who.status,
      who.retryAfter ? { "Retry-After": String(who.retryAfter) } : {},
    )
  }

  if (req.method !== "GET" && req.method !== "POST") {
    return json({ error: "method_not_allowed", message: "Use GET for reads, POST for propose/confirm." }, 405, {
      Allow: "GET, POST, OPTIONS",
    })
  }

  const db = await memberClient(who.key)
  const testMode = await detectTestMode(req, db)
  const ctx = ctxFor(who.key, db, testMode)
  const modeHeader = { "X-Shortcuts-Test-Mode": testMode ? "true" : "false" }
  const render: PdfRender | null = mcpRenderer && !testMode
    ? (kind, id) => mcpRenderer(kind, id, { key: who.key } as unknown as ToolContext)
    : null

  /** Quote PDF by id: test quotes get the sandbox PDF; live quotes the HighMast PDF (fresh when the renderer is set). */
  async function quotePdf(id: string, number: string, wantFile: boolean): Promise<Response> {
    const test = id ? await sandboxQuote(ctx, id) : null
    if (test) {
      const bytes = buildSandboxPdf(test)
      const name = `TEST ${String((test.data as Record<string, unknown>).quote_number)}.pdf`
      if (wantFile) return pdfResponse(bytes, name, true)
      return json({
        quotation_id: id,
        test_mode: true,
        file_name: name,
        pdf_base64: bytesToBase64(bytes),
        note: "TEST quotation PDF. Not stored anywhere. Use ?format=pdf to get the file itself.",
      }, 200, modeHeader)
    }
    const out = await withAudit(ctx, "shortcuts.pdf.quote", { id, file: wantFile }, () =>
      getDocumentPdf(ctx.db, "quote", { id, number }, { render, wantFile }),
    )
    if (isPdfFile(out)) return pdfResponse(out.file, out.file_name, testMode)
    return json({ ...out, quotation_id: out.quote_id, test_mode: testMode }, 200, modeHeader)
  }

  try {
    if (req.method === "GET") {
      if (path === "/briefing") {
        return json(await withAudit(ctx, "shortcuts.briefing", {}, () => briefing(ctx)))
      }
      if (path === "/customers") {
        const args = { q: url.searchParams.get("q"), id: url.searchParams.get("id") }
        return json(await withAudit(ctx, "shortcuts.customers", args, () => customers(ctx, url)))
      }
      if (path === "/payments") {
        return json(
          await withAudit(ctx, "shortcuts.payments", { overdue_only: url.searchParams.get("overdue_only") }, () =>
            payments(ctx, url),
          ),
        )
      }
      if (path === "/quotations") {
        return json(
          await withAudit(
            ctx,
            "shortcuts.quotations",
            { status: url.searchParams.get("status"), pending_only: url.searchParams.get("pending_only") },
            () => quotations(ctx, url),
          ),
        )
      }
      if (path === "/follow-ups" || path === "/followups") {
        return json(
          await withAudit(ctx, "shortcuts.follow_ups", { days_ahead: url.searchParams.get("days_ahead") }, () =>
            followUps(ctx, url),
          ),
        )
      }
      if (path === "/performance") {
        return json(
          await withAudit(ctx, "shortcuts.performance", { year: url.searchParams.get("year") }, () =>
            performance(ctx, url),
          ),
        )
      }
      if (path === "/actions") {
        return json(await withAudit(ctx, "shortcuts.actions", {}, async () => listActions(ctx)))
      }
      if (path === "/documents") {
        return json(
          await withAudit(ctx, "shortcuts.documents", { type: url.searchParams.get("type"), q: url.searchParams.get("q") }, () =>
            searchDocuments(ctx, url),
          ),
        )
      }
      if (path === "/products") {
        return json(
          await withAudit(ctx, "shortcuts.products", { q: url.searchParams.get("q") }, () => listProducts(ctx, url)),
        )
      }
      if (path === "/customers/billing" || path === "/billing") {
        return json(
          await withAudit(ctx, "shortcuts.billing", { id: url.searchParams.get("id"), q: url.searchParams.get("q") }, () =>
            customerBilling(ctx, url),
          ),
        )
      }
      if (path === "/customers/lookup") {
        if (!emailKey(url.searchParams.get("email")) && !phoneKey(url.searchParams.get("phone"))) {
          return json({ error: "missing_lookup", message: "Send email= or phone= (at least 7 digits)." }, 400, modeHeader)
        }
        const out = await withAudit(ctx, "shortcuts.customer_lookup", { test_mode: testMode }, () =>
          customerLookupResponse(ctx, url),
        )
        return json(out, 200, modeHeader)
      }
      const quotePdfPath = path.match(/^\/quotations\/([0-9a-fA-F-]{36})\/pdf$/)
      if (path === "/pdf/quote" || quotePdfPath) {
        const id = quotePdfPath ? quotePdfPath[1] : String(url.searchParams.get("quote_id") || url.searchParams.get("quotation_id") || "")
        const wantFile = ["pdf", "file"].includes(String(url.searchParams.get("format") || "").toLowerCase())
        return await quotePdf(id.trim(), String(url.searchParams.get("quote_number") || "").trim(), wantFile)
      }
      if (path === "/pdf/invoice") {
        return json(
          await withAudit(ctx, "shortcuts.pdf.invoice", { id: url.searchParams.get("invoice_id") }, () =>
            getDocumentPdf(ctx.db, "invoice", {
              id: url.searchParams.get("invoice_id"),
              number: url.searchParams.get("invoice_number"),
            }),
          ),
        )
      }
      if (path === "/pdf/delivery-note" || path === "/pdf/delivery_note") {
        return json(
          await withAudit(ctx, "shortcuts.pdf.delivery_note", { id: url.searchParams.get("delivery_note_id") }, () =>
            getDocumentPdf(ctx.db, "delivery-note", {
              id: url.searchParams.get("delivery_note_id"),
              number: url.searchParams.get("delivery_note_number"),
            }),
          ),
        )
      }
      if (path === "/pdf/receipt") {
        const invoiceId = url.searchParams.get("invoice_id") || ""
        return json(
          await withAudit(ctx, "shortcuts.pdf.receipt", { invoice_id: invoiceId }, () =>
            getPaymentReceiptInfo(ctx.db, invoiceId),
          ),
        )
      }
      return json({ error: "not_found", path }, 404)
    }

    // POST writes — only propose / confirm
    const alias: Record<string, string> = { "/customers/propose": "create_customer", "/quotations/propose": "create_quote" }
    if (alias[path]) {
      const body = { ...(await readJsonBody(req)), action: alias[path] }
      const out = await withAudit(ctx, "shortcuts.propose", { action: body.action, test_mode: testMode }, () =>
        proposeAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status, modeHeader)
    }
    if (path === "/confirm") {
      const raw = await readJsonBody(req)
      // Calling /confirm is the yes; send confirm:false to decline.
      const body: Record<string, unknown> = { ...raw, confirm: raw.confirm === undefined ? true : raw.confirm }
      const out = await withAudit(
        ctx,
        "shortcuts.confirm",
        { action: "confirm", has_token: !!body.confirmation_id, confirm: body.confirm === true, test_mode: testMode },
        () => confirmAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status, modeHeader)
    }
    if (path === "/actions/propose") {
      const body = await readJsonBody(req)
      const out = await withAudit(ctx, "shortcuts.propose", { action: body.action, test_mode: testMode }, () =>
        proposeAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status, modeHeader)
    }
    if (path === "/actions/confirm") {
      const body = await readJsonBody(req)
      const out = await withAudit(
        ctx,
        "shortcuts.confirm",
        { action: "confirm", has_token: !!body.confirmation_id, confirm: body.confirm === true },
        () => confirmAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status, modeHeader)
    }

    return json(
      {
        error: "method_not_allowed",
        message: "Writes must use POST /actions/propose then POST /actions/confirm after Alfred says yes.",
      },
      405,
      { Allow: "GET, POST, OPTIONS" },
    )
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return json({ error: "query_failed", message }, 500)
  }
}

Deno.serve(withErrorLog("apple-shortcuts", handler, { secrets: ["MCP_JWT_SECRET"] }))
