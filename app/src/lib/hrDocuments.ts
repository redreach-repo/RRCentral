/**
 * Employee file: the documents kept for an HR employee (Emirates ID, passport,
 * visa, labour card, driving licence, certificates...) and their expiry
 * status. Rows live in hr_employee_documents (managers and admins only, see
 * supabase/migrations/20261350090000_hr_employee_documents.sql); files are in
 * Google Drive, in the private folder "RR Central HR (private)".
 *
 * Document numbers are never printed on invoices and never sent to the AI.
 */

export const HR_DOC_TYPES = [
  'emirates_id',
  'passport',
  'visa',
  'labour_card',
  'driving_licence',
  'health_insurance',
  'certificate',
  'employment_contract',
  'other',
] as const

export type HrDocType = (typeof HR_DOC_TYPES)[number]

export const HR_DOC_LABELS: Record<HrDocType, string> = {
  emirates_id: 'Emirates ID',
  passport: 'Passport',
  visa: 'Residence visa',
  labour_card: 'Labour card / work permit',
  driving_licence: 'Driving licence',
  health_insurance: 'Health insurance',
  certificate: 'Certificate',
  employment_contract: 'Employment contract',
  other: 'Other',
}

/** The documents most UAE employees need on file; shown as "missing" until added. */
export const HR_DOC_EXPECTED: HrDocType[] = ['emirates_id', 'passport', 'visa', 'labour_card']

export type HrDocument = {
  id: string
  employee_id: string
  doc_type: HrDocType
  title: string
  doc_number: string
  issued_on: string | null
  expires_on: string | null
  file_url: string
  file_name: string
  notes: string
  created_by: string
  created_at: string
  updated_at: string
}

/** Amber this many days before expiry; red from 30 days and once expired. */
export const EXPIRY_SOON_DAYS = 60
export const EXPIRY_URGENT_DAYS = 30

export type ExpiryState = 'none' | 'ok' | 'soon' | 'urgent' | 'expired'

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Whole calendar days from today to the date (negative once past). */
export function daysUntil(dateIso: string, today: Date = new Date()): number {
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number)
  const t = isoDay(today).split('-').map(Number)
  // UTC midnights are whole days apart, so the division is exact.
  return Math.trunc((Date.UTC(y, m - 1, d) - Date.UTC(t[0], t[1] - 1, t[2])) / 86_400_000)
}

export function expiryState(expiresOn: string | null | undefined, today: Date = new Date()): ExpiryState {
  if (!expiresOn) return 'none'
  const n = daysUntil(expiresOn, today)
  if (n < 0) return 'expired'
  if (n <= EXPIRY_URGENT_DAYS) return 'urgent'
  if (n <= EXPIRY_SOON_DAYS) return 'soon'
  return 'ok'
}

export function expiryText(expiresOn: string | null | undefined, today: Date = new Date()): string {
  if (!expiresOn) return 'No expiry'
  const n = daysUntil(expiresOn, today)
  if (n < 0) return n === -1 ? 'Expired yesterday' : `Expired ${-n} days ago`
  if (n === 0) return 'Expires today'
  if (n === 1) return 'Expires tomorrow'
  return `Expires in ${n} days`
}

export function docLabel(d: Pick<HrDocument, 'doc_type' | 'title'>): string {
  const base = HR_DOC_LABELS[d.doc_type] ?? 'Document'
  const title = d.title.trim()
  if (!title || title.toLowerCase() === base.toLowerCase()) return base
  return d.doc_type === 'other' || d.doc_type === 'certificate' ? title : `${base}: ${title}`
}

/**
 * Only the last 4 characters of a number, for lists and the digest:
 * "•••• 4567". The full number shows only in the editor.
 */
export function maskNumber(n: string): string {
  const v = (n || '').replace(/\s+/g, '')
  if (!v) return ''
  if (v.length <= 4) return '••••'
  return `•••• ${v.slice(-4)}`
}

