/**
 * HighMast Field Handover: the pure rules shared by the app and the
 * field-handover Edge Function (bundled into
 * supabase/functions/field-handover/fieldHandover.bundle.js by
 * app/scripts/build-support-function.mjs). No browser or database imports.
 *
 *  - sample status from item quantities (same rules as rr_sample_status in
 *    supabase/migrations/20261374090000_field_handover.sql)
 *  - overdue and the "Money on the Street" strip
 *  - wa.me links and the check-in / pickup / receipt messages
 *  - drop-off and receipt tokens (random, SHA-256 hashed, expiry, single use)
 *  - spoken item parsing (fallback when no AI provider is connected)
 *  - the branded receipt email (HTML and text, no PDF service)
 *
 * UI copy has no em dashes (app/scripts/check-em-dashes.mjs).
 */
import { lineMoney, sumAmounts, toNumber } from '../money/index'
import { fixed, percentDown, roundTo } from '../numberFormat'

export type SampleStatus =
  | 'out'
  | 'partially_returned'
  | 'held_for_order'
  | 'adjusted_in_order'
  | 'returned'
  | 'kept_billed'
  | 'lost'

export const SAMPLE_STATUS_LABEL: Record<SampleStatus, string> = {
  out: 'Out',
  partially_returned: 'Partly returned',
  held_for_order: 'Held for order',
  adjusted_in_order: 'Adjusted in order',
  returned: 'Returned',
  kept_billed: 'Kept / billed',
  lost: 'Lost',
}

/** Still with the client (counts in AED Out). */
export const ACTIVE_STATUSES: SampleStatus[] = ['out', 'partially_returned', 'held_for_order']
/** Can nag as overdue. Held for order never does. */
export const NAGGING_STATUSES: SampleStatus[] = ['out', 'partially_returned']

export type SampleItemQty = {
  qty_given: number
  qty_returned?: number | null
  qty_held_for_order?: number | null
  qty_adjusted_in_order?: number | null
  qty_kept_billed?: number | null
  qty_lost?: number | null
  unit_value_aed?: number | null
}

const n = (v: unknown) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.trunc(x) : 0
}

export function itemSettled(i: SampleItemQty): number {
  return n(i.qty_returned) + n(i.qty_held_for_order) + n(i.qty_adjusted_in_order) + n(i.qty_kept_billed) + n(i.qty_lost)
}

export function itemOutstanding(i: SampleItemQty): number {
  return Math.max(0, n(i.qty_given) - itemSettled(i))
}

/** Same rules as the database (rr_sample_status). */
export function deriveSampleStatus(items: SampleItemQty[]): SampleStatus {
  const t = { given: 0, returned: 0, held: 0, adjusted: 0, kept: 0, lost: 0 }
  for (const i of items) {
    t.given += n(i.qty_given)
    t.returned += n(i.qty_returned)
    t.held += n(i.qty_held_for_order)
    t.adjusted += n(i.qty_adjusted_in_order)
    t.kept += n(i.qty_kept_billed)
    t.lost += n(i.qty_lost)
  }
  const settled = t.returned + t.held + t.adjusted + t.kept + t.lost
  if (t.given <= 0) return 'out'
  if (t.given - settled > 0) return settled === 0 ? 'out' : 'partially_returned'
  if (t.held > 0) return 'held_for_order'
  if (t.lost === t.given) return 'lost'
  if (t.adjusted > 0) return 'adjusted_in_order'
  if (t.kept > 0) return 'kept_billed'
  return 'returned'
}

/** Quantities never go below 0 or past what was given (for the +/- steppers). */
export function clampItemQty<K extends keyof SampleItemQty>(item: SampleItemQty, key: K, next: number): number {
  const others = itemSettled({ ...item, [key]: 0 })
  return Math.max(0, Math.min(n(next), n(item.qty_given) - others))
}

/** Mark every outstanding piece returned. */
export function markAllReturned<T extends SampleItemQty>(items: T[]): T[] {
  return items.map((i) => ({ ...i, qty_returned: n(i.qty_returned) + itemOutstanding(i) }))
}

export function itemProgress(items: SampleItemQty[]): { settled: number; total: number; label: string; pct: number } {
  let settled = 0
  let total = 0
  for (const i of items) {
    total += n(i.qty_given)
    settled += Math.min(n(i.qty_given), n(i.qty_returned) + n(i.qty_adjusted_in_order) + n(i.qty_kept_billed) + n(i.qty_lost))
  }
  const pct = percentDown(settled, total)
  return { settled, total, label: `${settled} of ${total} settled`, pct }
}

