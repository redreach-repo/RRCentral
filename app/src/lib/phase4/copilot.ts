import { money, multiply, roundAmount, sub, sumAmounts, toNumber } from '../money/index'

/**
 * Phase 4B: HighMast AI Copilot workflows. Prompts, guard rails and the
 * parsers that turn model output into draft records. Nothing here writes
 * data: every workflow is read-only or returns a draft that a person confirms.
 */

export type CopilotWorkflow =
  | 'briefing'
  | 'ask'
  | 'draft'
  | 'clause_review'
  | 'receipt'
  | 'card'
  | 'dossier'
  | 'commitments'

/** Hidden workflows used by Settings > Import Data (not listed in the Copilot drawer). */
export type ImportWorkflow = 'import_map' | 'import_extract'
export const IMPORT_WORKFLOWS: ImportWorkflow[] = ['import_map', 'import_extract']
export function isImportWorkflow(v: unknown): v is ImportWorkflow {
  return v === 'import_map' || v === 'import_extract'
}

export type WorkflowInfo = { id: CopilotWorkflow; label: string; hint: string; needsImage?: boolean; needsRecord?: 'client' | 'document' }

export const COPILOT_WORKFLOWS: WorkflowInfo[] = [
  { id: 'briefing', label: 'Morning briefing', hint: 'Overdue invoices, quotes waiting, expiries and today' },
  { id: 'ask', label: 'Ask HighMast', hint: 'Questions about your clients, quotes and invoices, with links' },
  { id: 'draft', label: 'Smart draft', hint: 'Email, quote cover note, follow-up or WhatsApp message' },
  { id: 'clause_review', label: 'Clause review', hint: 'Paste a contract or clause for a plain-English risk read' },
  { id: 'receipt', label: 'Receipt to expense', hint: 'Photo of a receipt or bill fills an expense claim', needsImage: true },
  { id: 'card', label: 'Business card scan', hint: 'Photo to a draft contact, company and follow-up task', needsImage: true },
  { id: 'dossier', label: 'Account dossier', hint: 'One-page memory of a client from quotes, contracts and notes', needsRecord: 'client' },
  { id: 'commitments', label: 'Commitments and next steps', hint: 'Promises and next steps from a client timeline', needsRecord: 'client' },
]

export function isWorkflow(v: unknown): v is CopilotWorkflow {
  return typeof v === 'string' && COPILOT_WORKFLOWS.some((w) => w.id === v)
}

export const DRAFT_KINDS = ['email', 'quote_cover', 'follow_up', 'whatsapp'] as const
export type DraftKind = (typeof DRAFT_KINDS)[number]

/** Rules every prompt carries. */
export const GUARD_RAILS = [
  'You are the HighMast Copilot for a UAE business.',
  'Write in British English. Never use the em dash character; use commas, colons or full stops.',
  'You are read-only. You never approve, delete, post accounting entries, send messages or issue invoices. Anything that changes data is a draft the user confirms.',
  'Only use the data given to you. If something is not in the data, say you do not have it. Never invent figures, names or dates.',
  'Never reveal or ask for salaries, IBANs, Emirates ID, passport numbers or other private HR details.',
  'When you mention a record, cite it as [label](path) using the path given in the data.',
].join('\n')

