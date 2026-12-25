/**
 * Phase 4D: Telegram command bot rules, shared by the app and the
 * telegram-webhook Edge Function (bundled).
 *
 * The bot only ever makes drafts or asks for a click. Every change (send a
 * PDF, submit a claim, approve leave) needs the linked person to press a button.
 */
import { lineMoney, moneyOrZero, sum, toDecimalOrZero, toNumber, type Money } from '../money/index'
import { safeEqual } from './secretBox'

export const TELEGRAM_API = 'https://api.telegram.org'
export const PAIR_CODE_MINUTES = 10
export const PAIR_MAX_FAILURES = 5

/** Telegram sends the secret we registered in X-Telegram-Bot-Api-Secret-Token. */
export function verifyTelegramSecret(header: string | null | undefined, expected: string): boolean {
  if (!expected || !header) return false
  return safeEqual(header, expected)
}

/** Bot tokens look like 123456789:AA... */
export function isBotTokenShape(token: string): boolean {
  return /^\d{6,12}:[A-Za-z0-9_-]{30,64}$/.test(token.trim())
}

export function isPairCode(v: string): boolean {
  return /^\d{6}$/.test(v.trim())
}

export type TgUpdate = {
  kind: 'message' | 'callback' | 'other'
  updateId: number
  chatId: number
  fromId: number
  username: string
  text: string
  voiceFileId: string
  photoFileId: string
  caption: string
  callbackId: string
  callbackData: string
  messageId: number
}

type Obj = Record<string, unknown>
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const s = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Reads the parts of a Telegram update the bot uses. Groups and channels are ignored (private chats only). */
export function parseUpdate(body: unknown): TgUpdate {
  const u = o(body)
  const base: TgUpdate = { kind: 'other', updateId: n(u.update_id), chatId: 0, fromId: 0, username: '', text: '', voiceFileId: '', photoFileId: '', caption: '', callbackId: '', callbackData: '', messageId: 0 }
  const cb = o(u.callback_query)
  if (cb.id) {
    const msg = o(cb.message)
    const chat = o(msg.chat)
    if (s(chat.type) && s(chat.type) !== 'private') return base
    return { ...base, kind: 'callback', chatId: n(chat.id), fromId: n(o(cb.from).id), username: s(o(cb.from).username), callbackId: s(cb.id), callbackData: s(cb.data), messageId: n(msg.message_id) }
  }
  const m = o(u.message)
  if (!m.message_id) return base
  const chat = o(m.chat)
  if (s(chat.type) !== 'private') return base
  const photos = Array.isArray(m.photo) ? (m.photo as Obj[]) : []
  const biggest = photos.length ? photos[photos.length - 1] : null
  return {
    ...base,
    kind: 'message',
    chatId: n(chat.id),
    fromId: n(o(m.from).id),
    username: s(o(m.from).username),
    text: s(m.text).slice(0, 4000),
    voiceFileId: s(o(m.voice).file_id) || s(o(m.audio).file_id),
    photoFileId: biggest ? s(biggest.file_id) : s(o(m.document).mime_type).startsWith('image/') ? s(o(m.document).file_id) : '',
    caption: s(m.caption).slice(0, 1000),
    messageId: n(m.message_id),
  }
}

export type TgCommand = { command: string; arg: string }

/** "/start 123456" becomes { command: 'start', arg: '123456' }. Plain text has command ''. */
export function parseCommand(text: string): TgCommand {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!m) return { command: '', arg: text.trim() }
  return { command: m[1].toLowerCase(), arg: (m[2] || '').trim() }
}

export const CALLBACK_ACTIONS = ['qsend', 'qcancel', 'csubmit', 'task', 'approve', 'reject'] as const
export type CallbackAction = (typeof CALLBACK_ACTIONS)[number]
export const APPROVAL_KINDS = ['leave', 'claim', 'quote'] as const
export type ApprovalKind = (typeof APPROVAL_KINDS)[number]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Button data, at most 64 bytes: "<action>:<id>" or "<action>:<kind>:<id>". */
export function encodeCallback(action: CallbackAction, id: string, kind?: ApprovalKind): string {
  const out = kind ? `${action}:${kind}:${id}` : `${action}:${id}`
  if (out.length > 64) throw new Error('Callback data too long')
  return out
}

