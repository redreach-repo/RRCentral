/**
 * Phase 4C: WhatsApp Business Cloud API rules, shared by the app and the
 * whatsapp-webhook / whatsapp-cloud-send Edge Functions (bundled).
 *
 * Nothing here sends a message. Sending always needs a person to press Send.
 */
import { hmacSha256Hex, safeEqual } from './secretBox'

export const WA_STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed'] as const
export type WaStatus = (typeof WA_STATUSES)[number]
export type WaDirection = 'inbound' | 'outbound'
export const WA_MAX_TEXT = 4096
/** Free-form replies are allowed for 24 hours after the client's last message. */
export const WA_SERVICE_WINDOW_HOURS = 24

const RANK: Record<WaStatus, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 }

/** Status ticks arrive out of order: never move a message backwards (read stays read). */
export function nextStatus(current: WaStatus, incoming: WaStatus): WaStatus {
  if (current === 'failed') return 'failed'
  if (incoming === 'failed') return current === 'read' || current === 'delivered' ? current : 'failed'
  return RANK[incoming] > RANK[current] ? incoming : current
}

export function isWaStatus(v: unknown): v is WaStatus {
  return typeof v === 'string' && (WA_STATUSES as readonly string[]).includes(v)
}

/** Digits only, with the country code. 050 123 4567 becomes 971501234567. */
export function toWaNumber(raw: string, countryCode = '971'): string {
  let d = String(raw || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.startsWith('00')) d = d.slice(2)
  const cc = String(countryCode || '971').replace(/\D/g, '') || '971'
  if (d.startsWith(cc) && d.length >= cc.length + 7) return d
  if (d.startsWith('0')) d = d.slice(1)
  if (d.length <= 9) return cc + d
  return d
}

/** Checks Meta's X-Hub-Signature-256 header (sha256=<hex>) against the raw body. */
export async function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null | undefined): Promise<boolean> {
  if (!appSecret || !header) return false
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim())
  if (!m) return false
  const expected = await hmacSha256Hex(appSecret, rawBody)
  return safeEqual(expected, m[1].toLowerCase())
}

/** Meta's GET verification: returns the challenge to echo, or null to refuse. */
export function verifyChallenge(params: URLSearchParams, verifyToken: string): string | null {
  if (!verifyToken) return null
  if (params.get('hub.mode') !== 'subscribe') return null
  const token = params.get('hub.verify_token') || ''
  const challenge = params.get('hub.challenge') || ''
  if (!challenge || !safeEqual(token, verifyToken)) return null
  return challenge
}

export type WaInbound = {
  waMessageId: string
  from: string
  /** WhatsApp business scoped user ID (BSUID), when Meta sends one. */
  fromUserId: string
  name: string
  phoneNumberId: string
  type: string
  text: string
  mediaId: string
  timestamp: string
}
export type WaStatusTick = { waMessageId: string; status: WaStatus; recipient: string; timestamp: string; error: string; errorCode: number; phoneNumberId: string }

/** A message the business sent from the WhatsApp Business app on the phone (Coexistence). */
export type WaEcho = {
  phoneNumberId: string
  waMessageId: string
  kind: 'message' | 'edit' | 'revoke'
  /** For edit and revoke: the message that was changed. */
  originalMessageId: string
  from: string
  to: string
  toUserId: string
  type: string
  text: string
  mediaId: string
  timestamp: string
}

/** One contact from the phone app's address book (smb_app_state_sync). */
export type WaContactSync = {
  phoneNumberId: string
  phoneNumber: string
  userId: string
  fullName: string
  firstName: string
  username: string
  removed: boolean
  timestamp: string
}

