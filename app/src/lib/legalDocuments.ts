/**
 * Legal document e-sign rules. Bundled into the legal-sign Edge Function.
 * Only pure modules — tokens reuse the portal/accept helpers.
 */

import { addDays, format, parseISO } from 'date-fns'
import { hashPortalToken, isPortalToken, newPortalToken } from './clientPortal'

export {
  CLAUSE_SPAWN_RULES,
  defaultObligationsOnSign,
  obligationsFromClauseKeys,
} from './obligationSpawn'
export type { SpawnObligationInput, SpawnObligationRow } from './obligationSpawn'
export { clauseKeysFromText, clauseMarker } from './clauseCompose'

export {
  hashPortalToken as hashLegalSignToken,
  isPortalToken as isLegalSignToken,
  newPortalToken as newLegalSignToken,
}

export const LEGAL_SIGN_LINK_DAYS = 30
export const LEGAL_SIGN_PDF_MAX_CHARS = 8_000_000
/** Max length of a PNG data-URL signature (about 400 KB raw). */
export const LEGAL_SIGNATURE_MAX_CHARS = 600_000

/** Client-facing copy for `/sign` — assent evidence, not UAE QES (see COMPLIANCE_NOTES § E-sign). */
export const LEGAL_SIGN_ASSENT_BLURB =
  'Read the PDF, draw your signature, type your full name and date. We keep your name, signature, date, time and internet address as an electronic signing record of your assent. This is not a UAE Qualified Electronic Signature (QES).'

export const LEGAL_SIGN_DONE_BLURB =
  'A copy of this signing record is kept in the sender’s files. It is an assent capture, not a UAE Qualified Electronic Signature.'

export type LegalDocType =
  | 'nda'
  | 'service_agreement'
  | 'introducer'
  | 'partnership'
  | 'consultancy'
  | 'employment'
  | 'other'
export type LegalDocStatus = 'draft' | 'comments' | 'final' | 'sent' | 'signed' | 'expired' | 'void'

export type LegalSignLinkRow = {
  id: string
  legal_document_id: string
  label: string
  created_by: string
  created_at: string
  expires_at: string | null
  revoked_at: string | null
  last_opened_at: string | null
  signed_at: string | null
  signed_name: string
}

export type LegalSignLinkState = 'signed' | 'revoked' | 'expired' | 'active'

export function legalSignLinkState(
  row: Pick<LegalSignLinkRow, 'signed_at' | 'revoked_at' | 'expires_at'>,
  now: Date = new Date(),
): LegalSignLinkState {
  if (row.signed_at) return 'signed'
  if (row.revoked_at) return 'revoked'
  if (row.expires_at && Date.parse(row.expires_at) <= now.getTime()) return 'expired'
  return 'active'
}

export const LEGAL_SIGN_STATE_LABELS: Record<LegalSignLinkState, string> = {
  signed: 'Signed',
  revoked: 'Turned off',
  expired: 'Expired',
  active: 'Active',
}

export function legalSignLinkExpiry(now: Date = new Date(), days = LEGAL_SIGN_LINK_DAYS): string {
  return addDays(now, days).toISOString()
}

/** Client opens this; token after # so it never hits server access logs. */
export function legalSignLink(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/$/, '')}/sign#${token}`
}

export function signProblem(
  input: { name: string; date: string; agreed: boolean; signaturePng: string },
  now: Date = new Date(),
): string | null {
  const name = input.name.trim()
  if (name.length < 2 || name.length > 200) return 'Type your full name as it should appear on the document.'
  if (!input.agreed) return 'Tick the box to confirm you agree to this document.'
  const day = input.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'Choose the date you are signing.'
  const parsed = parseISO(day)
  if (Number.isNaN(parsed.getTime())) return 'Choose a valid date.'
  const today = format(now, 'yyyy-MM-dd')
  const earliest = format(addDays(now, -7), 'yyyy-MM-dd')
  if (day > today) return 'The signature date cannot be in the future.'
  if (day < earliest) return 'The signature date is too far in the past. Use today.'
  const sig = input.signaturePng.trim()
  if (!sig.startsWith('data:image/png;base64,')) return 'Please draw your signature in the box.'
  if (sig.length < 80) return 'Please draw your signature in the box.'
  if (sig.length > LEGAL_SIGNATURE_MAX_CHARS) return 'That signature image is too large. Please redraw it.'
  return null
}

export type LegalSignView = {
  title: string
  company: string
  party_name: string
  doc_type: string
  status: LegalSignLinkState
  has_pdf: boolean
  signed_name: string
  signed_at: string | null
  /** Phase 2C (absent from older function versions). */
  purpose?: string
  expires_at?: string | null
  party_email?: string
  reference?: string
}

