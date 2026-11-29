/** Reads and writes service contracts (supabase/migrations/20261343090000_service_contracts.sql). */
import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import type { ContractInvoiceRef, ContractRow, ServiceContract } from './serviceContracts'

export type ContractsLoad = {
  contracts: ServiceContract[]
  /** Invoices linked to a contract. */
  invoices: ContractInvoiceRef[]
  /** false until the service contracts SQL is run on the database. */
  ready: boolean
}

const EMPTY: ContractsLoad = { contracts: [], invoices: [], ready: false }
const notReady = (e: unknown) => isMissingRelationError(e) || isUndefinedColumnError(e)

const toContract = (r: ServiceContract): ServiceContract => ({ ...r, fee_amount: Number(r.fee_amount) || 0 })

/** Every contract the signed-in user can see (archived ones too) and the invoices raised against them. */
export async function loadServiceContracts(): Promise<ContractsLoad> {
  if (!isSupabaseConfigured()) return EMPTY
  const [c, i] = await Promise.all([
    db.from('service_contracts').select('*').order('start_date', { ascending: false }),
    db
      .from('invoices')
      .select('id, reference_number, date, amount, status, payment_status, service_contract_id, service_period_start, service_period_end, deleted_at')
      .not('service_contract_id', 'is', null),
  ])
  const err = c.error || i.error
  if (err) {
    if (notReady(err)) return EMPTY
    throw err
  }
  return {
    contracts: ((c.data || []) as ServiceContract[]).map(toContract),
    invoices: ((i.data || []) as ContractInvoiceRef[]).map((r) => ({ ...r, amount: Number(r.amount) || 0 })),
    ready: true,
  }
}

/** Live contracts for the invoice form's picker; empty when the SQL is not run yet. */
export async function listContractsForInvoicing(): Promise<ServiceContract[]> {
  try {
    const r = await loadServiceContracts()
    return r.contracts.filter((c) => !c.deleted_at && c.status !== 'cancelled' && c.status !== 'draft')
  } catch {
    return []
  }
}

/** Invoices already linked to this contract for a period starting that day (to warn about a second one). */
export async function invoicesForContractPeriod(contractId: string, periodStart: string): Promise<ContractInvoiceRef[]> {
  const { data, error } = await db
    .from('invoices')
    .select('id, reference_number, date, amount, status, payment_status, service_contract_id, service_period_start, service_period_end, deleted_at')
    .eq('service_contract_id', contractId)
    .eq('service_period_start', periodStart)
  if (error) return []
  return ((data || []) as ContractInvoiceRef[]).filter((r) => !r.deleted_at && !/cancel/i.test(r.status || ''))
}

export async function saveServiceContract(id: string | null, row: ContractRow): Promise<ServiceContract> {
  const q = id
    ? db.from('service_contracts').update(row).eq('id', id).select('*').single()
    : db.from('service_contracts').insert(row).select('*').single()
  const { data, error } = await q
  if (error) throw error
  return toContract(data as ServiceContract)
}

/** Archive (or bring back) a contract. Its invoices keep their link. */
export async function archiveServiceContract(id: string, archived: boolean): Promise<void> {
  const { error } = await db
    .from('service_contracts')
    .update({ deleted_at: archived ? new Date().toISOString() : null })
    .eq('id', id)
  if (error) throw error
}
