/**
 * Nominated personnel on a service contract (supabase/migrations/20261345090000_contract_personnel.sql).
 * A person's role, basis and monthly rate are dated terms: a change is a new row
 * from a date, and the old row is closed the day before. Nothing is overwritten.
 */
import { round2 } from './money'

export const ENGAGEMENT_BASES = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
] as const
export type EngagementBasis = (typeof ENGAGEMENT_BASES)[number]['value']

export interface ContractPerson {
  id: string
  tenant_id?: string
  contract_id: string
  /** Exactly as on the passport. */
  full_legal_name: string
  nationality: string
  assignment_start: string
  /** null while ongoing. */
  assignment_end: string | null
  notes: string
  created_by: string
  created_at: string
  updated_at: string
  deleted_at?: string | null
}

export interface PersonTerms {
  id: string
  personnel_id: string
  effective_from: string
  /** Set by the database when later terms start; null = current. */
  effective_to: string | null
  role_title: string
  engagement_basis: EngagementBasis
  hours_per_week: number | null
  monthly_rate: number
  currency: string
  nomination_date: string | null
  nomination_ref: string
  created_by: string
  created_at: string
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

export const basisLabel = (b: string) => ENGAGEMENT_BASES.find((x) => x.value === b)?.label || b

/** "Full-time" or "Part-time, 20 h/week". */
export function engagementText(t: Pick<PersonTerms, 'engagement_basis' | 'hours_per_week'>): string {
  if (t.engagement_basis === 'part_time' && t.hours_per_week) return `Part-time, ${Number(t.hours_per_week)} h/week`
  return basisLabel(t.engagement_basis)
}

/** The person's terms, oldest first. */
export function termsOf(personId: string, terms: PersonTerms[]): PersonTerms[] {
  return terms.filter((t) => t.personnel_id === personId).sort((a, b) => a.effective_from.localeCompare(b.effective_from))
}

/** The terms in force on a day, if any. */
export function termsOn(personTerms: PersonTerms[], day: string): PersonTerms | null {
  return personTerms.find((t) => t.effective_from <= day && (!t.effective_to || t.effective_to >= day)) || null
}

/** The latest terms (the current ones, or the last before the person ended). */
export function latestTerms(personTerms: PersonTerms[]): PersonTerms | null {
  return personTerms.length ? personTerms.reduce((a, b) => (b.effective_from > a.effective_from ? b : a)) : null
}

/** Whether the person's assignment overlaps a period. */
export function activeInPeriod(
  p: Pick<ContractPerson, 'assignment_start' | 'assignment_end' | 'deleted_at'>,
  start: string,
  end: string,
): boolean {
  if (p.deleted_at) return false
  return p.assignment_start <= end && (!p.assignment_end || p.assignment_end >= start)
}

/** Ongoing / ended by a day. */
export function personStatus(p: Pick<ContractPerson, 'assignment_end' | 'deleted_at'>, today: string): 'Active' | 'Ended' | 'Archived' {
  if (p.deleted_at) return 'Archived'
  if (p.assignment_end && p.assignment_end < today) return 'Ended'
  return 'Active'
}

/* ---------- forms ---------- */

export type PersonForm = {
  full_legal_name: string
  nationality: string
  assignment_start: string
  assignment_end: string
  notes: string
  /** Managers and admins only; saved in a separate private table. */
  passport_no: string
}

export type TermsForm = {
  effective_from: string
  role_title: string
  engagement_basis: EngagementBasis
  hours_per_week: string
  monthly_rate: string
  currency: string
  nomination_date: string
  nomination_ref: string
}

export type PersonRow = Pick<
  ContractPerson,
  'contract_id' | 'full_legal_name' | 'nationality' | 'assignment_start' | 'assignment_end' | 'notes'
>
export type TermsRow = Omit<PersonTerms, 'id' | 'effective_to' | 'created_by' | 'created_at'>

export function emptyPersonForm(start: string): PersonForm {
  return { full_legal_name: '', nationality: '', assignment_start: start, assignment_end: '', notes: '', passport_no: '' }
}

export function personToForm(p: ContractPerson, passportNo = ''): PersonForm {
  return {
    full_legal_name: p.full_legal_name,
    nationality: p.nationality || '',
    assignment_start: p.assignment_start,
    assignment_end: p.assignment_end || '',
    notes: p.notes || '',
    passport_no: passportNo,
  }
}

export function emptyTermsForm(from: string, currency = 'AED', prev?: PersonTerms | null): TermsForm {
  return {
    effective_from: from,
    role_title: prev?.role_title || '',
    engagement_basis: prev?.engagement_basis || 'full_time',
    hours_per_week: prev?.hours_per_week ? String(Number(prev.hours_per_week)) : '',
    monthly_rate: prev ? String(prev.monthly_rate) : '',
    currency: prev?.currency || currency,
    nomination_date: '',
    nomination_ref: '',
  }
}

type Parsed<T> = { ok: true; row: T } | { ok: false; error: string }

export function parsePersonForm(contractId: string, f: PersonForm): Parsed<PersonRow & { passport_no: string }> {
  const name = f.full_legal_name.trim().replace(/\s+/g, ' ')
  if (!name) return { ok: false, error: 'Enter the full legal name exactly as on the passport.' }
  if (!ISO.test(f.assignment_start)) return { ok: false, error: 'Enter the assignment start date.' }
  if (f.assignment_end && !ISO.test(f.assignment_end)) return { ok: false, error: 'The assignment end is not a date.' }
  if (f.assignment_end && f.assignment_end < f.assignment_start) {
    return { ok: false, error: 'The assignment ends before it starts.' }
  }
  return {
    ok: true,
    row: {
      contract_id: contractId,
      full_legal_name: name,
      nationality: f.nationality.trim(),
      assignment_start: f.assignment_start,
      assignment_end: f.assignment_end || null,
      notes: f.notes.trim(),
      passport_no: f.passport_no.replace(/\s+/g, '').toUpperCase(),
    },
  }
}

/**
 * Checks new terms. `latest` is the person's current latest terms: new terms
 * must start after them (history is only added to, never rewritten).
 */
export function parseTermsForm(
  personId: string,
  f: TermsForm,
  person: Pick<ContractPerson, 'assignment_start' | 'assignment_end'>,
  latest: PersonTerms | null,
): Parsed<TermsRow> {
  if (!ISO.test(f.effective_from)) return { ok: false, error: 'Enter the date these terms start.' }
  if (f.effective_from < person.assignment_start) return { ok: false, error: 'Terms cannot start before the assignment.' }
  if (person.assignment_end && f.effective_from > person.assignment_end) {
    return { ok: false, error: 'Terms cannot start after the assignment ends.' }
  }
  if (latest && f.effective_from <= latest.effective_from) {
    return { ok: false, error: `New terms must start after ${latest.effective_from}, when the current terms began.` }
  }
  if (!f.role_title.trim()) return { ok: false, error: 'Enter the job title or role.' }
  let hours: number | null = null
  if (f.engagement_basis === 'part_time') {
    hours = Number(f.hours_per_week.trim())
    if (!f.hours_per_week.trim() || !Number.isFinite(hours) || hours <= 0 || hours > 168) {
      return { ok: false, error: 'Part-time needs the hours per week (1 to 168).' }
    }
  }
  const rate = Number(f.monthly_rate.replace(/,/g, '').trim())
  if (!f.monthly_rate.trim() || !Number.isFinite(rate) || rate < 0) {
    return { ok: false, error: 'The monthly rate must be a number, 0 or more.' }
  }
  const currency = f.currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Currency is a 3 letter code, such as AED or USD.' }
  if (f.nomination_date && !ISO.test(f.nomination_date)) return { ok: false, error: 'Check the nomination date.' }
  return {
    ok: true,
    row: {
      personnel_id: personId,
      effective_from: f.effective_from,
      role_title: f.role_title.trim(),
      engagement_basis: f.engagement_basis,
      hours_per_week: hours,
      monthly_rate: round2(rate),
      currency,
      nomination_date: f.nomination_date || null,
      nomination_ref: f.nomination_ref.trim(),
    },
  }
}