export type WaHistoryMessage = {
  waMessageId: string
  direction: WaDirection
  contactPhone: string
  contactUserId: string
  type: string
  text: string
  mediaId: string
  status: WaStatus
  timestamp: string
}
/** One chunk of the phone app's chat history (field "history"). */
export type WaHistoryChunk = {
  phoneNumberId: string
  displayPhone: string
  phase: string
  chunkOrder: number
  /** 0 to 100; 100 means the history is complete. -1 when Meta did not say. */
  progress: number
  /** The business declined to share history (error 2593109). */
  declined: boolean
  messages: WaHistoryMessage[]
}

/** account_update: the business disconnected or was offboarded. Routed by WABA id. */
export type WaAccountUpdate = {
  wabaId: string
  event: string
  ownerBusinessId: string
  reason: string
  initiatedBy: string
}

export type WaWebhookEvents = {
  messages: WaInbound[]
  statuses: WaStatusTick[]
  echoes: WaEcho[]
  contacts: WaContactSync[]
  history: WaHistoryChunk[]
  accountUpdates: WaAccountUpdate[]
  /** Change level errors Meta reports, e.g. 131060 on some first contacts of a Coexistence number. */
  errors: { phoneNumberId: string; code: number; title: string }[]
}

/** Meta error code for "the business declined to share chat history". */
export const WA_HISTORY_DECLINED = 2593109
/** Expected on some first contact cases of Coexistence numbers; log quietly. */
export const WA_COEX_FIRST_CONTACT = 131060

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : fallback
}
const digits = (v: unknown): string => str(v).replace(/\D/g, '')

function isoFromUnix(ts: string): string {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString()
}

/** The text and media id of a message object of any type (text, image, button, interactive, ...). */
function contentOf(mm: Obj): { type: string; text: string; mediaId: string } {
  const type = str(mm.type) || 'unknown'
  const media = obj(mm[type])
  const text =
    type === 'text'
      ? str(obj(mm.text).body)
      : type === 'button'
        ? str(obj(mm.button).text)
        : type === 'interactive'
          ? str(obj(obj(mm.interactive).button_reply).title) || str(obj(obj(mm.interactive).list_reply).title)
          : type === 'media_placeholder'
            ? ''
            : str(media.caption)
  return { type, text: text.slice(0, WA_MAX_TEXT), mediaId: str(media.id) }
}

const HISTORY_STATUS: Record<string, WaStatus> = {
  READ: 'read',
  PLAYED: 'read',
  DELIVERED: 'delivered',
  SENT: 'sent',
  ERROR: 'failed',
  PENDING: 'queued',
}
/** Maps a history message's history_context.status to our status. */
export function historyStatus(raw: string): WaStatus {
  return HISTORY_STATUS[String(raw || '').toUpperCase()] || 'delivered'
}

const errorsOf = (v: unknown) =>
  arr(v).map((e) => ({ code: num(obj(e).code), title: str(obj(e).title) || str(obj(e).message) }))

/**
 * Every event in a Meta webhook body, typed, with the business number it
 * belongs to (metadata.phone_number_id) or, for account_update, the WABA id.
 * Fields: messages, smb_message_echoes, smb_app_state_sync, history, account_update.
 * Unknown shapes are ignored; nothing here trusts a tenant id.
 */