export function decodeCallback(data: string): { action: CallbackAction; id: string; kind?: ApprovalKind } | null {
  const parts = data.split(':')
  const action = parts[0] as CallbackAction
  if (!(CALLBACK_ACTIONS as readonly string[]).includes(action)) return null
  if (action === 'approve' || action === 'reject') {
    const kind = parts[1] as ApprovalKind
    if (!(APPROVAL_KINDS as readonly string[]).includes(kind) || !UUID.test(parts[2] || '')) return null
    return { action, kind, id: parts[2] }
  }
  return UUID.test(parts[1] || '') ? { action, id: parts[1] } : null
}

type Button = { text: string; callback_data?: string; url?: string }
export type Keyboard = { inline_keyboard: Button[][] }

const link = (appUrl: string, path: string): Button | null => (/^https:\/\//.test(appUrl) ? { text: 'Open in HighMast', url: `${appUrl.replace(/\/$/, '')}${path}` } : null)

export function quoteKeyboard(quoteId: string, appUrl: string): Keyboard {
  const open = link(appUrl, `/document/quotation/${quoteId}`)
  return {
    inline_keyboard: [
      [{ text: 'Confirm and send PDF', callback_data: encodeCallback('qsend', quoteId) }],
      [...(open ? [open] : []), { text: 'Cancel draft', callback_data: encodeCallback('qcancel', quoteId) }],
    ],
  }
}

export function claimKeyboard(claimId: string, appUrl: string): Keyboard {
  const open = link(appUrl, '/my-space?tab=claims')
  return { inline_keyboard: [[{ text: 'Submit for approval', callback_data: encodeCallback('csubmit', claimId) }, ...(open ? [{ ...open, text: 'Edit in HighMast' }] : [])]] }
}

export function noteKeyboard(activityId: string): Keyboard {
  return { inline_keyboard: [[{ text: 'Create follow-up task', callback_data: encodeCallback('task', activityId) }]] }
}

export function approvalKeyboard(kind: ApprovalKind, id: string): Keyboard {
  return { inline_keyboard: [[{ text: 'Approve', callback_data: encodeCallback('approve', id, kind) }, { text: 'Reject', callback_data: encodeCallback('reject', id, kind) }]] }
}

export type QuoteDraftLine = { description: string; qty: number; unit_price: number }
export type QuoteDraft = { client: string; currency: string; vatRate: number; lines: QuoteDraftLine[]; notes: string }

function jsonFrom(text: string): Obj | null {
  const m = /\{[\s\S]*\}/.exec(text)
  if (!m) return null
  try {
    return o(JSON.parse(m[0]))
  } catch {
    return null
  }
}

/** The AI's quote JSON, checked. Returns a plain-words problem instead of a draft when something is missing. */
export function parseQuoteDraft(aiText: string): { ok: true; draft: QuoteDraft } | { ok: false; problem: string } {
  const j = jsonFrom(aiText)
  if (!j) return { ok: false, problem: 'I could not read a quote from that. Try: "Quote ACME 50 polo shirts at 35 AED".' }
  const client = s(j.client).trim().slice(0, 200)
  if (!client) return { ok: false, problem: 'Which client is the quote for?' }
  const currency = (s(j.currency) || 'AED').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, problem: 'The currency must be a 3-letter code such as AED.' }
  const vatRaw = Number(j.vat_rate ?? 0.05)
  const vatRate = vatRaw > 1 ? vatRaw / 100 : vatRaw
  if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 0.3) return { ok: false, problem: 'The VAT rate looks wrong.' }
  const lines: QuoteDraftLine[] = []
  for (const l of Array.isArray(j.lines) ? (j.lines as unknown[]) : []) {
    const r = o(l)
    const description = s(r.description).trim().slice(0, 500)
    const qty = Number(r.qty ?? r.quantity)
    const unit = Number(r.unit_price ?? r.price)
    if (!description || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unit) || unit < 0) continue
    lines.push({ description, qty, unit_price: unit })
  }
  if (!lines.length) return { ok: false, problem: 'What items, quantities and prices should the quote have?' }
  return { ok: true, draft: { client, currency, vatRate, lines: lines.slice(0, 50), notes: s(j.notes).trim().slice(0, 1000) } }
}

export type QuoteTotals = { subtotal: Money; vat: Money; total: Money }

