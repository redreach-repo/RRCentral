import { db } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import type { AgreementStatus, AgreementType } from './agreements'
import type { AgreementSettings, LegalDocument, LegalDocumentComment } from './types'

function check(result: { error: unknown }) {
  if (result.error) throw result.error
}

/** True until 20261359090000_agreements_lifecycle.sql is run. */
function notReady(error: unknown): boolean {
  return isMissingRelationError(error) || isUndefinedColumnError(error)
}

export type AgreementList = { rows: LegalDocument[]; missingSetup: boolean }

/** Latest version of every agreement (older versions are in the version history). */
export async function listAgreements(filter: { type?: string; status?: string; search?: string } = {}): Promise<AgreementList> {
  let q = db
    .from('legal_documents')
    .select('*')
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
    .limit(500)
  if (filter.type) q = q.eq('doc_type', filter.type)
  if (filter.status) q = q.eq('status', filter.status)
  const { data, error } = await q
  if (error) {
    if (notReady(error)) return { rows: [], missingSetup: true }
    throw error
  }
  const rows = (data || []) as LegalDocument[]
  const latest = new Map<string, LegalDocument>()
  for (const r of rows) {
    const root = r.root_document_id || r.id
    const cur = latest.get(root)
    if (!cur || (r.version_no || 1) > (cur.version_no || 1)) latest.set(root, r)
  }
  const term = (filter.search || '').trim().toLowerCase()
  const out = [...latest.values()].filter(
    (r) =>
      !term ||
      [r.agreement_number, r.company_name, r.party_name, r.title].some((v) => (v || '').toLowerCase().includes(term)),
  )
  return { rows: out, missingSetup: false }
}

export async function getAgreement(id: string): Promise<LegalDocument | null> {
  const { data, error } = await db.from('legal_documents').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return (data as LegalDocument) || null
}

export async function listVersions(rootId: string): Promise<LegalDocument[]> {
  const { data, error } = await db
    .from('legal_documents')
    .select('id, agreement_number, version_no, status, created_at, sent_at, signed_at, voided_at, created_by, root_document_id')
    .eq('root_document_id', rootId)
    .order('version_no', { ascending: false })
  if (error) {
    if (notReady(error)) return []
    throw error
  }
  return (data || []) as LegalDocument[]
}

export type NewAgreementInput = {
  docType: AgreementType
  title: string
  companyName: string
  crmId?: string
  partyName: string
  partyEmail?: string
  partyCompany?: string
  effectiveDate?: string | null
  endDate?: string | null
  commissionPct?: number | null
  commissionBasis?: string
  commissionYears?: number[]
  hrEmployeeId?: string | null
  clauseKeys: string[]
  bodyMd: string
  createdBy: string
}

/** The database gives the number (HM-CA-2026-0001), company and version. */
export async function createAgreement(input: NewAgreementInput): Promise<LegalDocument> {
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('legal_documents')
    .insert({
      id: crypto.randomUUID(),
      company_name: input.companyName.trim(),
      crm_id: input.crmId || '',
      doc_type: input.docType,
      title: input.title.trim(),
      status: 'draft',
      party_name: input.partyName.trim(),
      party_email: (input.partyEmail || '').trim(),
      party_company: (input.partyCompany || input.companyName).trim(),
      effective_date: input.effectiveDate || null,
      end_date: input.endDate || null,
      commission_pct: input.commissionPct ?? null,
      commission_basis: input.commissionBasis || '',
      commission_years: input.commissionYears || [],
      hr_employee_id: input.hrEmployeeId || null,
      clause_keys: input.clauseKeys,
      body_md: input.bodyMd,
      created_by: input.createdBy,
      created_at: now,
      updated_at: now,
    })
    .select('*')
    .maybeSingle()
  if (error) throw error
  return data as LegalDocument
}

export type AgreementPatch = Partial<{
  title: string
  party_name: string
  party_email: string
  party_company: string
  effective_date: string | null
  end_date: string | null
  commission_pct: number | null
  commission_basis: string
  commission_years: number[]
  hr_employee_id: string | null
  clause_keys: string[]
  body_md: string
  notes: string
}>

export async function updateAgreement(id: string, patch: AgreementPatch): Promise<void> {
  check(await db.from('legal_documents').update(patch).eq('id', id))
}

/** Lifecycle move; the database refuses moves that are not allowed. */
export async function setAgreementStatus(id: string, status: AgreementStatus): Promise<void> {
  check(await db.from('legal_documents').update({ status }).eq('id', id))
}

/** Copy as the next version; older unsigned versions are voided by the database. */
export async function startNewVersion(id: string): Promise<string> {
  const { data, error } = await db.rpc('rr_legal_new_version', { p_document_id: id })
  if (error) throw error
  return String(data)
}

export async function listComments(documentIds: string[]): Promise<LegalDocumentComment[]> {
  if (!documentIds.length) return []
  const { data, error } = await db
    .from('legal_document_comments')
    .select('*')
    .in('legal_document_id', documentIds)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
  if (error) {
    if (notReady(error)) return []
    throw error
  }
  return (data || []) as LegalDocumentComment[]
}

export async function addComment(input: { documentId: string; body: string; parentId?: string | null }): Promise<void> {
  const body = input.body.trim()
  if (!body) throw new Error('Write a comment first.')
  if (body.length > 4000) throw new Error('Keep a comment under 4,000 characters.')
  check(
    await db.from('legal_document_comments').insert({
      legal_document_id: input.documentId,
      parent_id: input.parentId || null,
      body,
    }),
  )
}

export async function setCommentStatus(id: string, status: 'open' | 'resolved'): Promise<void> {
  check(await db.from('legal_document_comments').update({ status }).eq('id', id))
}

export async function getAgreementSettings(): Promise<AgreementSettings | null> {
  const { data, error } = await db.from('agreement_settings').select('*').limit(1).maybeSingle()
  if (error) {
    if (notReady(error)) return null
    throw error
  }
  return (data as AgreementSettings) || null
}

export async function saveNumberPrefix(prefix: string, by: string): Promise<void> {
  const value = prefix.trim().toUpperCase()
  const current = await getAgreementSettings()
  if (current) {
    check(
      await db
        .from('agreement_settings')
        .update({ number_prefix: value, updated_by: by, updated_at: new Date().toISOString() })
        .eq('tenant_id', current.tenant_id),
    )
  } else {
    check(await db.from('agreement_settings').insert({ number_prefix: value, updated_by: by }))
  }
}