export function parseWebhookEvents(body: unknown): WaWebhookEvents {
  const out: WaWebhookEvents = { messages: [], statuses: [], echoes: [], contacts: [], history: [], accountUpdates: [], errors: [] }
  for (const entry of arr(obj(body).entry)) {
    const entryId = str(obj(entry).id)
    for (const change of arr(obj(entry).changes)) {
      const field = str(obj(change).field) || 'messages'
      const value = obj(obj(change).value)
      const meta = obj(value.metadata)
      const phoneNumberId = str(meta.phone_number_id)
      const displayPhone = digits(meta.display_phone_number)

      for (const e of errorsOf(value.errors)) out.errors.push({ phoneNumberId, ...e })

      if (field === 'messages') {
        const names = new Map<string, string>()
        for (const c of arr(value.contacts)) {
          const cc = obj(c)
          const name = str(obj(cc.profile).name)
          if (str(cc.wa_id)) names.set(str(cc.wa_id), name)
          if (str(cc.user_id)) names.set(str(cc.user_id), name)
        }
        for (const m of arr(value.messages)) {
          const mm = obj(m)
          const c = contentOf(mm)
          const from = str(mm.from)
          const fromUserId = str(mm.from_user_id)
          out.messages.push({
            waMessageId: str(mm.id),
            from,
            fromUserId,
            name: names.get(from) || names.get(fromUserId) || '',
            phoneNumberId,
            type: c.type,
            text: c.text,
            mediaId: c.mediaId,
            timestamp: isoFromUnix(str(mm.timestamp)),
          })
        }
        for (const s of arr(value.statuses)) {
          const ss = obj(s)
          const st = str(ss.status)
          if (!isWaStatus(st)) continue
          const err = obj(arr(ss.errors)[0])
          out.statuses.push({
            waMessageId: str(ss.id),
            status: st,
            recipient: str(ss.recipient_id),
            timestamp: isoFromUnix(str(ss.timestamp)),
            error: str(err.title) || str(err.message),
            errorCode: num(err.code),
            phoneNumberId,
          })
        }
      } else if (field === 'smb_message_echoes') {
        for (const m of arr(value.message_echoes)) {
          const mm = obj(m)
          const type = str(mm.type) || 'unknown'
          const base = {
            phoneNumberId,
            waMessageId: str(mm.id),
            from: digits(mm.from),
            to: digits(mm.to),
            toUserId: str(mm.to_user_id),
            timestamp: isoFromUnix(str(mm.timestamp)),
          }
          if (type === 'revoke') {
            out.echoes.push({ ...base, kind: 'revoke', originalMessageId: str(obj(mm.revoke).original_message_id), type, text: '', mediaId: '' })
          } else if (type === 'edit') {
            const edit = obj(mm.edit)
            // The new content sits inside edit (edit.message) or beside it, depending on the payload version.
            const inner = Object.keys(obj(edit.message)).length ? obj(edit.message) : { ...mm, ...edit, type: str(edit.type) || 'text' }
            const c = contentOf(inner)
            out.echoes.push({ ...base, kind: 'edit', originalMessageId: str(edit.original_message_id), type: c.type, text: c.text, mediaId: c.mediaId })
          } else {
            const c = contentOf(mm)
            out.echoes.push({ ...base, kind: 'message', originalMessageId: '', type: c.type, text: c.text, mediaId: c.mediaId })
          }
        }
      } else if (field === 'smb_app_state_sync') {
        for (const s of arr(value.state_sync)) {
          const ss = obj(s)
          if (str(ss.type) && str(ss.type) !== 'contact') continue
          const c = obj(ss.contact)
          const phoneNumber = digits(c.phone_number)
          const userId = str(c.user_id)
          if (!phoneNumber && !userId) continue
          out.contacts.push({
            phoneNumberId,
            phoneNumber,
            userId,
            fullName: str(c.full_name).slice(0, 200),
            firstName: str(c.first_name).slice(0, 200),
            username: str(c.username).slice(0, 200),
            removed: str(ss.action) === 'remove',
            timestamp: isoFromUnix(str(obj(ss.metadata).timestamp)),
          })
        }
      } else if (field === 'history') {
        for (const h of arr(value.history)) {
          const hh = obj(h)
          const hmeta = obj(hh.metadata)
          const chunkDisplay = digits(hmeta.display_phone_number) || displayPhone
          const declined = errorsOf(hh.errors).some((e) => e.code === WA_HISTORY_DECLINED)
          const messages: WaHistoryMessage[] = []
          for (const t of arr(hh.threads)) {
            const tt = obj(t)
            const ctx = obj(tt.context)
            const threadPhone = digits(ctx.wa_id) || digits(tt.id)
            const threadUser = str(ctx.user_id)
            for (const m of arr(tt.messages)) {
              const mm = obj(m)
              const from = digits(mm.from)
              const outbound = Boolean(from) && Boolean(chunkDisplay) && from === chunkDisplay
              const c = contentOf(mm)
              messages.push({
                waMessageId: str(mm.id),
                direction: outbound ? 'outbound' : 'inbound',
                contactPhone: threadPhone || (outbound ? '' : from),
                contactUserId: threadUser || (outbound ? '' : str(mm.from_user_id)),
                type: c.type,
                text: c.text,
                mediaId: c.mediaId,
                status: historyStatus(str(obj(mm.history_context).status)),
                timestamp: isoFromUnix(str(mm.timestamp)),
              })
            }
          }
          out.history.push({
            phoneNumberId,
            displayPhone: chunkDisplay,
            phase: str(hmeta.phase),
            chunkOrder: num(hmeta.chunk_order),
            progress: hmeta.progress === undefined ? -1 : Math.max(0, Math.min(100, num(hmeta.progress))),
            declined,
            messages: messages.filter((m) => m.waMessageId && (m.contactPhone || m.contactUserId)),
          })
        }
        if (!arr(value.history).length && errorsOf(value.errors).some((e) => e.code === WA_HISTORY_DECLINED)) {
          out.history.push({ phoneNumberId, displayPhone, phase: '', chunkOrder: 0, progress: -1, declined: true, messages: [] })
        }
      } else if (field === 'account_update') {
        const waba = obj(value.waba_info)
        const disc = obj(value.disconnection_info)
        out.accountUpdates.push({
          wabaId: str(waba.waba_id) || entryId,
          event: str(value.event),
          ownerBusinessId: str(waba.owner_business_id),
          reason: str(disc.reason),
          initiatedBy: str(disc.initiated_by),
        })
      }
    }
  }
  out.messages = out.messages.filter((m) => m.waMessageId && (m.from || m.fromUserId))
  out.statuses = out.statuses.filter((s) => s.waMessageId)
  out.echoes = out.echoes.filter((e) => e.waMessageId || e.originalMessageId)
  return out
}

