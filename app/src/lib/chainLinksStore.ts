import { db } from './db'
import { isUndefinedColumnError } from './errors'

/**
 * Setting the Phase 2D revenue chain links (20261361090000_revenue_chain.sql).
 * Each table's own access rules decide who may change a link; the database
 * refuses a link to another company's record.
 */

export const CHAIN_SQL_NOTE = 'Run the revenue chain SQL (20261361090000) in Supabase first.'

function friendly(error: unknown): never {
  if (isUndefinedColumnError(error)) throw new Error(CHAIN_SQL_NOTE)
  throw error
}

export type QuoteChoice = { id: string; reference_number: string; status: string; date: string | null }
export type AgreementChoice = { id: string; title: string; status: string; agreement_number?: string }

/** Quotes of the agreement's client (by client record, else by the company name). */
export async function listQuoteChoices(input: { clientId?: string | null; company: string }): Promise<QuoteChoice[]> {
  let q = db.from('quotations').select('id, reference_number, status, date').order('date', { ascending: false }).limit(100)
  if (input.clientId) q = q.eq('client_id', input.clientId)
  else if (input.company.trim()) q = q.ilike('client', input.company.trim().replace(/[%_\\]/g, (m) => `\\${m}`))
  else return []
  const { data, error } = await q
  if (error) return []
  return ((data || []) as QuoteChoice[]).filter((r) => r.reference_number)
}

/** Agreements of the contract's client that are not void. */
export async function listAgreementChoices(clientId: string): Promise<AgreementChoice[]> {
  if (!clientId) return []
  const { data, error } = await db
    .from('legal_documents')
    .select('*')
    .eq('client_id', clientId)
    .neq('status', 'void')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return []
  return (data || []) as AgreementChoice[]
}

export async function linkAgreementQuote(agreementId: string, quotationId: string | null): Promise<void> {
  const { error } = await db.from('legal_documents').update({ quotation_id: quotationId }).eq('id', agreementId)
  if (error) friendly(error)
}

export async function linkContractAgreement(contractId: string, legalDocumentId: string | null): Promise<void> {
  const { error } = await db.from('service_contracts').update({ legal_document_id: legalDocumentId }).eq('id', contractId)
  if (error) friendly(error)
}

export async function linkObligationInvoice(obligationId: string, invoiceId: string | null): Promise<void> {
  const { error } = await db.from('contract_obligations').update({ invoice_id: invoiceId }).eq('id', obligationId)
  if (error) friendly(error)
}