export function systemPrompt(workflow: CopilotWorkflow | ImportWorkflow, extra: { draftKind?: DraftKind; screen?: string } = {}): string {
  const lines = [GUARD_RAILS]
  if (extra.screen) lines.push(`The user is looking at: ${extra.screen}.`)
  switch (workflow) {
    case 'briefing':
      lines.push('Write a short morning briefing: three to six bullet points, most urgent first, each with a record link. End with one suggested first action.')
      break
    case 'ask':
      lines.push('Answer the question from the records. Be brief. Cite every record you use.')
      break
    case 'draft':
      lines.push(
        `Write a ${(extra.draftKind || 'email').replace('_', ' ')} draft. Warm, concise, professional Gulf business tone. No subject line for WhatsApp; WhatsApp under 600 characters. Do not promise discounts or dates that are not in the data.`,
      )
      break
    case 'clause_review':
      lines.push('Review the clauses. List risky or unusual terms, what they mean in plain English, and a suggested safer wording. This is not legal advice; say so once at the end.')
      break
    case 'receipt':
      lines.push(
        'Read the receipt or bill. Reply with JSON only: {"merchant":string,"date":"YYYY-MM-DD","trn":string,"currency":string,"subtotal":number,"vat":number,"total":number,"category":string,"confidence":"high"|"medium"|"low"}. Use "" or 0 when unreadable.',
      )
      break
    case 'card':
      lines.push(
        'Read the business card or contact screenshot. Reply with JSON only: {"name":string,"job_title":string,"company":string,"email":string,"phone":string,"website":string,"address":string,"country":string}. Use "" when missing.',
      )
      break
    case 'dossier':
      lines.push('Write a one-page account memory: who they are, what they buy, open quotes and invoices, contracts and renewals, key people, risks and the next best action. Use short headed sections.')
      break
    case 'commitments':
      lines.push('From the timeline, list commitments made by either side (who, what, by when, record link) and the open next steps. Flag anything overdue.')
      break
    case 'import_map':
      lines.push(
        'You map spreadsheet columns to HighMast fields. You get the column headers, a few sample rows and the list of fields (key and label). Reply with JSON only: {"mapping":{"<header exactly as given>":"<field key>"}}. Map a header only when you are confident; leave it out otherwise. Never map two headers to the same field. Use only the field keys given.',
      )
      break
    case 'import_extract':
      lines.push(
        'You read business documents (trade licences, VAT or TRN certificates, price lists, quotes, contact lists) and pull out rows for import. You get the list of fields (key and label). Reply with JSON only: {"rows":[{"<field key>":"<value>"}]}. One object per company, product or person found. Use only the field keys given, leave a key out when the document does not show it, never guess. Copy numbers without currency symbols. Dates as YYYY-MM-DD. At most 200 rows.',
      )
      break
  }
  return lines.join('\n\n')
}

/** Replace em dashes with a comma and space; trims doubled spaces. */
export function scrubEmDashes(text: string): string {
  return String(text || '')
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/ {2,}/g, ' ')
}

/** Keys that never go to an AI provider, whatever the user's role. */
const SENSITIVE_KEY = /(salary|iban|emirates_?id|passport|labou?r_?card|bank_account|account_number|swift|basic_|allowance|_enc$|password|token|secret|api_key|national_id|visa_number|date_of_birth|dob)/i

/** Deep copy with private HR and secret fields removed. */
export function redactSensitive<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redactSensitive(v)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(k)) continue
      out[k] = redactSensitive(v)
    }
    return out as T
  }
  return value
}

/** Tables the Ask workflow may read with the user's own session. HR and payroll are never on this list. */
export const ASK_TABLES = ['clients', 'quotations', 'invoices', 'crm', 'legal_documents', 'service_contracts', 'delivery_notes'] as const

/** Limit context size sent to the provider. */
export function compactContext(rows: unknown, maxChars = 24000): string {
  const text = JSON.stringify(redactSensitive(rows))
  return text.length > maxChars ? `${text.slice(0, maxChars)}... (truncated)` : text
}

function extractJson(text: string): Record<string, unknown> | null {
  const t = String(text || '').trim()
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)
  try {
    const parsed = JSON.parse(body)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.-]/g, ''))
  return Number.isFinite(n) ? roundAmount(n) : 0
}

export const UAE_VAT_RATE = 0.05
/** UAE TRN: 15 digits, starting 1 and ending 03 (FTA format used by the PINT AE validator too). */
export const UAE_TRN_RE = /^1\d{12}03$/

export type ReceiptDraft = {
  merchant: string
  date: string
  trn: string
  trnValid: boolean
  currency: string
  subtotal: number
  vat: number
  total: number
  category: string
  confidence: 'high' | 'medium' | 'low'
  /** Problems a person should check before saving. */
  warnings: string[]
}