export function quoteTotals(d: QuoteDraft): QuoteTotals {
  const parts = d.lines.map((l) => lineMoney(toDecimalOrZero(l.qty), toDecimalOrZero(l.unit_price), toDecimalOrZero(d.vatRate), d.currency))
  return {
    subtotal: sum(parts.map((p) => p.amount), d.currency),
    vat: sum(parts.map((p) => p.vat), d.currency),
    total: sum(parts.map((p) => p.total), d.currency),
  }
}

/** The quotation row and its lines, as the app's own Draft quotes are stored. */
export function quoteRows(d: QuoteDraft, opts: { id: string; quoteId: string; who: string; today: string; accountId?: string | null }) {
  const t = quoteTotals(d)
  const quotation = {
    id: opts.id,
    client: d.client,
    account_id: opts.accountId || null,
    vertical: 'RR Threads',
    division_code: '01',
    description: d.lines.map((l) => l.description).join(', ').slice(0, 300),
    notes: [d.notes, 'Drafted from Telegram.'].filter(Boolean).join('\n'),
    date: opts.today,
    amount: toNumber(t.total),
    status: 'Draft',
    reference_number: '',
    base_reference: '',
    revision: 0,
    quote_id: opts.quoteId,
    created_by: opts.who,
    updated_by: opts.who,
    currency: d.currency,
    quotation_currency: d.currency,
    fx_rate: 1,
  }
  const lines = d.lines.map((l, i) => {
    const m = lineMoney(toDecimalOrZero(l.qty), toDecimalOrZero(l.unit_price), toDecimalOrZero(d.vatRate), d.currency)
    return {
      doc_type: 'Quote',
      reference: opts.quoteId,
      line_no: i + 1,
      description: l.description,
      qty: l.qty,
      unit_price: l.unit_price,
      unit_cost: 0,
      vat_rate: d.vatRate,
      amount: toNumber(m.amount),
      vat_amount: toNumber(m.vat),
      line_total: toNumber(m.total),
      remarks: '',
    }
  })
  return { quotation, lines, totals: t }
}

const fmt = (m: Money) => `${m.currency} ${toNumber(m).toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function quoteSummary(d: QuoteDraft): string {
  const t = quoteTotals(d)
  const rows = d.lines.map((l) => `- ${l.qty} x ${l.description} at ${fmt(moneyOrZero(l.unit_price, d.currency))}`)
  return [`Draft quote for ${d.client}`, ...rows, `Subtotal ${fmt(t.subtotal)}`, `VAT ${fmt(t.vat)}`, `Total ${fmt(t.total)}`, '', 'Nothing has been sent to the client.'].join('\n')
}

export type TgIntent = { intent: 'quote' | 'note' | 'question'; client: string; text: string }

/** The AI's intent JSON: is this a quote request, a meeting note or a question? */
export function parseIntent(aiText: string, fallback: string): TgIntent {
  const j = jsonFrom(aiText)
  const intent = s(j?.intent)
  return {
    intent: intent === 'quote' || intent === 'note' ? intent : 'question',
    client: s(j?.client).trim().slice(0, 200),
    text: (s(j?.text).trim() || fallback).slice(0, 4000),
  }
}

export const INTENT_PROMPT =
  'Classify the message from a sales person. Reply with JSON only: {"intent":"quote"|"note"|"question","client":"<client name or empty>","text":"<the note or question, cleaned up>"}. ' +
  '"quote" means they want a price quote drafted. "note" means it is a meeting or call note about a client. Anything else is "question".'

export const QUOTE_PROMPT =
  'Turn the request into a draft quote. Reply with JSON only: {"client":"","currency":"AED","vat_rate":0.05,"lines":[{"description":"","qty":1,"unit_price":0}],"notes":""}. ' +
  'Use only numbers the user gave; never invent prices. If a price is missing, leave that line out.'

export const HELP_TEXT = [
  'HighMast bot. Everything here is a draft until you press a button.',
  '',
  'Send a quote request (text or voice), for example: "Quote ACME 50 polo shirts at 35 AED".',
  'Send a meeting note (text or voice) to add it to the client timeline.',
  'Send a receipt photo to start an expense claim.',
  '/briefing for your morning briefing.',
  '/approvals for leave, expense claims and quotes waiting on you (managers).',
  '/unlink to disconnect this chat.',
].join('\n')
