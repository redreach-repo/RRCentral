/**
 * Structured agreements (HighMast Phase 2A/2B): types, numbering codes,
 * lifecycle rules and numbered wording built from the clause library.
 * Pure code only; the database enforces the same rules
 * (20261359090000_agreements_lifecycle.sql).
 */

import type { NdaBlock } from './nda'
import { parseNdaBody } from './nda'

export type AgreementType =
  | 'nda'
  | 'service_agreement'
  | 'introducer'
  | 'partnership'
  | 'consultancy'
  | 'employment'
  | 'other'

export type AgreementStatus = 'draft' | 'comments' | 'final' | 'sent' | 'signed' | 'expired' | 'void'

export type CommissionBasis = '' | 'first_year' | 'full_duration' | 'selected_years'

export const AGREEMENT_TYPES: { value: AgreementType; label: string; code: string; title: string }[] = [
  { value: 'nda', label: 'NDA', code: 'NDA', title: 'Non-disclosure agreement' },
  { value: 'service_agreement', label: 'MSA / Service agreement', code: 'MSA', title: 'Master service agreement' },
  { value: 'introducer', label: 'Introducer', code: 'IA', title: 'Introducer agreement' },
  { value: 'partnership', label: 'Partnership', code: 'PA', title: 'Partnership agreement' },
  { value: 'consultancy', label: 'Consultancy', code: 'CA', title: 'Consultancy agreement' },
  { value: 'employment', label: 'Employment', code: 'EA', title: 'Employment agreement' },
  { value: 'other', label: 'Other', code: 'AG', title: 'Agreement' },
]

export const AGREEMENT_STATUS_LABELS: Record<AgreementStatus, string> = {
  draft: 'Draft',
  comments: 'Out for comments',
  final: 'Final',
  sent: 'Sent for signature',
  signed: 'Signed',
  expired: 'Link expired',
  void: 'Voided',
}

/** The main path, in order, for the progress strip. */
export const AGREEMENT_STEPS: AgreementStatus[] = ['draft', 'comments', 'final', 'sent', 'signed']

export const COMMISSION_BASES: { value: Exclude<CommissionBasis, ''>; label: string }[] = [
  { value: 'first_year', label: 'First year only' },
  { value: 'full_duration', label: 'Full duration of the client contract' },
  { value: 'selected_years', label: 'Selected years' },
]

export function agreementTypeLabel(type: string): string {
  return AGREEMENT_TYPES.find((t) => t.value === type)?.label || 'Agreement'
}

export function agreementTypeCode(type: string): string {
  return AGREEMENT_TYPES.find((t) => t.value === type)?.code || 'AG'
}

export function defaultAgreementTitle(type: string): string {
  return AGREEMENT_TYPES.find((t) => t.value === type)?.title || 'Agreement'
}

export function agreementStatusLabel(status: string): string {
  return AGREEMENT_STATUS_LABELS[status as AgreementStatus] || status
}

/** Same format as the database: PREFIX-TYPE-YYYY-NNNN. */
export function formatAgreementNumber(prefix: string, type: string, year: number, seq: number): string {
  const p = (prefix || 'HM').trim().toUpperCase()
  return `${p}-${agreementTypeCode(type)}-${year}-${String(seq).padStart(4, '0')}`
}

export function isValidNumberPrefix(prefix: string): boolean {
  return /^[A-Z][A-Z0-9]{0,9}$/.test(prefix.trim())
}

/** "HM-CA-2026-0001 v2" (v1 is left off). */
export function agreementRef(doc: { agreement_number?: string | null; version_no?: number | null }): string {
  const n = (doc.agreement_number || '').trim()
  const v = doc.version_no || 1
  if (!n) return v > 1 ? `v${v}` : ''
  return v > 1 ? `${n} v${v}` : n
}

const TRANSITIONS: Record<AgreementStatus, AgreementStatus[]> = {
  draft: ['comments', 'final', 'sent', 'void'],
  comments: ['draft', 'final', 'sent', 'void'],
  final: ['draft', 'comments', 'sent', 'void'],
  sent: ['signed', 'expired', 'void', 'final'],
  expired: ['sent', 'void', 'final'],
  signed: [],
  void: [],
}

export function canMoveAgreement(from: string, to: string): boolean {
  if (from === to) return true
  return (TRANSITIONS[from as AgreementStatus] || []).includes(to as AgreementStatus)
}