export type SampleLike = {
  status: SampleStatus | string
  return_due_date?: string | null
  given_at?: string | null
  estimated_value_aed?: number | string | null
  adjusted_document_id?: string | null
  client_action_status?: string | null
}

/** YYYY-MM-DD in Dubai (the workspace day), whatever the phone's own zone. */
export function dubaiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

function dayNumber(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number)
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86400000)
}

export function daysBetween(fromIso: string, toIso: string): number {
  return dayNumber(toIso) - dayNumber(fromIso)
}

export function isSampleOverdue(s: SampleLike, today: string = dubaiToday()): boolean {
  if (!NAGGING_STATUSES.includes(s.status as SampleStatus)) return false
  if (!s.return_due_date) return false
  return s.return_due_date.slice(0, 10) < today
}

/** The bold card pill: Out 3d, Overdue 2d, Held for order, Returned. */
export function samplePill(s: SampleLike, today: string = dubaiToday()): { label: string; tone: 'ok' | 'warn' | 'danger' | 'muted' | 'info' } {
  const st = s.status as SampleStatus
  if (st === 'held_for_order') return { label: 'Held for order', tone: 'info' }
  if (isSampleOverdue(s, today)) {
    return { label: `Overdue ${Math.max(1, daysBetween(String(s.return_due_date), today))}d`, tone: 'danger' }
  }
  if (NAGGING_STATUSES.includes(st)) {
    const since = s.given_at ? dubaiToday(new Date(s.given_at)) : today
    return { label: `Out ${Math.max(0, daysBetween(since, today))}d`, tone: 'warn' }
  }
  return { label: SAMPLE_STATUS_LABEL[st] || 'Closed', tone: st === 'lost' ? 'danger' : 'muted' }
}

/** Counts towards Sample-to-Quote: linked to a quote / order, or settled in one. */
export function isConverted(s: SampleLike): boolean {
  return Boolean(s.adjusted_document_id) || s.status === 'adjusted_in_order' || s.status === 'kept_billed'
}

export function moneyOnStreet(samples: SampleLike[], today: string = dubaiToday()): {
  aedOut: number
  overdue: number
  sampleToQuotePct: number
} {
  const values: unknown[] = []
  let overdue = 0
  let converted = 0
  for (const s of samples) {
    if (ACTIVE_STATUSES.includes(s.status as SampleStatus)) values.push(s.estimated_value_aed || 0)
    if (isSampleOverdue(s, today)) overdue++
    if (isConverted(s)) converted++
  }
  return {
    aedOut: sumAmounts(values, 'AED'),
    overdue,
    sampleToQuotePct: percentDown(converted, samples.length),
  }
}

export type SampleFilter = 'out' | 'overdue' | 'held' | 'closed' | 'all'

export function filterSamples<T extends SampleLike>(list: T[], f: SampleFilter, today: string = dubaiToday()): T[] {
  switch (f) {
    case 'out':
      return list.filter((s) => NAGGING_STATUSES.includes(s.status as SampleStatus))
    case 'overdue':
      return list.filter((s) => isSampleOverdue(s, today))
    case 'held':
      return list.filter((s) => s.status === 'held_for_order')
    case 'closed':
      return list.filter((s) => !ACTIVE_STATUSES.includes(s.status as SampleStatus))
    default:
      return list
  }
}

