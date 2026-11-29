/** Reads and writes nominated personnel (supabase/migrations/20261345090000_contract_personnel.sql). */
import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import type { ContractPerson, PersonRow, PersonTerms, TermsRow } from './contractPersonnel'

export type PeopleLoad = {
  people: ContractPerson[]
  terms: PersonTerms[]
  /** false until the contract personnel SQL is run on the database. */
  ready: boolean
}

const EMPTY: PeopleLoad = { people: [], terms: [], ready: false }
const notReady = (e: unknown) => isMissingRelationError(e) || isUndefinedColumnError(e)

const toTerms = (r: PersonTerms): PersonTerms => ({
  ...r,
  monthly_rate: Number(r.monthly_rate) || 0,
  hours_per_week: r.hours_per_week == null ? null : Number(r.hours_per_week),
})

/** People on the given contracts (all contracts when none are given) and their dated terms. */
export async function loadContractPeople(contractIds?: string[]): Promise<PeopleLoad> {
  if (!isSupabaseConfigured()) return EMPTY
  let q = db.from('contract_personnel').select('*').order('assignment_start', { ascending: true })
  if (contractIds) {
    if (!contractIds.length) return { ...EMPTY, ready: true }
    q = q.in('contract_id', contractIds)
  }
  const p = await q
  if (p.error) {
    if (notReady(p.error)) return EMPTY
    throw p.error
  }
  const people = (p.data || []) as ContractPerson[]
  if (!people.length) return { people, terms: [], ready: true }
  const t = await db
    .from('contract_personnel_terms')
    .select('*')
    .in(
      'personnel_id',
      people.map((x) => x.id),
    )
    .order('effective_from', { ascending: true })
  if (t.error) {
    if (notReady(t.error)) return EMPTY
    throw t.error
  }
  return { people, terms: ((t.data || []) as PersonTerms[]).map(toTerms), ready: true }
}

/** Adds a person with their first terms. */
export async function addContractPerson(row: PersonRow, first: Omit<TermsRow, 'personnel_id'>): Promise<ContractPerson> {
  const { data, error } = await db.from('contract_personnel').insert(row).select('*').single()
  if (error) throw error
  const person = data as ContractPerson
  const t = await db.from('contract_personnel_terms').insert({ ...first, personnel_id: person.id })
  if (t.error) {
    // Do not leave a person without terms behind.
    await db.from('contract_personnel').delete().eq('id', person.id)
    throw t.error
  }
  return person
}

/** Name, nationality, assignment dates and notes. Terms are never edited here. */
export async function updateContractPerson(id: string, row: Omit<PersonRow, 'contract_id'>): Promise<void> {
  const { error } = await db.from('contract_personnel').update(row).eq('id', id)
  if (error) throw error
}

export async function archiveContractPerson(id: string, archived: boolean): Promise<void> {
  const { error } = await db
    .from('contract_personnel')
    .update({ deleted_at: archived ? new Date().toISOString() : null })
    .eq('id', id)
  if (error) throw error
}

/** New terms from a date; the database closes the previous terms the day before. */
export async function addPersonTerms(row: TermsRow): Promise<void> {
  const { error } = await db.from('contract_personnel_terms').insert(row)
  if (error) throw error
}

/** Removes the latest terms (a mistake); the ones before become current again. Managers and admins only. */
export async function removeLatestTerms(id: string): Promise<void> {
  const { data, error } = await db.from('contract_personnel_terms').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Only a manager or admin can remove terms.')
}

/** Passport number (managers and admins only; empty for anyone else). Never printed on invoices. */
export async function getPassportNo(personId: string): Promise<string> {
  const { data, error } = await db
    .from('contract_personnel_passports')
    .select('passport_no')
    .eq('personnel_id', personId)
    .maybeSingle()
  if (error) return ''
  return (data as { passport_no?: string } | null)?.passport_no || ''
}

export async function savePassportNo(personId: string, passportNo: string): Promise<void> {
  const { error } = await db
    .from('contract_personnel_passports')
    .upsert({ personnel_id: personId, passport_no: passportNo }, { onConflict: 'personnel_id' })
  if (error) throw error
}