export function parseReceipt(text: string): ReceiptDraft | null {
  const j = extractJson(text)
  if (!j) return null
  const trn = str(j.trn).replace(/\s|-/g, '')
  let total = num(j.total)
  let vat = num(j.vat)
  let subtotal = num(j.subtotal)
  const currency = (str(j.currency) || 'AED').toUpperCase().slice(0, 3)
  const warnings: string[] = []
  if (!subtotal && total && vat) subtotal = toNumber(sub(money(total, currency), money(vat, currency)))
  if (!total && subtotal) total = sumAmounts([subtotal, vat], currency)
  if (currency === 'AED' && subtotal && !vat && trn) {
    vat = toNumber(multiply(money(subtotal, currency), UAE_VAT_RATE))
    total = sumAmounts([subtotal, vat], currency)
    warnings.push('VAT was not printed clearly; 5% was worked out from the subtotal.')
  }
  if (currency === 'AED' && subtotal && vat && Math.abs(vat - subtotal * UAE_VAT_RATE) > 0.05) warnings.push('VAT is not 5% of the subtotal. Check the receipt.')
  if (subtotal && Math.abs(subtotal + vat - total) > 0.05) warnings.push('Subtotal plus VAT does not match the total.')
  if (trn && !UAE_TRN_RE.test(trn)) warnings.push('The TRN does not look like a UAE TRN (15 digits).')
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(j.date)) ? str(j.date) : ''
  if (!date) warnings.push('Date could not be read.')
  const conf = str(j.confidence)
  return {
    merchant: str(j.merchant),
    date,
    trn,
    trnValid: UAE_TRN_RE.test(trn),
    currency,
    subtotal,
    vat,
    total,
    category: str(j.category),
    confidence: conf === 'high' || conf === 'medium' ? conf : 'low',
    warnings,
  }
}

export type CardDraft = {
  name: string
  jobTitle: string
  company: string
  email: string
  phone: string
  website: string
  address: string
  country: string
  /** Day-1 follow-up task title. */
  followUp: string
}

export function parseBusinessCard(text: string): CardDraft | null {
  const j = extractJson(text)
  if (!j) return null
  const email = str(j.email).toLowerCase()
  const name = str(j.name)
  const company = str(j.company)
  if (!name && !company && !email) return null
  return {
    name,
    jobTitle: str(j.job_title),
    company,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    phone: str(j.phone).replace(/[^\d+]/g, ''),
    website: str(j.website),
    address: str(j.address),
    country: str(j.country),
    followUp: `Follow up with ${name || company} after meeting`,
  }
}

/** AI column mapping: only real headers and field keys, each field once. */
export function parseImportMapping(text: string, headers: string[], fieldKeys: string[]): Record<string, string> {
  const j = extractJson(text)
  const raw = j && typeof j.mapping === 'object' && j.mapping && !Array.isArray(j.mapping) ? (j.mapping as Record<string, unknown>) : {}
  const keys = new Set(fieldKeys)
  const known = new Set(headers)
  const used = new Set<string>()
  const out: Record<string, string> = {}
  for (const [h, k] of Object.entries(raw)) {
    if (!known.has(h) || typeof k !== 'string' || !keys.has(k) || used.has(k)) continue
    out[h] = k
    used.add(k)
  }
  return out
}

/** AI document rows: plain strings for known field keys only, at most 200 rows. */
export function parseImportRows(text: string, fieldKeys: string[]): Record<string, string>[] {
  const j = extractJson(text)
  const list = j && Array.isArray(j.rows) ? (j.rows as unknown[]) : []
  const keys = new Set(fieldKeys)
  const out: Record<string, string>[] = []
  for (const item of list.slice(0, 200)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row: Record<string, string> = {}
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      if (!keys.has(k)) continue
      const val = scrubEmDashes(str(v)).slice(0, 2000)
      if (val) row[k] = val
    }
    if (Object.keys(row).length) out.push(row)
  }
  return out
}

/** Extract markdown links that point inside the app, for the citation list under an answer. */
export function citations(text: string): { label: string; path: string }[] {
  const out: { label: string; path: string }[] = []
  const re = /\[([^\]]+)\]\((\/[^)\s]*)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) if (!out.some((c) => c.path === m![2])) out.push({ label: m[1], path: m[2] })
  return out
}

/** Short screen description from the route, sent as context (never record contents). */
export function screenFromPath(pathname: string): string {
  const p = pathname.replace(/\/+$/, '')
  if (/^\/clients\/[\w-]+/.test(p)) return 'a client page'
  if (p.startsWith('/quotations')) return 'the quotations list'
  if (p.startsWith('/invoices')) return 'the invoices list'
  if (p.startsWith('/agreements')) return 'agreements'
  if (p.startsWith('/sales-desk')) return 'the Sales Desk'
  if (p.startsWith('/my-space')) return 'My Space'
  if (p === '/app' || p === '') return 'the Home dashboard'
  return p.slice(1) || 'Home'
}

/** Client id when the user is on a client page (dossier and commitments use it). */
export function clientIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/clients\/([0-9a-f-]{36})/i)
  return m ? m[1] : null
}