/** Due date from a +7d / +14d / +30d pill. */
export function dueDateIn(days: number, from: string = dubaiToday()): string {
  const d = new Date(`${from.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Math.trunc(days))
  return d.toISOString().slice(0, 10)
}

/** Sum of item values (unit x qty) in AED, or null when no item has a value. */
export function itemsValueAed(items: Array<{ qty_given: number; unit_value_aed?: number | null }>): number | null {
  const lines: number[] = []
  for (const i of items) {
    if (i.unit_value_aed == null || i.unit_value_aed === ('' as unknown)) continue
    lines.push(toNumber(lineMoney(n(i.qty_given), String(Number(i.unit_value_aed) || 0), 0, 'AED').amount))
  }
  return lines.length ? sumAmounts(lines, 'AED') : null
}

export function formatAed(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(Number(v))) return ''
  return `AED ${Number(v).toLocaleString('en-AE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/** "3x Chef jacket XL, 2x Black polo M" */
export function itemsSummary(items: Array<{ item_name: string; qty_given?: number; qty?: number }>, max = 4): string {
  const parts = items.slice(0, max).map((i) => `${n(i.qty_given ?? i.qty) || 1}x ${i.item_name}`)
  if (items.length > max) parts.push(`${items.length - max} more`)
  return parts.join(', ')
}

// ------------------------------------------------------------------ WhatsApp

/**
 * Digits only, international, for wa.me. A UAE local number (05x xxx xxxx)
 * becomes 9715x... ; 00 prefixes drop. Returns '' when it can not be a phone.
 */
export function sanitizeWaPhone(raw: string | null | undefined, defaultCountry = '971'): string {
  let d = String(raw || '').replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = defaultCountry + d.slice(1)
  d = d.replace(/\D/g, '')
  return d.length >= 8 && d.length <= 15 ? d : ''
}

/** https://wa.me/<phone>?text=... ; without a phone, the share picker link. */
export function waLink(phone: string | null | undefined, text: string): string {
  const p = sanitizeWaPhone(phone)
  return p ? `https://wa.me/${p}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`
}

export function firstName(name: string | null | undefined): string {
  const f = String(name || '').trim().split(/\s+/)[0]
  return f || 'there'
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short' }).format(d)
}

export function salesCheckInMessage(name: string, items: string, date: string): string {
  return `Hi ${firstName(name)}, checking in on the ${items} samples from ${shortDate(date)}. Ready to move ahead with the order, or shall we arrange pickup?`
}

export function pickupReminderMessage(name: string, items: string, date: string): string {
  return `Hi ${firstName(name)}, just checking when is a good time to collect the ${items} samples we dropped off on ${shortDate(date)}.`
}

export function receiptWhatsAppMessage(opts: { name: string; company: string; reference: string; url: string; kind: 'sample' | 'delivery' | 'return' }): string {
  const what = opts.kind === 'delivery' ? 'delivery' : opts.kind === 'return' ? 'sample return' : 'samples'
  return `Hi ${firstName(opts.name)}, here is your signed receipt for the ${what} ${opts.reference} from ${opts.company}: ${opts.url}`
}

export function driverMessage(opts: { reference: string; client: string; site: string; url: string }): string {
  const where = [opts.client, opts.site].filter(Boolean).join(', ')
  return `Drop-off ${opts.reference}${where ? ` for ${where}` : ''}. Open this link at the drop-off, take a photo and get the recipient to sign: ${opts.url} (link works once, for 48 hours)`
}

// ------------------------------------------------------------------ tokens

export type HandoverPurpose = 'driver_dropoff' | 'client_receipt'
export type HandoverTarget = 'sample_loan' | 'delivery_note'

export const TOKEN_LIFE_MS: Record<HandoverPurpose, number> = {
  driver_dropoff: 48 * 3600 * 1000,
  client_receipt: 90 * 86400 * 1000,
}

const B64URL = /^[A-Za-z0-9_-]{43}$/

/** 32 random bytes, base64url (43 characters). */
export function makeHandoverToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function isHandoverToken(v: unknown): v is string {
  return typeof v === 'string' && B64URL.test(v)
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

export type TokenRow = { purpose: string; expires_at: string; used_at: string | null }
export type TokenState = 'ok' | 'invalid' | 'used' | 'expired'

/** Driver links work once; receipt links any number of times until they expire. */
export function handoverTokenState(row: TokenRow | null | undefined, purpose: HandoverPurpose, now: Date = new Date()): TokenState {
  if (!row || row.purpose !== purpose) return 'invalid'
  if (purpose === 'driver_dropoff' && row.used_at) return 'used'
  const exp = Date.parse(row.expires_at)
  if (!Number.isFinite(exp) || exp <= now.getTime()) return 'expired'
  return 'ok'
}

export function tokenExpiry(purpose: HandoverPurpose, now: Date = new Date()): string {
  return new Date(now.getTime() + TOKEN_LIFE_MS[purpose]).toISOString()
}

/** Storage key for a handover file: <tenant>/<type>/<id>/<stage>-<kind>-<rand>.<ext> */
export function handoverMediaPath(opts: {
  tenantId: string
  targetType: HandoverTarget
  targetId: string
  kind: 'photo' | 'signature'
  stage?: 'handover' | 'return' | 'delivery'
  ext: 'webp' | 'jpg' | 'png'
  rand?: string
}): string {
  const rand = opts.rand || crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return `${opts.tenantId}/${opts.targetType}/${opts.targetId}/${opts.stage || 'handover'}-${opts.kind}-${rand}.${opts.ext}`
}

export function isUnderPrefix(path: string, prefix: string): boolean {
  return path.startsWith(prefix) && !path.includes('..') && /^[\w./-]+$/.test(path)
}

// ------------------------------------------------------------------ spoken items

export type ParsedItem = { item_name: string; qty: number }

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, dozen: 12,
}

/**
 * "3 chef jackets XL, 2 black polos M and one apron" -> rows. Used when no AI
 * provider is connected, and to check what the AI returned.
 */
export function parseSpokenItems(text: string): ParsedItem[] {
  const out: ParsedItem[] = []
  const chunks = String(text || '')
    .replace(/\s+(?:and|plus|also)\s+(?=(?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|dozen)\b)/gi, ',')
    .split(/[,;\n]+/)
  for (const raw of chunks) {
    const c = raw.trim().replace(/\.$/, '')
    if (!c) continue
    let qty = 1
    let name = c
    const m = c.match(/^(\d{1,5})\s*(?:x|pcs|pieces|nos|no\.?)?\s+(.+)$/i) || c.match(/^(.+?)\s+x\s*(\d{1,5})$/i)
    if (m) {
      if (/^\d/.test(m[1])) {
        qty = Number(m[1])
        name = m[2]
      } else {
        qty = Number(m[2])
        name = m[1]
      }
    } else {
      const w = c.match(/^([a-z]+)\s+(.+)$/i)
      if (w && NUMBER_WORDS[w[1].toLowerCase()] !== undefined) {
        qty = NUMBER_WORDS[w[1].toLowerCase()]
        name = w[2]
      }
    }
    name = name.replace(/^(?:of\s+)/i, '').trim()
    if (!name) continue
    out.push({ item_name: name.charAt(0).toUpperCase() + name.slice(1), qty: Math.max(1, Math.min(100000, qty)) })
  }
  return out
}

/** Keep only sane rows from an AI answer. */
export function cleanAiItems(raw: unknown): ParsedItem[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : []
  const out: ParsedItem[] = []
  for (const r of list.slice(0, 50)) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const name = String(o.item_name ?? o.name ?? o.description ?? '').trim().slice(0, 300)
    const qty = Math.max(1, Math.min(100000, Math.trunc(Number(o.qty ?? o.quantity ?? 1)) || 1))
    if (name) out.push({ item_name: name.replace(/\u2014/g, '-'), qty })
  }
  return out
}

// ------------------------------------------------------------------ image fit

/** Size that fits inside maxWidth, never upscaled. */
export function fitWithin(width: number, height: number, maxWidth = 1200): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  if (width <= maxWidth) return { width, height }
  const scale = maxWidth / width
  return { width: maxWidth, height: Math.max(1, roundTo(height * scale)) }
}

// ------------------------------------------------------------------ receipt

export type ReceiptKind = 'sample' | 'return' | 'delivery'

export type ReceiptData = {
  kind: ReceiptKind
  company: { name: string; trn?: string; address?: string; logoUrl?: string; brandColor?: string }
  reference: string
  clientName: string
  recipientName: string
  handedOverBy: string
  site: string
  items: Array<{ name: string; qty: number }>
  givenAt: string
  returnDueDate?: string | null
  signedAt?: string | null
  gpsArea?: string | null
  signatureUrl?: string | null
  photoUrls?: string[]
  receiptUrl: string
}

export function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const safeUrl = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : '')
const safeColor = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#CB292C')

/** Dubai time for people; the database keeps UTC. */
export function formatDubai(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)} (Dubai)`
}

export function gpsAreaLabel(gps: unknown): string {
  if (!gps || typeof gps !== 'object') return ''
  const g = gps as { lat?: unknown; lng?: unknown; accuracy?: unknown; area?: unknown }
  if (typeof g.area === 'string' && g.area.trim()) return g.area.trim().slice(0, 120)
  const lat = Number(g.lat)
  const lng = Number(g.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return ''
  const acc = Number(g.accuracy)
  return `${fixed(lat, 4)}, ${fixed(lng, 4)}${Number.isFinite(acc) && acc > 0 ? ` (within ${roundTo(acc)} m)` : ''}`
}

export function receiptTitle(kind: ReceiptKind): string {
  return kind === 'delivery' ? 'Signed delivery receipt' : kind === 'return' ? 'Signed sample return receipt' : 'Signed sample handover receipt'
}

/** The branded email: inline styles only (mail apps drop style sheets), no PDF service. */
export function buildReceiptEmail(d: ReceiptData): { subject: string; html: string; text: string } {
  const color = safeColor(d.company.brandColor)
  const title = receiptTitle(d.kind)
  const subject = `${title}: ${d.reference} from ${d.company.name}`.replace(/\u2014/g, '-')
  const rows: Array<[string, string]> = [
    ['Reference', d.reference],
    ['Client', d.clientName],
    ['Received by', d.recipientName],
    ['Handed over by', d.handedOverBy],
    ['Site', d.site],
    [d.kind === 'delivery' ? 'Delivered' : d.kind === 'return' ? 'Returned' : 'Given', formatDubai(d.givenAt)],
  ]
  if (d.kind === 'sample' && d.returnDueDate) rows.push(['Return due', shortDate(d.returnDueDate)])
  if (d.signedAt) rows.push(['Signed', formatDubai(d.signedAt)])
  if (d.gpsArea) rows.push(['Location', d.gpsArea])

  const detail = rows
    .filter(([, v]) => String(v || '').trim())
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px;width:140px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 0;color:#111827;font-size:14px;font-weight:600">${escapeHtml(v)}</td></tr>`,
    )
    .join('')
  const items = d.items
    .map(
      (i) =>
        `<tr><td style="padding:10px 12px;border-top:1px solid #e5e7eb;font-size:14px;color:#111827">${escapeHtml(i.name)}</td><td style="padding:10px 12px;border-top:1px solid #e5e7eb;font-size:14px;color:#111827;text-align:right;font-weight:700">${escapeHtml(n(i.qty))}</td></tr>`,
    )
    .join('')
  const sig = safeUrl(d.signatureUrl)
  const photos = (d.photoUrls || []).map(safeUrl).filter(Boolean).slice(0, 3)
  const logo = safeUrl(d.company.logoUrl)
  const receipt = safeUrl(d.receiptUrl)

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:${color};padding:20px 24px;color:#ffffff">
${logo ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(d.company.name)}" height="36" style="display:block;height:36px;margin-bottom:10px;border:0">` : ''}
<div style="font-size:18px;font-weight:700">${escapeHtml(d.company.name)}</div>
${d.company.trn ? `<div style="font-size:12px;opacity:.9">TRN ${escapeHtml(d.company.trn)}</div>` : ''}
${d.company.address ? `<div style="font-size:12px;opacity:.9">${escapeHtml(d.company.address)}</div>` : ''}
</td></tr>
<tr><td style="padding:24px">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${color};font-weight:700">${escapeHtml(title)}</div>
<div style="font-size:24px;font-weight:800;color:#111827;margin:4px 0 16px">${escapeHtml(d.reference)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${detail}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;border:1px solid #e5e7eb;border-radius:10px;border-collapse:separate;overflow:hidden">
<tr><th align="left" style="padding:10px 12px;background:#f9fafb;font-size:12px;color:#6b7280">Item</th><th align="right" style="padding:10px 12px;background:#f9fafb;font-size:12px;color:#6b7280">Qty</th></tr>
${items}
</table>
${sig ? `<div style="margin-top:20px;font-size:12px;color:#6b7280">Signature</div><img src="${escapeHtml(sig)}" alt="Signature of ${escapeHtml(d.recipientName)}" width="260" style="display:block;width:260px;max-width:100%;border:1px solid #e5e7eb;border-radius:8px;background:#ffffff;margin-top:6px">` : ''}
${photos.length ? `<div style="margin-top:20px;font-size:12px;color:#6b7280">Handover photos</div><div style="margin-top:6px">${photos.map((p) => `<img src="${escapeHtml(p)}" alt="Handover photo" width="120" height="120" style="display:inline-block;width:120px;height:120px;object-fit:cover;border-radius:8px;margin:0 6px 6px 0;border:0">`).join('')}</div>` : ''}
${receipt ? `<div style="margin-top:24px"><a href="${escapeHtml(receipt)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:10px;font-size:15px">Open your receipt (print or save as PDF)</a></div>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;background:#f9fafb;font-size:12px;color:#6b7280">Sent by ${escapeHtml(d.company.name)} through HighMast. Keep this email as your record of the handover.</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `${title}`,
    `${d.company.name}${d.company.trn ? ` (TRN ${d.company.trn})` : ''}`,
    '',
    ...rows.filter(([, v]) => String(v || '').trim()).map(([k, v]) => `${k}: ${v}`),
    '',
    'Items:',
    ...d.items.map((i) => `  ${n(i.qty)} x ${i.name}`),
    '',
    receipt ? `Your receipt: ${receipt}` : '',
  ]
    .filter((l) => l !== undefined)
    .join('\n')

  return { subject, html: html.replace(/\u2014/g, '-'), text: text.replace(/\u2014/g, '-') }
}

export const HANDOVER_BUCKET = 'handover-media'
export const HANDOVER_SQL = 'supabase/migrations/20261374090000_field_handover.sql'

// ------------------------------------------------------------ held samples into an order

export type HeldPick = { itemId: string; itemName: string; sampleCode: string; qty: number; unitValueAed: number | null }
export type OrderLine = { key: string; description: string; qty: number; unit_price: number }

function sameItem(a: string, b: string): boolean {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x))
}

/**
 * Held-Sample Auto-Adjustment. "deduct" takes the held quantity off the
 * matching line (the client already has those pieces); "credit" adds a
 * minus line at the sample's value. Returns the new lines and, per held
 * item, how many were actually applied (only those are marked adjusted).
 */
export function applyHeldSamples<T extends OrderLine>(
  lines: T[],
  held: HeldPick[],
  mode: 'deduct' | 'credit',
  makeLine: (partial: Partial<OrderLine>) => T,
): { lines: T[]; applied: Array<{ itemId: string; qty: number }> } {
  const next = lines.map((l) => ({ ...l }))
  const applied: Array<{ itemId: string; qty: number }> = []
  const emptied = new Set<string>()
  for (const h of held) {
    if (!(h.qty > 0)) continue
    if (mode === 'deduct') {
      const line = next.find((l) => sameItem(l.description, h.itemName) && Number(l.qty) > 0)
      if (!line) continue
      const take = Math.min(Number(line.qty), h.qty)
      line.qty = Number(line.qty) - take
      if (line.qty <= 0) emptied.add(line.key)
      applied.push({ itemId: h.itemId, qty: take })
    } else {
      const unit = Number(h.unitValueAed) || 0
      next.push(makeLine({ description: `Less sample already with client: ${h.itemName} (${h.sampleCode})`, qty: h.qty, unit_price: unit ? -unit : 0 }))
      applied.push({ itemId: h.itemId, qty: h.qty })
    }
  }
  return { lines: next.filter((l) => !emptied.has(l.key)), applied }
}

/** Quote / invoice lines from a sample: every item given, or only the kept (billable) ones. */
export function sampleOrderLines(
  items: Array<{ item_name: string; qty_given: number; qty_kept_billed: number; unit_value_aed: number | null }>,
  which: 'all' | 'kept',
): Array<{ description: string; qty: number; unit_price: number }> {
  return items
    .map((i) => ({ description: i.item_name, qty: which === 'kept' ? Number(i.qty_kept_billed) || 0 : Number(i.qty_given) || 0, unit_price: Number(i.unit_value_aed) || 0 }))
    .filter((l) => l.description.trim() && l.qty > 0)
}

/**
 * My Day: overdue samples (out or partially returned, due before today; held
 * for order never nags) and samples where the client tapped a button on the
 * receipt (Approve & Request Quote, Ready for Pickup), oldest first.
 */
export function myDaySamples<T extends SampleLike & { client_action_status?: string | null }>(
  list: T[],
  today: string = dubaiToday(),
): { overdue: T[]; actions: T[] } {
  const active = (s: T) => ACTIVE_STATUSES.includes(s.status as SampleStatus)
  const actions = list.filter((s) => active(s) && Boolean(s.client_action_status))
  const overdue = list
    .filter((s) => isSampleOverdue(s, today) && !actions.includes(s))
    .sort((a, b) => String(a.return_due_date).localeCompare(String(b.return_due_date)))
  return { overdue, actions }
}
