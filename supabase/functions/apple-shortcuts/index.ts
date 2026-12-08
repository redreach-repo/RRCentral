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
import { getDocumentPdf, getPaymentReceiptInfo } from "./pdfs.ts"

const CORS = withSecurityHeaders({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, content-type, accept, apikey, x-client-info, idempotency-key",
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
  return new Response(JSON.stringify(body), {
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

function ctxFor(key: McpKey, db: Awaited<ReturnType<typeof memberClient>>): ShortcutsContext & ActionContext {
  return {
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
  const ctx = ctxFor(who.key, db)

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
      if (path === "/pdf/quote") {
        return json(
          await withAudit(ctx, "shortcuts.pdf.quote", { id: url.searchParams.get("quote_id") }, () =>
            getDocumentPdf(ctx.db, "quote", {
              id: url.searchParams.get("quote_id"),
              number: url.searchParams.get("quote_number"),
            }),
          ),
        )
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
    if (path === "/actions/propose") {
      const body = await readJsonBody(req)
      const out = await withAudit(ctx, "shortcuts.propose", { action: body.action }, () =>
        proposeAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status)
    }
    if (path === "/actions/confirm") {
      const body = await readJsonBody(req)
      const out = await withAudit(
        ctx,
        "shortcuts.confirm",
        { action: "confirm", has_token: !!body.confirmation_id, confirm: body.confirm === true },
        () => confirmAction(ctx, body, jwtSecret()),
      )
      return json(out.body, out.status)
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