export function legalSignView(
  doc: {
    title: string
    company_name: string
    party_name: string
    doc_type: string
    party_email?: string
    agreement_number?: string
    version_no?: number
  },
  link: Pick<LegalSignLinkRow, 'signed_at' | 'signed_name' | 'revoked_at' | 'expires_at'> & {
    has_pdf?: boolean
    purpose?: string
  },
  now: Date = new Date(),
): LegalSignView {
  const ref = doc.agreement_number
    ? `${doc.agreement_number}${doc.version_no && doc.version_no > 1 ? ` v${doc.version_no}` : ''}`
    : ''
  return {
    purpose: link.purpose || 'sign',
    expires_at: link.expires_at,
    party_email: doc.party_email || '',
    reference: ref,
    title: doc.title || 'Document',
    company: doc.company_name || '',
    party_name: doc.party_name || '',
    doc_type: doc.doc_type || 'nda',
    status: legalSignLinkState(link, now),
    has_pdf: Boolean(link.has_pdf),
    signed_name: link.signed_name || '',
    signed_at: link.signed_at,
  }
}

export function legalDocLabel(docType: string): string {
  if (docType === 'nda') return 'NDA'
  if (docType === 'service_agreement') return 'Service agreement'
  if (docType === 'introducer') return 'Introducer agreement'
  if (docType === 'partnership') return 'Partnership agreement'
  if (docType === 'consultancy') return 'Consultancy agreement'
  if (docType === 'employment') return 'Employment agreement'
  return 'Document'
}

// ---------------------------------------------------------------------------
// Phase 2C: signing methods, audit trail, completion certificate, reminders.
// ---------------------------------------------------------------------------

export type LegalSignMethod = 'drawn' | 'typed' | 'saved'
export type LegalSignPurpose = 'sign' | 'review' | 'countersign'

/** Script fonts offered for a typed signature (system fonts; nothing is downloaded). */
export const TYPED_SIGNATURE_FONTS: { value: string; label: string; css: string }[] = [
  { value: 'script', label: 'Script', css: "'Segoe Script', 'Brush Script MT', 'Snell Roundhand', 'URW Chancery L', cursive" },
  { value: 'italic', label: 'Italic', css: "'Lucida Handwriting', 'Apple Chancery', 'Comic Sans MS', cursive" },
  { value: 'formal', label: 'Formal', css: "'Zapfino', 'Palace Script MT', 'Edwardian Script ITC', cursive" },
]

export const LEGAL_SIGN_COMPLIANCE_NOTE =
  'This certificate records electronic assent: the signer opened a private link, read the document and confirmed agreement with a drawn or typed signature. It is not a UAE Qualified or Advanced Electronic Signature under Federal Decree-Law No. 46 of 2021.'

export function isSignMethod(v: unknown): v is LegalSignMethod {
  return v === 'drawn' || v === 'typed' || v === 'saved'
}

export function isEmailLike(v: string): boolean {
  return /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i.test(v.trim()) && v.trim().length <= 254
}

/** Extra checks for the Phase 2C sign form: email and method. External signers draw or type only. */
export function signerProblem(input: { email: string; method: string; typedFont?: string }): string | null {
  if (!isEmailLike(input.email)) return 'Type your email address so we can send you the signed copy.'
  if (input.method !== 'drawn' && input.method !== 'typed') return 'Draw or type your signature.'
  if (input.method === 'typed' && !TYPED_SIGNATURE_FONTS.some((f) => f.value === input.typedFont)) {
    return 'Choose a signature style.'
  }
  return null
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** SHA-256 of bytes as lowercase hex (browser and Deno). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return hex(await globalThis.crypto.subtle.digest('SHA-256', copy.buffer))
}

const DUBAI_OFFSET_MS = 4 * 3_600_000

/** "25 Dec 2026, 20:15 (Dubai, UTC+4)". Dubai has no daylight saving. */
export function dubaiTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const d = new Date(t + DUBAI_OFFSET_MS)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} (Dubai, UTC+4)`
}

/** "2026-12-25 16:15:02 UTC". */
export function utcStamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return `${new Date(t).toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

/** pdf-lib standard fonts only draw Windows-1252; anything else becomes "?". */
export function pdfSafeText(text: string, max = 200): string {
  let out = ''
  for (const ch of String(text || '').slice(0, max)) {
    const code = ch.codePointAt(0) || 0
    if (code === 10 || code === 13 || code === 9) out += ' '
    else if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) out += ch
    else if (ch === '\u2018' || ch === '\u2019') out += "'"
    else if (ch === '\u201C' || ch === '\u201D') out += '"'
    else if (ch === '\u2013' || ch === '\u2014') out += '-'
    else out += '?'
  }
  return out
}

export type CertificateSigner = {
  name: string
  email: string
  role: 'counterparty' | 'countersigner'
  method: string
  signedAt: string
  ip: string
  userAgent: string
}

