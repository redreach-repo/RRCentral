/** Reads and saves employee file documents (hr_employee_documents). Managers and admins only, like HR. */
import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError } from './errors'
import type { HrDocType, HrDocument } from './hrDocuments'

export type HrDocumentsLoad = {
  docs: HrDocument[]
  /** false until supabase-sql/hr-employee-documents.sql is run. */
  ready: boolean
}

const COLUMNS =
  'id, employee_id, doc_type, title, doc_number, issued_on, expires_on, file_url, file_name, notes, created_by, created_at, updated_at'

/** Every document (all employees), for the expiry list and each person's file. */
export async function loadHrDocuments(): Promise<HrDocumentsLoad> {
  if (!isSupabaseConfigured()) return { docs: [], ready: false }
  const all: HrDocument[] = []
  // PostgREST returns at most 1000 rows at a time.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('hr_employee_documents')
      .select(COLUMNS)
      .order('employee_id')
      .order('id')
      .range(from, from + 999)
    if (error) {
      if (isMissingRelationError(error)) return { docs: [], ready: false }
      throw error
    }
    const rows = (data || []) as HrDocument[]
    all.push(...rows)
    if (rows.length < 1000) break
  }
  return { docs: all, ready: true }
}

export type HrDocumentInput = {
  employee_id: string
  doc_type: HrDocType
  title: string
  doc_number: string
  issued_on: string | null
  expires_on: string | null
  file_url: string
  notes: string
}

export async function saveHrDocument(input: HrDocumentInput, id?: string): Promise<HrDocument> {
  const q = id
    ? db.from('hr_employee_documents').update(input).eq('id', id)
    : db.from('hr_employee_documents').insert(input)
  const { data, error } = await q.select(COLUMNS).single()
  if (error) throw error
  return data as HrDocument
}

export async function deleteHrDocument(id: string): Promise<void> {
  const { error } = await db.from('hr_employee_documents').delete().eq('id', id)
  if (error) throw error
}
