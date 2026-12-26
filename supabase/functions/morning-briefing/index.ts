/**
 * Phase 4C: the signed-in person's Morning Briefing, read only.
 * Expiries in 90/60/30/7 days (visas, Emirates IDs, trade licences, insurance,
 * contracts, agreements), overdue invoices and quotes waiting more than 5 days.
 *
 * Everything is read with the caller's own session, so row level security
 * decides scope (staff never see other people's HR documents). It never
 * changes or sends anything. The MCP tool get_morning_briefing and the
 * Telegram /briefing command use the same loader.
 *
 * Auth: signed-in member (verify_jwt is off; checked here). No AI key needed.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { callerFrom, corsFor, jsonReply } from "../_shared/phase4Http.ts"
import { loadBriefing } from "../_shared/briefingData.ts"
import { briefingText } from "../_shared/phase4.bundle.js"

Deno.serve(withErrorLog("morning-briefing", async (req) => {
  const cors = corsFor(req)
  const json = jsonReply(cors)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST" && req.method !== "GET") return json({ error: "Method not allowed" }, 405)

  const caller = await callerFrom(req)
  if (!caller) return json({ error: "Sign in first" }, 401)
  const briefing = await loadBriefing(caller.userDb)
  return json({ briefing, text: briefingText(briefing) })
}))