/** Wording can be edited only while draft or out for comments. */
export function canEditWording(status: string): boolean {
  return status === 'draft' || status === 'comments'
}

export function isLocked(status: string): boolean {
  return status === 'signed' || status === 'void'
}

/** Which lifecycle buttons to show (signing is done by the counterparty, never a button). */
export function nextActions(status: string): { to: AgreementStatus; label: string }[] {
  switch (status) {
    case 'draft':
      return [
        { to: 'comments', label: 'Send for comments' },
        { to: 'final', label: 'Mark final' },
      ]
    case 'comments':
      return [
        { to: 'draft', label: 'Back to draft' },
        { to: 'final', label: 'Mark final' },
      ]
    case 'final':
      return [{ to: 'draft', label: 'Reopen as draft' }]
    default:
      return []
  }
}

export function commissionBasisText(basis: string, years: number[] = []): string {
  if (basis === 'first_year') return 'for the first year of each introduced client contract'
  if (basis === 'full_duration') return 'for the full duration of each introduced client contract, including renewals'
  if (basis === 'selected_years') {
    const list = [...new Set(years.filter((y) => Number.isInteger(y) && y > 0))].sort((a, b) => a - b)
    if (!list.length) return 'for the years agreed in writing'
    const words = list.map((y) => `year ${y}`)
    const joined = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
    return `for ${joined} of each introduced client contract`
  }
  return 'as agreed in writing'
}

/** Parse "1, 2 3" into [1, 2, 3]; anything else is ignored. */
export function parseCommissionYears(raw: string): number[] {
  const out = new Set<number>()
  for (const part of raw.split(/[\s,;]+/)) {
    const n = Number(part)
    if (Number.isInteger(n) && n >= 1 && n <= 20) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

export type AgreementFill = {
  type: string
  title?: string
  agreementNumber?: string
  versionNo?: number
  providerName: string
  providerAddress?: string
  partyCompany: string
  partyName: string
  partyEmail?: string
  effectiveDate?: string | null
  endDate?: string | null
  commissionPct?: number | null
  commissionBasis?: string
  commissionYears?: number[]
}

function longDate(iso: string | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const month = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ][m - 1]
  return `${d} ${month} ${y}`
}

/** Commission percent as written in wording: 10, 7.5, 12.25. */
export function formatPercent(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '[commission]'
  // Up to 3 decimals, as stored (numeric(7,3)); a percentage, not money.
  const [whole, frac = ''] = String(pct).split('.')
  const trimmed = frac.slice(0, 3).replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : whole
}

export function agreementValues(fill: AgreementFill): Record<string, string> {
  const effective = longDate(fill.effectiveDate) || 'the date of the last signature'
  const end = longDate(fill.endDate)
  return {
    provider_name: fill.providerName.trim() || 'Red Reach Middle East FZE',
    provider_address: (fill.providerAddress || '').trim() || 'Umm Al Quwain, UAE',
    party_company: fill.partyCompany.trim() || 'the Client',
    party_name: fill.partyName.trim() || 'Authorised signatory',
    effective_date: effective,
    end_date: end || 'the end date agreed in writing',
    term_text: end ? `until ${end}` : 'until ended under this clause',
    commission_pct: formatPercent(fill.commissionPct),
    commission_basis_text: commissionBasisText(fill.commissionBasis || '', fill.commissionYears || []),
    agreement_number: (fill.agreementNumber || '').trim(),
  }
}

export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, key: string) => values[key.toLowerCase()] ?? `{{${key}}}`)
}

export type AgreementClause = {
  clause_key: string
  title: string
  body: string
  category: string
  status: string
  sort_order: number
  agreement_types?: string[] | null
}

/** Active clauses offered for a type (empty agreement_types = every type), in library order. */
export function clausesForType<T extends AgreementClause>(clauses: T[], type: string): T[] {
  return clauses
    .filter((c) => c.status === 'active')
    .filter((c) => !c.agreement_types || c.agreement_types.length === 0 || c.agreement_types.includes(type))
    .sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title))
}

/** Clause keys a new agreement of this type starts with: every clause made for the type. */
export function defaultClauseKeys(clauses: AgreementClause[], type: string): string[] {
  return clausesForType(clauses, type).map((c) => c.clause_key)
}