/** account_update events that end the connection (the number keeps its conversations). */
export function isDisconnectEvent(event: string): boolean {
  return ['PARTNER_REMOVED', 'ACCOUNT_OFFBOARDED', 'ACCOUNT_DELETED'].includes(String(event || '').toUpperCase())
}

/** Pulls inbound messages and status ticks out of a Meta webhook body. Unknown shapes are ignored. */
export function parseWebhook(body: unknown): { messages: WaInbound[]; statuses: WaStatusTick[] } {
  const { messages, statuses } = parseWebhookEvents(body)
  return { messages, statuses }
}

/** Digits only, 5 to 30: the shape of every Meta id we accept (phone number id, WABA id, business id). */
export function isMetaId(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9]{5,30}$/.test(v)
}

/** Embedded Signup session info message (window "message" event from facebook.com). */
export type WaSignupEvent =
  | { event: 'FINISH' | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' | 'FINISH_ONLY_WABA'; phoneNumberId: string; wabaId: string; businessId: string; wabaIds: string[] }
  | { event: 'CANCEL'; currentStep: string }
  | { event: 'ERROR'; errorMessage: string; errorCode: string; sessionId: string; timestamp: string }

/** Only these exact origins may post Embedded Signup messages. */
export const META_SIGNUP_ORIGINS = ['https://www.facebook.com', 'https://web.facebook.com'] as const

/** Reads an Embedded Signup window message. Returns null for anything that is not one, or comes from another origin. */
export function parseSignupMessage(origin: string, data: unknown): WaSignupEvent | null {
  if (!(META_SIGNUP_ORIGINS as readonly string[]).includes(origin)) return null
  let d: unknown = data
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d)
    } catch {
      return null
    }
  }
  const o = obj(d)
  if (o.type !== 'WA_EMBEDDED_SIGNUP') return null
  const ev = str(o.event)
  const dd = obj(o.data)
  if (ev === 'CANCEL') return { event: 'CANCEL', currentStep: str(dd.current_step) }
  if (ev === 'ERROR') {
    return { event: 'ERROR', errorMessage: str(dd.error_message).slice(0, 300), errorCode: str(dd.error_code), sessionId: str(dd.session_id), timestamp: str(dd.timestamp) }
  }
  if (ev === 'FINISH' || ev === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' || ev === 'FINISH_ONLY_WABA') {
    const wabaIds = arr(dd.waba_ids).map(str).filter((x) => /^[0-9]{5,30}$/.test(x))
    return { event: ev, phoneNumberId: str(dd.phone_number_id), wabaId: str(dd.waba_id) || wabaIds[0] || '', businessId: str(dd.business_id), wabaIds }
  }
  return null
}

