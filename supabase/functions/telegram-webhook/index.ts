/**
 * Phase 4D: the tenant's Telegram command bot, one URL per tenant:
 *   https://<project>.supabase.co/functions/v1/telegram-webhook?tenant=<tenant id>
 *
 * Guard: Telegram must send the tenant's secret in X-Telegram-Bot-Api-Secret-Token
 * (set when the admin pressed "Test and register webhook"). Then:
 *   - /start <6-digit code> links the Telegram account to a team member;
 *   - every other message from an unlinked account is refused;
 *   - linked commands run as that member (their role and RLS, aal1 only).
 *
 * Workflows: quote by text or voice (draft + buttons), receipt photo (draft expense
 * claim + Submit button), meeting note (client timeline + follow-up task button),
 * /briefing, and manager approve/reject on leave, expense claims and quotes.
 * The AI only drafts; every change needs the person to press a button, and every
 * action is written to telegram_action_log (who and when).
 *
 * verify_jwt is off (Telegram cannot send a Supabase JWT). Secrets:
 * HM_SECRET_BOX_KEY and MCP_JWT_SECRET.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { withErrorLog } from "../_shared/functionHealth.ts"
import { AiCapReached, AiNotConfigured, callTenantAi, secretBoxKey, serviceDb, tenantProvider } from "../_shared/phase4Http.ts"
import { memberDb } from "../_shared/memberSession.ts"
import { dubaiToday, loadBriefing } from "../_shared/briefingData.ts"
import {
  addDaysIso,
  approvalKeyboard,
  briefingText,
  buildTranscriptionRequest,
  claimKeyboard,
  decodeCallback,
  HELP_TEXT,
  INTENT_PROMPT,
  isPairCode,
  noteKeyboard,
  openSecret,
  PAIR_MAX_FAILURES,
  parseCommand,
  parseIntent,
  parseQuoteDraft,
  parseReceipt,
  parseUpdate,
  QUOTE_PROMPT,
  quoteKeyboard,
  quoteRows,
  quoteSummary,
  systemPrompt,
  TELEGRAM_API,
  verifyTelegramSecret,
} from "../_shared/phase4.bundle.js"
import { buildQuotePdf } from "./quotePdf.ts"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ok = () => new Response("ok", { status: 200 })
const APP_URL = () => (Deno.env.get("HIGHMAST_APP_URL") || "https://highmast.redreach.ae").replace(/\/$/, "")
const MANAGERS = new Set(["admin", "manager"])

type Member = { appUserId: string; authUserId: string; email: string; role: string; name: string; db: SupabaseClient }

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("")
}

Deno.serve(withErrorLog("telegram-webhook", async (req) => {
  const url = new URL(req.url)
  const tenant = url.searchParams.get("tenant") || ""
  if (!UUID.test(tenant)) return new Response("Not found", { status: 404 })
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 })

  const svc = serviceDb()
  const { data: bot } = await svc
    .from("tenant_telegram_bots")
    .select("id, bot_token, webhook_secret_token, is_active")
    .eq("tenant_id", tenant)
    .maybeSingle()
  if (!bot || !bot.is_active) return new Response("Not found", { status: 404 })
  const key = await secretBoxKey()
  const secret = await openSecret(key, bot.webhook_secret_token, tenant, "telegram")
  if (!verifyTelegramSecret(req.headers.get("X-Telegram-Bot-Api-Secret-Token"), secret)) {
    return new Response("Forbidden", { status: 401 })
  }
  const token = await openSecret(key, bot.bot_token, tenant, "telegram")

  const tg = async (method: string, payload: Record<string, unknown>) => {
    const r = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    })
    return (await r.json().catch(() => ({}))) as Record<string, unknown>
  }
  const say = (chatId: number, text: string, keyboard?: unknown) =>
    tg("sendMessage", { chat_id: chatId, text: text.slice(0, 4000), ...(keyboard ? { reply_markup: keyboard } : {}) })
  const log = (action: string, m: { userId?: string | null; tgUser?: number }, target_kind = "", target_id = "", detail = "") =>
    svc.from("telegram_action_log").insert({ tenant_id: tenant, user_id: m.userId ?? null, telegram_user_id: m.tgUser ?? null, action, target_kind, target_id, detail: detail.slice(0, 500) })
  const download = async (fileId: string): Promise<{ bytes: Uint8Array; path: string } | null> => {
    const f = await tg("getFile", { file_id: fileId })
    const path = String((f.result as Record<string, unknown> | undefined)?.file_path || "")
    if (!path) return null
    const r = await fetch(`${TELEGRAM_API}/file/bot${token}/${path}`, { signal: AbortSignal.timeout(20000) })
    if (!r.ok) return null
    const bytes = new Uint8Array(await r.arrayBuffer())
    return bytes.byteLength > 6_000_000 ? null : { bytes, path }
  }

  const update = parseUpdate(await req.json().catch(() => null))
  if (update.kind === "other" || !update.fromId) return ok()

  // ------------------------------------------------------------ pairing
  if (update.kind === "message") {
    const cmd = parseCommand(update.text)
    if (cmd.command === "start" && isPairCode(cmd.arg)) {
      const since = new Date(Date.now() - 10 * 60_000).toISOString()
      const { count } = await svc
        .from("telegram_action_log")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", tenant)
        .eq("telegram_user_id", update.fromId)
        .eq("action", "pair_failed")
        .gte("created_at", since)
      if ((count || 0) >= PAIR_MAX_FAILURES) {
        await say(update.chatId, "Too many wrong codes. Wait 10 minutes, then make a new code in HighMast.")
        return ok()
      }
      const hash = await sha256Hex(`${tenant}:${cmd.arg}`)
      const { data: code } = await svc
        .from("telegram_pair_codes")
        .select("id, user_id, auth_user_id, expires_at, used_at")
        .eq("tenant_id", tenant)
        .eq("code_hash", hash)
        .is("used_at", null)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle()
      if (!code) {
        await log("pair_failed", { tgUser: update.fromId })
        await say(update.chatId, "That code is not valid or has expired. Make a new one in HighMast: My Space, Connect Telegram.")
        return ok()
      }
      await svc.from("telegram_pair_codes").update({ used_at: new Date().toISOString() }).eq("id", code.id)
      await svc.from("telegram_user_links").delete().eq("tenant_id", tenant).or(`telegram_user_id.eq.${update.fromId},user_id.eq.${code.user_id}`)
      await svc.from("telegram_user_links").insert({
        tenant_id: tenant,
        user_id: code.user_id,
        auth_user_id: code.auth_user_id,
        telegram_user_id: update.fromId,
        telegram_chat_id: update.chatId,
        telegram_username: update.username,
      })
      await log("pair", { userId: code.user_id, tgUser: update.fromId })
      await say(update.chatId, `Linked. ${HELP_TEXT}`)
      return ok()
    }
  }

  // ------------------------------------------------------------ linked member only
  const { data: link } = await svc
    .from("telegram_user_links")
    .select("user_id, auth_user_id")
    .eq("tenant_id", tenant)
    .eq("telegram_user_id", update.fromId)
    .maybeSingle()
  const { data: who } = link
    ? await svc.from("app_users").select("id, email, role, name, active, tenant_id").eq("id", link.user_id).maybeSingle()
    : { data: null }
  if (!link || !who || !who.active || who.tenant_id !== tenant) {
    await log("unlinked_refused", { tgUser: update.fromId })
    if (update.kind === "callback") await tg("answerCallbackQuery", { callback_query_id: update.callbackId, text: "This chat is not linked." })
    else await say(update.chatId, "This chat is not linked to HighMast. In HighMast open My Space, Connect Telegram, and send the /start code shown there.")
    return ok()
  }
  const me: Member = {
    appUserId: who.id,
    authUserId: link.auth_user_id,
    email: String(who.email).toLowerCase(),
    role: who.role,
    name: who.name || who.email,
    db: await memberDb(link.auth_user_id, String(who.email).toLowerCase(), "telegram"),
  }
  const mine = { userId: me.appUserId, tgUser: update.fromId }

  const ai = (feature: string, system: string, content: unknown, json = true) =>
    callTenantAi({ tenantId: tenant, appUserId: me.appUserId, feature, channel: "telegram", system, messages: [{ role: "user", content }], json })
  const aiProblem = (e: unknown) =>
    e instanceof AiNotConfigured || e instanceof AiCapReached ? e.message : "The AI did not answer. Try again, or do it in HighMast."

  try {
    if (update.kind === "callback") {
      await handleCallback()
    } else {
      await handleMessage()
    }
  } catch (e) {
    await log("error", mine, "", "", e instanceof Error ? e.message : String(e))
    if (update.kind === "callback") await tg("answerCallbackQuery", { callback_query_id: update.callbackId, text: "That did not work." })
    else await say(update.chatId, "Something went wrong. Nothing was changed. Try again in HighMast.")
  }
  return ok()

  // ------------------------------------------------------------ messages
  async function handleMessage() {
    const cmd = parseCommand(update.text)
    if (cmd.command === "start" || cmd.command === "help") return void (await say(update.chatId, HELP_TEXT))
    if (cmd.command === "unlink") {
      await svc.from("telegram_user_links").delete().eq("tenant_id", tenant).eq("telegram_user_id", update.fromId)
      return void (await say(update.chatId, "Unlinked. This chat can no longer use HighMast."))
    }
    if (cmd.command === "briefing") {
      const b = await loadBriefing(me.db, dubaiToday())
      await log("briefing", mine)
      return void (await say(update.chatId, briefingText(b, APP_URL())))
    }
    if (cmd.command === "approvals") return void (await listApprovals())

    if (update.photoFileId) return void (await receipt())

    let text = cmd.command ? cmd.arg : update.text
    if (update.voiceFileId) {
      const heard = await transcribe(update.voiceFileId)
      if (!heard) return
      text = heard
    }
    if (!text.trim()) return void (await say(update.chatId, HELP_TEXT))

    let intent
    try {
      intent = cmd.command === "quote" ? { intent: "quote" as const, client: "", text } : cmd.command === "note" ? { intent: "note" as const, client: "", text } : parseIntent((await ai("telegram_intent", INTENT_PROMPT, text)).text, text)
    } catch (e) {
      return void (await say(update.chatId, aiProblem(e)))
    }
    if (intent.intent === "quote") return void (await draftQuote(text))
    if (intent.intent === "note") return void (await meetingNote(intent.client, intent.text))
    await say(update.chatId, `${HELP_TEXT}\n\nFor questions, use the Copilot in HighMast: ${APP_URL()}`)
  }

  async function transcribe(fileId: string): Promise<string> {
    const p = await tenantProvider(tenant)
    const file = await download(fileId)
    const reqT = p && file ? buildTranscriptionRequest(p.provider, p.apiKey, new Blob([file.bytes as Uint8Array<ArrayBuffer>]), "voice.ogg", p.audio_model || undefined, p.base_url || undefined) : null
    if (!reqT) {
      await say(update.chatId, "Voice notes need an audio model (for example OpenAI) in Settings, AI and API keys. Send it as text for now.")
      return ""
    }
    const r = await fetch(reqT.url, { ...(reqT.init as RequestInit), signal: AbortSignal.timeout(60000) })
    const j = (await r.json().catch(() => ({}))) as { text?: string }
    if (!r.ok || !j.text) {
      await say(update.chatId, "I could not transcribe that voice note. Send it as text.")
      return ""
    }
    await say(update.chatId, `Heard: ${j.text.slice(0, 500)}`)
    return j.text
  }

  async function draftQuote(text: string) {
    let parsed
    try {
      parsed = parseQuoteDraft((await ai("telegram_quote", QUOTE_PROMPT, text)).text)
    } catch (e) {
      return void (await say(update.chatId, aiProblem(e)))
    }
    if (!parsed.ok || !parsed.draft) return void (await say(update.chatId, String(parsed.problem || "I could not read a quote from that.")))
    const { data: client } = await me.db.from("clients").select("id, company_name, account_id").ilike("company_name", `%${parsed.draft.client.replace(/[%_,()]/g, " ").trim()}%`).limit(1).maybeSingle()
    const draft = { ...parsed.draft, client: client?.company_name || parsed.draft.client }
    const id = crypto.randomUUID()
    const quoteId = `Q-${Date.now()}`
    const rows = quoteRows(draft, { id, quoteId, who: me.email, today: dubaiToday(), accountId: client?.account_id || null })
    const ins = await me.db.from("quotations").insert(rows.quotation)
    if (ins.error) return void (await say(update.chatId, `I could not save the draft: ${ins.error.message}`))
    const li = await me.db.from("line_items").insert(rows.lines)
    if (li.error) await say(update.chatId, `The draft was saved without its lines: ${li.error.message}`)
    await log("quote_draft", mine, "quotation", id)
    await say(update.chatId, quoteSummary(draft), quoteKeyboard(id, APP_URL()))
  }

  async function meetingNote(clientHint: string, note: string) {
    const name = clientHint.replace(/[%_,()]/g, " ").trim()
    const { data: client } = name
      ? await me.db.from("clients").select("id, company_name, account_id").ilike("company_name", `%${name}%`).limit(1).maybeSingle()
      : { data: null }
    if (!client?.account_id) {
      return void (await say(update.chatId, `Which client is this about? Send it again starting with the client name, for example: "/note ACME: met Sara, wants samples".`))
    }
    const { data: act, error } = await me.db
      .from("account_activities")
      .insert({ account_id: client.account_id, user_id: me.appUserId, user_email: me.email, kind: "meeting", body: `${note.slice(0, 3800)}\n(From Telegram)`, tenant_id: tenant })
      .select("id")
      .single()
    if (error || !act) return void (await say(update.chatId, `I could not add the note: ${error?.message || "not allowed"}`))
    await log("note", mine, "account_activity", act.id)
    await say(update.chatId, `Added to the ${client.company_name} timeline.`, noteKeyboard(act.id))
  }

  async function receipt() {
    const file = await download(update.photoFileId)
    if (!file) return void (await say(update.chatId, "I could not read that photo (6 MB at most)."))
    let b64 = ""
    for (let i = 0; i < file.bytes.length; i += 0x8000) b64 += String.fromCharCode(...file.bytes.subarray(i, i + 0x8000))
    b64 = btoa(b64)
    const type = /\.png$/i.test(file.path) ? "image/png" : "image/jpeg"
    let r
    try {
      r = parseReceipt((await ai("telegram_receipt", systemPrompt("receipt"), [{ type: "text", text: "Read this receipt." }, { type: "image", mediaType: type, base64: b64 }])).text)
    } catch (e) {
      return void (await say(update.chatId, aiProblem(e)))
    }
    if (!r || !r.total) return void (await say(update.chatId, "I could not read a total on that receipt. Add the claim in HighMast."))
    const p = {
      claim_date: r.date && r.date <= dubaiToday() ? r.date : dubaiToday(),
      category: "other",
      merchant: r.merchant,
      description: [update.caption, r.trn ? `TRN ${r.trn}${r.trnValid ? "" : " (check)"}` : "", ...r.warnings].filter(Boolean).join(". "),
      currency: r.currency || "AED",
      amount: String(r.total),
      vat_amount: String(r.vat || 0),
      fx_rate: "1",
      link_type: "overhead",
    }
    const saved = await me.db.rpc("rr_expense_claim_save", { p, p_submit: false })
    const claim = (Array.isArray(saved.data) ? saved.data[0] : saved.data) as Record<string, unknown> | null
    if (saved.error || !claim) return void (await say(update.chatId, `I could not start the claim: ${saved.error?.message || "not allowed"}`))
    // Keep the photo as the receipt, in the person's own folder.
    const path = `${tenant}/${claim.employee_id}/telegram-${claim.id}.${type === "image/png" ? "png" : "jpg"}`
    const up = await me.db.storage.from("expense-receipts").upload(path, file.bytes, { contentType: type, upsert: true })
    if (!up.error) {
      await me.db.rpc("rr_expense_claim_save", { p: { ...p, id: claim.id, receipt_path: path, receipt_name: "Telegram photo" }, p_submit: false })
    }
    await log("claim_draft", mine, "expense_claim", String(claim.id))
    await say(
      update.chatId,
      `Draft expense claim ${claim.claim_number}: ${r.merchant || "receipt"}, ${p.currency} ${r.total} (VAT ${r.vat || 0}).${r.warnings.length ? `\nCheck: ${r.warnings.join(" ")}` : ""}\nNot submitted yet.`,
      claimKeyboard(String(claim.id), APP_URL()),
    )
  }

  async function listApprovals() {
    if (!MANAGERS.has(me.role)) return void (await say(update.chatId, "Approvals are for managers and admins."))
    const [leave, claims, quotes] = await Promise.all([
      me.db.from("hr_leave_requests").select("id, leave_type, starts_on, ends_on, days, hr_employees(full_name)").eq("status", "pending").limit(10),
      me.db.from("expense_claims").select("id, claim_number, merchant, amount, currency, employee_id").eq("status", "submitted").limit(10),
      me.db.from("approval_requests").select("id, object_type, summary, amount_aed, requested_by").eq("status", "pending").eq("object_type", "quotation").limit(10),
    ])
    let shown = 0
    for (const l of (leave.data || []) as Record<string, unknown>[]) {
      const emp = l.hr_employees as { full_name?: string } | null
      await say(update.chatId, `Leave: ${emp?.full_name || "Employee"}, ${l.leave_type}, ${l.starts_on} to ${l.ends_on} (${l.days} days)`, approvalKeyboard("leave", String(l.id)))
      shown++
    }
    for (const c of (claims.data || []) as Record<string, unknown>[]) {
      await say(update.chatId, `Expense claim ${c.claim_number}: ${c.merchant || ""} ${c.currency} ${c.amount}`, approvalKeyboard("claim", String(c.id)))
      shown++
    }
    for (const q of (quotes.data || []) as Record<string, unknown>[]) {
      if (q.requested_by === me.appUserId) continue
      await say(update.chatId, `Quote approval: ${q.summary || ""} (AED ${q.amount_aed || 0})`, approvalKeyboard("quote", String(q.id)))
      shown++
    }
    if (!shown) await say(update.chatId, "Nothing is waiting on you.")
  }

  // ------------------------------------------------------------ buttons
  async function handleCallback() {
    const cb = decodeCallback(update.callbackData)
    const answer = (text: string) => tg("answerCallbackQuery", { callback_query_id: update.callbackId, text: text.slice(0, 190) })
    if (!cb) return void (await answer("Unknown button."))

    if (cb.action === "qsend") {
      const { data: q } = await me.db.from("quotations").select("id, quote_id, reference_number, client, date, currency, notes, status").eq("id", cb.id).maybeSingle()
      if (!q) return void (await answer("Quote not found or not yours."))
      const { data: lines } = await me.db.from("line_items").select("description, qty, unit_price, amount, vat_amount, line_total").eq("doc_type", "Quote").eq("reference", q.quote_id).order("line_no")
      const ls = (lines || []) as Record<string, number | string>[]
      const total = (k: string) => ls.reduce((s, l) => s + Number(l[k] || 0), 0)
      const { data: t } = await svc.from("tenants").select("name").eq("id", tenant).maybeSingle()
      const pdf = await buildQuotePdf({
        company: String(t?.name || "HighMast"),
        number: q.reference_number || q.quote_id,
        date: String(q.date || dubaiToday()),
        client: q.client,
        currency: q.currency || "AED",
        lines: ls.map((l) => ({ description: String(l.description), qty: Number(l.qty), unit_price: Number(l.unit_price), line_total: Number(l.amount) })),
        subtotal: total("amount"),
        vat: total("vat_amount"),
        total: total("line_total"),
        notes: q.notes || "",
      })
      const form = new FormData()
      form.append("chat_id", String(update.chatId))
      form.append("caption", `Quote ${q.reference_number || q.quote_id} for ${q.client} (draft). Forward it yourself when ready; HighMast has not sent anything to the client.`)
      form.append("document", new Blob([pdf as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), `Quotation-${q.reference_number || q.quote_id}-draft.pdf`)
      await fetch(`${TELEGRAM_API}/bot${token}/sendDocument`, { method: "POST", body: form, signal: AbortSignal.timeout(30000) })
      await log("quote_pdf", mine, "quotation", q.id)
      return void (await answer("PDF sent to this chat."))
    }

    if (cb.action === "qcancel") {
      const { data, error } = await me.db.from("quotations").update({ deleted_at: new Date().toISOString(), updated_by: me.email }).eq("id", cb.id).eq("status", "Draft").is("deleted_at", null).select("id")
      if (error || !data?.length) return void (await answer("Only your own draft can be cancelled."))
      await log("quote_cancel", mine, "quotation", cb.id)
      await say(update.chatId, "Draft cancelled (archived; restore it in HighMast if needed).")
      return void (await answer("Cancelled."))
    }

    if (cb.action === "csubmit") {
      const { data: c } = await me.db.from("expense_claims").select("*").eq("id", cb.id).maybeSingle()
      if (!c) return void (await answer("Claim not found."))
      const p = {
        id: c.id, claim_date: c.claim_date, category: c.category, merchant: c.merchant, description: c.description, currency: c.currency,
        amount: String(c.amount), vat_amount: String(c.vat_amount), fx_rate: String(c.fx_rate), link_type: c.link_type,
        deal_kind: c.deal_kind || "", deal_id: c.deal_id || "", project_id: c.project_id || "", quote_ref: c.quote_ref || "",
        receipt_path: c.receipt_path || "", receipt_name: c.receipt_name || "",
      }
      const res = await me.db.rpc("rr_expense_claim_save", { p, p_submit: true })
      if (res.error) return void (await answer(res.error.message))
      await log("claim_submit", mine, "expense_claim", cb.id)
      await say(update.chatId, `Claim ${c.claim_number} submitted for approval.`)
      return void (await answer("Submitted."))
    }

    if (cb.action === "task") {
      const { data: act } = await me.db.from("account_activities").select("id, account_id, body, accounts(name)").eq("id", cb.id).maybeSingle()
      if (!act) return void (await answer("Note not found."))
      const acc = act.accounts as { name?: string } | null
      const { error } = await me.db.from("hm_tasks").insert({
        tenant_id: tenant,
        user_id: me.appUserId,
        title: `Follow up with ${acc?.name || "client"}: ${String(act.body).split("\n")[0].slice(0, 200)}`,
        due_on: addDaysIso(dubaiToday(), 3),
        account_id: act.account_id,
        source: "telegram",
      })
      if (error) return void (await answer(error.message))
      await log("task", mine, "account_activity", cb.id)
      return void (await answer("Follow-up task added for 3 days from now (Approvals and tasks)."))
    }

    if (cb.action === "approve" || cb.action === "reject") {
      if (!MANAGERS.has(me.role)) return void (await answer("Only managers and admins can decide."))
      const decision = cb.action === "approve" ? "approve" : "reject"
      const note = "Decided on Telegram"
      let error: { message: string } | null = null
      if (cb.kind === "leave") {
        ;({ error } = await me.db.rpc("rr_hr_leave_decide", { p_id: cb.id, p_decision: decision, p_note: note }))
      } else if (cb.kind === "claim") {
        ;({ error } = await me.db.rpc("rr_expense_claim_decide", { p_id: cb.id, p_decision: decision, p_note: note }))
      } else {
        const { data: row } = await me.db.from("approval_requests").select("id, status, requested_by, object_type").eq("id", cb.id).maybeSingle()
        if (!row || row.status !== "pending" || row.object_type !== "quotation") return void (await answer("This request is no longer pending."))
        if (row.requested_by === me.appUserId) return void (await answer("You cannot approve your own request."))
        ;({ error } = await me.db
          .from("approval_requests")
          .update({ status: decision === "approve" ? "approved" : "rejected", decided_by: me.appUserId, decision_note: note, decided_at: new Date().toISOString() })
          .eq("id", cb.id)
          .eq("status", "pending"))
      }
      if (error) {
        const twoStep = /aal2|two.step|42501/i.test(error.message)
        return void (await answer(twoStep ? "This needs two step sign in. Open HighMast to decide." : error.message))
      }
      await log(cb.action, mine, cb.kind || "", cb.id)
      await say(update.chatId, `${cb.action === "approve" ? "Approved" : "Rejected"} by ${me.name} at ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC.`)
      return void (await answer(cb.action === "approve" ? "Approved." : "Rejected."))
    }
    await answer("Unknown button.")
  }
}, { secrets: ["HM_SECRET_BOX_KEY", "MCP_JWT_SECRET"] }))