/** Lines of the completion certificate page, in order (label, value). */
export function completionCertificateLines(input: {
  title: string
  reference: string
  company: string
  documentSha256: string
  signers: CertificateSigner[]
}): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [
    { label: 'Document', value: input.title || 'Document' },
  ]
  if (input.reference) lines.push({ label: 'Reference', value: input.reference })
  if (input.company) lines.push({ label: 'Counterparty', value: input.company })
  lines.push({ label: 'Document SHA-256 (as sent)', value: input.documentSha256 || 'not recorded' })
  input.signers.forEach((s, i) => {
    const who = s.role === 'countersigner' ? 'Countersigned by' : 'Signed by'
    lines.push({ label: `${i + 1}. ${who}`, value: `${s.name}${s.email ? ` <${s.email}>` : ''}` })
    lines.push({ label: '    Method', value: s.method === 'typed' ? 'Typed signature' : s.method === 'saved' ? 'Saved signature (internal)' : 'Drawn signature' })
    lines.push({ label: '    Time (UTC)', value: utcStamp(s.signedAt) })
    lines.push({ label: '    Time (Dubai)', value: dubaiTime(s.signedAt) })
    lines.push({ label: '    IP address', value: s.ip || 'not recorded' })
    lines.push({ label: '    Browser', value: (s.userAgent || 'not recorded').slice(0, 110) })
  })
  return lines
}

export type ReminderDue = { kind: 'after_send' | 'before_expiry'; day_mark: number }

/**
 * Reminders due for an open sign link: one for each day in `days` after it was
 * made (default 3 and 7) and one `before` days before expiry (default 2).
 * Only the latest due mark of each kind is returned, and never one already sent.
 */
export function dueReminders(
  link: { created_at: string; expires_at: string | null },
  now: Date,
  sent: { kind: string; day_mark: number }[],
  days: number[] = [3, 7],
  before = 2,
): ReminderDue[] {
  const made = Date.parse(link.created_at)
  if (Number.isNaN(made)) return []
  const expires = link.expires_at ? Date.parse(link.expires_at) : NaN
  if (!Number.isNaN(expires) && expires <= now.getTime()) return []
  const done = new Set(sent.map((s) => `${s.kind}:${s.day_mark}`))
  const ageDays = Math.floor((now.getTime() - made) / 86_400_000)
  const out: ReminderDue[] = []
  const after = [...new Set(days)].filter((d) => d > 0 && d <= ageDays).sort((a, b) => b - a)[0]
  if (after && !done.has(`after_send:${after}`)) out.push({ kind: 'after_send', day_mark: after })
  if (!Number.isNaN(expires) && before >= 0) {
    const left = (expires - now.getTime()) / 86_400_000
    if (left <= before && !done.has(`before_expiry:${before}`)) out.push({ kind: 'before_expiry', day_mark: before })
  }
  return out
}

export function reminderEmail(input: {
  partyName: string
  title: string
  company: string
  sentAt: string | null
  expiresAt: string | null
  kind: 'after_send' | 'before_expiry'
  senderCompany: string
}): { subject: string; body: string } {
  const sent = input.sentAt ? dubaiTime(input.sentAt).split(',')[0] : 'recently'
  const until = input.expiresAt ? dubaiTime(input.expiresAt) : ''
  const subject =
    input.kind === 'before_expiry'
      ? `Reminder: ${input.title} sign link expires soon`
      : `Reminder: ${input.title} is waiting for your signature`
  const body = [
    `Dear ${input.partyName || 'Sir or Madam'},`,
    '',
    `${input.senderCompany} sent you "${input.title}"${input.company ? ` for ${input.company}` : ''} to sign on ${sent}.`,
    until ? `The private sign link works until ${until}.` : '',
    'Please open the link in our original message to read and sign it. For your security we never send the link again in a reminder; reply to this email if you need a new one.',
    '',
    `Kind regards,`,
    input.senderCompany,
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n')
  return { subject, body }
}

export function signedCopyEmail(input: {
  to: 'counterparty' | 'internal'
  partyName: string
  title: string
  reference: string
  company: string
  signedAt: string
  downloadUrl: string
  senderCompany: string
}): { subject: string; body: string } {
  const ref = input.reference ? ` (${input.reference})` : ''
  const subject = `Signed: ${input.title}${ref}`
  const lines =
    input.to === 'counterparty'
      ? [
          `Dear ${input.partyName || 'Sir or Madam'},`,
          '',
          `Thank you for signing "${input.title}"${ref} on ${dubaiTime(input.signedAt)}.`,
          `Download your signed copy, with its completion certificate: ${input.downloadUrl}`,
          'Keep this email private: the link opens your document.',
          '',
          'The signing record is an electronic assent capture, not a UAE Qualified Electronic Signature.',
          '',
          'Kind regards,',
          input.senderCompany,
        ]
      : [
          `"${input.title}"${ref} was signed by ${input.partyName}${input.company ? ` for ${input.company}` : ''} on ${dubaiTime(input.signedAt)}.`,
          input.downloadUrl ? `Signed PDF: ${input.downloadUrl}` : 'The signed PDF is stored in HighMast (Google Drive was not connected).',
        ]
  return { subject, body: lines.join('\n') }
}
