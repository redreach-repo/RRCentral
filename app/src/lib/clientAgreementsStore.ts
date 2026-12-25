import { db, isSupabaseConfigured } from './db'
import type { ChainAgreement, ChainContract, ChainInvoice, ChainObligation } from './documentChain'

export type ClientAgreements = {
  agreements: ChainAgreement[]
  contracts: ChainContract[]
  obligations: ChainObligation[]
  invoices: (ChainInvoice & { service_contract_id?: string | null })[]
  /** False when the revenue chain SQL is not on the database yet (agreements cannot be found by client). */
  linked: boolean
}

type Row = Record<string, unknown> & { id: string; deleted_at?: string | null }

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<{ data: T[]; failed: boolean }> {
  try {
    const { data, error } = await query
    if (error) return { data: [], failed: true }
    return { data: ((data || []) as (T & Row)[]).filter((r) => !r.deleted_at), failed: false }
  } catch {
    return { data: [], failed: true }
  }
}

/**
 * Agreements and service contracts of one client (and of the records merged
 * into it), with what is needed for chain badges. Best effort: anything the
 * role cannot read, or SQL not yet on the database, just adds nothing.
 */
export async function loadClientAgreements(clientId: string): Promise<ClientAgreements> {
  const empty: ClientAgreements = { agreements: [], contracts: [], obligations: [], invoices: [], linked: true }
  if (!isSupabaseConfigured() || !clientId) return empty
  const merged = await rows<{ id: string }>(db.from('clients').select('id').eq('merged_into', clientId))
  const ids = [clientId, ...merged.data.map((m) => m.id)]
  const [agr, con] = await Promise.all([
    rows<ChainAgreement>(db.from('legal_documents').select('*').in('client_id', ids).order('created_at', { ascending: false })),
    rows<ChainContract>(db.from('service_contracts').select('*').in('client_id', ids).order('start_date', { ascending: false })),
  ])
  const agreementIds = agr.data.map((a) => a.id)
  const contractIds = con.data.map((c) => c.id)
  const [obl, inv] = await Promise.all([
    agreementIds.length
      ? rows<ChainObligation>(db.from('contract_obligations').select('*').in('legal_document_id', agreementIds))
      : Promise.resolve({ data: [] as ChainObligation[], failed: false }),
    contractIds.length
      ? rows<ChainInvoice & { service_contract_id?: string | null }>(
          db.from('invoices').select('id, reference_number, status, service_contract_id').in('service_contract_id', contractIds),
        )
      : Promise.resolve({ data: [] as (ChainInvoice & { service_contract_id?: string | null })[], failed: false }),
  ])
  return { agreements: agr.data, contracts: con.data, obligations: obl.data, invoices: inv.data, linked: !agr.failed }
}
