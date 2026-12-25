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
  name: string
  phoneNumberId: string
  type: string
  text: string
  mediaId: string
  timestamp: string
}
export type WaStatusTick = { waMessageId: string; status: WaStatus; recipient: string; timestamp: string; error: string }

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

function isoFromUnix(ts: string): string {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString()
}

/** Pulls inbound messages and status ticks out of a Meta webhook body. Unknown shapes are ignored. */
export function parseWebhook(body: unknown): { messages: WaInbound[]; statuses: WaStatusTick[] } {
  const messages: WaInbound[] = []
  const statuses: WaStatusTick[] = []
  for (const entry of arr(obj(body).entry)) {
    for (const change of arr(obj(entry).changes)) {
      const value = obj(obj(change).value)
      const phoneNumberId = str(obj(value.metadata).phone_number_id)
      const names = new Map<string, string>()
      for (const c of arr(value.contacts)) names.set(str(obj(c).wa_id), str(obj(obj(c).profile).name))
      for (const m of arr(value.messages)) {
        const mm = obj(m)
        const type = str(mm.type) || 'unknown'
        const media = obj(mm[type])
        const text =
          type === 'text'
            ? str(obj(mm.text).body)
            : type === 'button'
              ? str(obj(mm.button).text)
              : type === 'interactive'
                ? str(obj(obj(mm.interactive).button_reply).title) || str(obj(obj(mm.interactive).list_reply).title)
                : str(media.caption)
        messages.push({
          waMessageId: str(mm.id),
          from: str(mm.from),
          name: names.get(str(mm.from)) || '',
          phoneNumberId,
          type,
          text: text.slice(0, WA_MAX_TEXT),
          mediaId: str(media.id),
          timestamp: isoFromUnix(str(mm.timestamp)),
        })
      }
      for (const s of arr(value.statuses)) {
        const ss = obj(s)
        const st = str(ss.status)
        if (!isWaStatus(st)) continue
        const err = obj(arr(ss.errors)[0])
        statuses.push({
          waMessageId: str(ss.id),
          status: st,
          recipient: str(ss.recipient_id),
          timestamp: isoFromUnix(str(ss.timestamp)),
          error: str(err.title) || str(err.message),
        })
      }
    }
  }
  return { messages: messages.filter((m) => m.waMessageId && m.from), statuses: statuses.filter((s) => s.waMessageId) }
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