/** The expected documents (Emirates ID, passport, visa, labour card) not on file yet. */
export function missingDocs(docs: Pick<HrDocument, 'doc_type'>[]): HrDocType[] {
  const have = new Set(docs.map((d) => d.doc_type))
  return HR_DOC_EXPECTED.filter((t) => !have.has(t))
}

const ORDER = new Map(HR_DOC_TYPES.map((t, i) => [t, i]))

/** Type order (ID first), then soonest expiry. */
export function sortDocs<T extends Pick<HrDocument, 'doc_type' | 'expires_on' | 'title'>>(docs: T[]): T[] {
  return [...docs].sort(
    (a, b) =>
      (ORDER.get(a.doc_type) ?? 99) - (ORDER.get(b.doc_type) ?? 99) ||
      (a.expires_on || '9999').localeCompare(b.expires_on || '9999') ||
      a.title.localeCompare(b.title),
  )
}

/**
 * Only the newest document of each type and title counts for expiry: an old
 * passport that was renewed (a newer one with a later expiry is on file) is
 * not a reminder any more.
 */
export function currentDocs<T extends Pick<HrDocument, 'doc_type' | 'title' | 'expires_on'>>(docs: T[]): T[] {
  const best = new Map<string, T>()
  for (const d of docs) {
    const key = `${d.doc_type}|${d.doc_type === 'certificate' || d.doc_type === 'other' ? d.title.trim().toLowerCase() : ''}`
    const prev = best.get(key)
    if (!prev || (d.expires_on || '9999') > (prev.expires_on || '9999')) best.set(key, d)
  }
  return docs.filter((d) => {
    const key = `${d.doc_type}|${d.doc_type === 'certificate' || d.doc_type === 'other' ? d.title.trim().toLowerCase() : ''}`
    return best.get(key) === d
  })
}

export type ExpiringDoc = {
  employeeId: string
  employeeName: string
  label: string
  expiresOn: string
  days: number
  state: ExpiryState
}

/**
 * Current documents of employees still with the company that expire within
 * 60 days, or expired in the last 90, soonest first.
 */
export function expiringDocs(
  docs: Pick<HrDocument, 'employee_id' | 'doc_type' | 'title' | 'expires_on'>[],
  employees: { id: string; full_name: string; employment_status?: string; deleted_at?: string | null }[],
  today: Date = new Date(),
): ExpiringDoc[] {
  const people = new Map(
    employees.filter((e) => e.employment_status !== 'exited' && !e.deleted_at).map((e) => [e.id, e.full_name]),
  )
  const byEmployee = new Map<string, typeof docs>()
  for (const d of docs) {
    if (!people.has(d.employee_id)) continue
    const list = byEmployee.get(d.employee_id) || []
    list.push(d)
    byEmployee.set(d.employee_id, list)
  }
  const out: ExpiringDoc[] = []
  for (const [employeeId, list] of byEmployee) {
    for (const d of currentDocs(list)) {
      if (!d.expires_on) continue
      const days = daysUntil(d.expires_on, today)
      if (days > EXPIRY_SOON_DAYS || days < -90) continue
      out.push({
        employeeId,
        employeeName: people.get(employeeId) || 'Employee',
        label: docLabel(d),
        expiresOn: d.expires_on,
        days,
        state: expiryState(d.expires_on, today),
      })
    }
  }
  return out.sort((a, b) => a.days - b.days || a.employeeName.localeCompare(b.employeeName))
}

/**
 * Whether the daily digest mentions it today: on the 60, 30 and 14 day marks,
 * every day in the last 7 days, the day it expires, the day after, and once a week while it
 * stays expired (so a renewal is not forgotten, without a line every day).
 */
export function digestDue(days: number): boolean {
  if (days === 60 || days === 30 || days === 14) return true
  if (days >= 0 && days <= 7) return true
  return days < 0 && days >= -90 && (days === -1 || -days % 7 === 0)
}
