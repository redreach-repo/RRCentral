/**
 * Apple Shortcuts / Siri Business Assistant API (read-only).
 *
 *   URL:  https://<project-ref>.supabase.co/functions/v1/apple-shortcuts
 *   Auth: Authorization: Bearer hmk_...  (AI connector key from Admin > AI connector)
 *
 * Deploy with verify_jwt = false; this function checks the key itself (same
 * path as highmast-mcp). Never uses the Supabase service role for data.
 *
 * Routes (GET only):
 *   /              health + route list
 *   /briefing      daily business briefing
 *   /customers     customer lookup (?q= or ?id=)
 *   /payments      outstanding / overdue invoices
 *   /quotations    pending quotations
 *   /follow-ups    follow-ups due (?days_ahead=)
 *   /performance   revenue (and GP when permitted) by division
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { withSecurityHeaders } from "../_shared/securityHeaders.ts"
import { memberClient, resolveKey, type McpKey } from "../highmast-mcp/auth.ts"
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

const CORS = withSecurityHeaders({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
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
  // Local / alternate gateways may pass bare paths.
  if (path === "/apple-shortcuts" || path.startsWith("/apple-shortcuts/")) {
    path = path.slice("/apple-shortcuts".length) || "/"
  }
  return path.replace(/\/+$/, "") || "/"
}

function ctxFor(key: McpKey, db: Awaited<ReturnType<typeof memberClient>>): ShortcutsContext {
  return {
    db,
    role: key.role,
    now: () => new Date(),
  }
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS })

  const path = pathOf(req)
  const url = new URL(req.url)

  // Health is public (no secrets) so Shortcuts can verify the URL before auth.
  if (req.method === "GET" && (path === "/" || path === "/health")) {
    return json({
      ok: true,
      service: "apple-shortcuts",
      read_only: true,
      auth: "Authorization: Bearer <hmk_… AI connector key>",
      routes: [
        "GET /briefing",
        "GET /customers?q=…|&id=…",
        "GET /payments?overdue_only=true",
        "GET /quotations?pending_only=true",
        "GET /follow-ups?days_ahead=7",
        "GET /performance?year=2026",
      ],
      exclusions: ["ctrm_next", "worship_church", "personal_brand_default"],
    })
  }

  const apiKey = bearerToken(req.headers.get("Authorization"))
  if (!apiKey || !isMcpKeyShape(apiKey)) {
    return json(
      { error: "unauthorized", message: "Send Authorization: Bearer <HighMast AI connector key (hmk_…)>" },
      401,
      { "WWW-Authenticate": 'Bearer realm="apple-shortcuts"' },
    )
  }

  const who = await resolveKey(apiKey)
  if (!who.ok) {
    return json(
      { error: who.status === 429 ? "rate_limited" : who.status === 503 ? "not_ready" : "unauthorized", message: who.error },
      who.status,
      who.retryAfter ? { "Retry-After": String(who.retryAfter) } : {},
    )
  }

  // Hard read-only surface for Shortcuts (MCP write tools are a different endpoint).
  if (req.method !== "GET") {
    return json({ error: "method_not_allowed", message: "Apple Shortcuts API is read-only. Use GET." }, 405, {
      Allow: "GET, OPTIONS",
    })
  }

  const db = await memberClient(who.key)
  const ctx = ctxFor(who.key, db)

  try {
    if (path === "/briefing") {
      return json(await withAudit(ctx, "shortcuts.briefing", {}, () => briefing(ctx)))
    }
    if (path === "/customers") {
      const args = { q: url.searchParams.get("q"), id: url.searchParams.get("id") }
      return json(await withAudit(ctx, "shortcuts.customers", args, () => customers(ctx, url)))
    }
    if (path === "/payments") {
      return json(await withAudit(ctx, "shortcuts.payments", { overdue_only: url.searchParams.get("overdue_only") }, () => payments(ctx, url)))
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
        await withAudit(ctx, "shortcuts.follow_ups", { days_ahead: url.searchParams.get("days_ahead") }, () => followUps(ctx, url)),
      )
    }
    if (path === "/performance") {
      return json(await withAudit(ctx, "shortcuts.performance", { year: url.searchParams.get("year") }, () => performance(ctx, url)))
    }
    return json({ error: "not_found", path }, 404)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return json({ error: "query_failed", message }, 500)
  }
}

Deno.serve(withErrorLog("apple-shortcuts", handler, { secrets: ["MCP_JWT_SECRET"] }))