/**
 * Numbered wording: title, parties, then "## 1. Clause" for each picked clause
 * (in the order picked), then the signature block. Uses the same line rules as
 * the NDA and service agreement templates, so the existing PDF drawer works.
 */
export function buildAgreementBody(fill: AgreementFill, clauses: AgreementClause[], keys: string[]): string {
  const values = agreementValues(fill)
  const byKey = new Map(clauses.map((c) => [c.clause_key, c]))
  const picked = keys.map((k) => byKey.get(k)).filter((c): c is AgreementClause => Boolean(c))
  const title = (fill.title || '').trim() || defaultAgreementTitle(fill.type)
  const lines: string[] = [`# ${title}`]
  if (values.agreement_number) lines.push(`Agreement number: ${values.agreement_number}`)
  lines.push(
    '',
    `This agreement is made on ${values.effective_date} between:`,
    `**${values.provider_name}**, of ${values.provider_address} ("${values.provider_name}"); and`,
    `**${values.party_company}**, represented by ${values.party_name} ("${values.party_company}").`,
  )
  picked.forEach((c, i) => {
    lines.push('', `<!-- rr-clause:${c.clause_key} -->`, `## ${i + 1}. ${c.title.trim()}`, fillPlaceholders(c.body.trim(), values))
  })
  lines.push('', '[signatures]')
  return lines.join('\n')
}

/** Draw blocks for preview and PDF; hidden clause markers are dropped. */
export function agreementBlocks(body: string): NdaBlock[] {
  const visible = body
    .split(/\r?\n/)
    .filter((l) => !/^\s*<!--.*-->\s*$/.test(l))
    .join('\n')
  return parseNdaBody(visible)
}

/** Placeholders left unfilled in the wording, e.g. a commission with no percent. */
export function unfilledPlaceholders(body: string): string[] {
  const found = new Set<string>()
  for (const m of body.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)) found.add(m[1].toLowerCase())
  if (/\[commission\]/.test(body)) found.add('commission_pct')
  return [...found].sort()
}

export function agreementFooter(doc: {
  agreement_number?: string | null
  version_no?: number | null
  status: string
}): string {
  const ref = agreementRef(doc) || 'Agreement'
  const state = doc.status === 'final' || doc.status === 'sent' || doc.status === 'signed' ? 'Final' : 'DRAFT'
  return `${ref} · ${state}`
}

export function agreementFileName(doc: {
  agreement_number?: string | null
  version_no?: number | null
  company_name?: string | null
  doc_type: string
}): string {
  const ref = (doc.agreement_number || agreementTypeLabel(doc.doc_type)).replace(/[^\w.-]+/g, '_')
  const v = (doc.version_no || 1) > 1 ? `-v${doc.version_no}` : ''
  const company = (doc.company_name || 'client').replace(/[^\w.-]+/g, '_').slice(0, 40)
  return `${ref}${v}-${company}.pdf`
}

export type CommentRow = { id: string; parent_id: string | null; created_at: string }

/** Comments as threads: top level oldest first, each with its replies oldest first. */
export function threadComments<T extends CommentRow>(rows: T[]): { root: T; replies: T[] }[] {
  const byTime = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
  const ids = new Set(byTime.map((r) => r.id))
  const roots = byTime.filter((r) => !r.parent_id || !ids.has(r.parent_id))
  const rootOf = new Map<string, string>()
  for (const r of byTime) {
    let cur: T | undefined = r
    const seen = new Set<string>()
    while (cur && cur.parent_id && ids.has(cur.parent_id) && !seen.has(cur.id)) {
      seen.add(cur.id)
      cur = byTime.find((x) => x.id === cur!.parent_id)
    }
    rootOf.set(r.id, cur ? cur.id : r.id)
  }
  return roots.map((root) => ({
    root,
    replies: byTime.filter((r) => r.id !== root.id && rootOf.get(r.id) === root.id),
  }))
}

export type VersionRow = { id: string; version_no: number; status: string }

/** Version history, newest first, with the label the history shows. */
export function versionHistory<T extends VersionRow>(rows: T[]): (T & { label: string })[] {
  return [...rows]
    .sort((a, b) => b.version_no - a.version_no)
    .map((r) => ({ ...r, label: `v${r.version_no} · ${agreementStatusLabel(r.status)}` }))
}