/** True when a free-form reply is still allowed (24 hours since the client's last inbound message). */
export function inServiceWindow(lastInboundIso: string | null | undefined, nowIso: string): boolean {
  if (!lastInboundIso) return false
  const diff = Date.parse(nowIso) - Date.parse(lastInboundIso)
  return Number.isFinite(diff) && diff >= 0 && diff < WA_SERVICE_WINDOW_HOURS * 3600 * 1000
}

export type WaSendInput =
  | { kind: 'text'; to: string; text: string }
  | { kind: 'template'; to: string; template: string; language: string; params: string[] }

/** Checks a send before it goes out. Returns a problem in plain words, or null. */
export function sendProblem(input: WaSendInput, lastInboundIso: string | null, nowIso: string): string | null {
  if (!/^\d{8,15}$/.test(input.to)) return 'The phone number is not valid. Use the full number with country code.'
  if (input.kind === 'text') {
    const t = input.text.trim()
    if (!t) return 'Type a message first.'
    if (t.length > WA_MAX_TEXT) return `Messages can be at most ${WA_MAX_TEXT} characters.`
    if (!inServiceWindow(lastInboundIso, nowIso)) {
      return 'WhatsApp only allows a free reply within 24 hours of the client\'s last message. Send an approved template instead.'
    }
    return null
  }
  if (!/^[a-z0-9_]{1,512}$/.test(input.template)) return 'Pick an approved template.'
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(input.language)) return 'Pick the template language.'
  return null
}

/** The Graph API body for a send. */
export function sendPayload(input: WaSendInput): Record<string, unknown> {
  if (input.kind === 'text') {
    return { messaging_product: 'whatsapp', recipient_type: 'individual', to: input.to, type: 'text', text: { preview_url: true, body: input.text.trim() } }
  }
  return {
    messaging_product: 'whatsapp',
    to: input.to,
    type: 'template',
    template: {
      name: input.template,
      language: { code: input.language },
      ...(input.params.length
        ? { components: [{ type: 'body', parameters: input.params.map((p) => ({ type: 'text', text: String(p).slice(0, 1024) })) }] }
        : {}),
    },
  }
}

export type WaShareDoc = 'quotation' | 'invoice' | 'agreement' | 'delivery_note'

/** One-line timeline note for a touchpoint. */
export function touchpointNote(direction: WaDirection, channel: 'wa_me' | 'cloud_api', body: string, docLabel = ''): string {
  const what = direction === 'inbound' ? 'WhatsApp from client' : channel === 'wa_me' ? 'WhatsApp opened to client' : 'WhatsApp sent to client'
  const snippet = body.replace(/\s+/g, ' ').trim().slice(0, 160)
  return [what + (docLabel ? ` (${docLabel})` : ''), snippet].filter(Boolean).join(': ')
}

/** Text for sharing an e-sign link on WhatsApp. */
export function agreementShareText(input: { partyName?: string; title: string; url: string; company: string; days: number }): string {
  const hi = input.partyName ? `Hello ${input.partyName},` : 'Hello,'
  return `${hi}\n\nPlease review and sign "${input.title}" here:\n${input.url}\n\nThe link works for ${input.days} days.\n\n${input.company}`
}
