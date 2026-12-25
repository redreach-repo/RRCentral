import { db } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'
import type { SalesCollateral } from './salesCollateral'

/**
 * Loads for the Vault and Renewals screen. Every source is best effort: a
 * table the role cannot read (HR for Sales, company papers for non-admins)
 * returns nothing, and missing SQL is reported so the screen can say so.
 */

type Row = Record<string, unknown> & { id: string }

async function read<T = Row>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<{ rows: T[]; missing: boolean }> {
  try {
    const { data, error } = await query
    if (error) return { rows: [], missing: isMissingRelationError(error) || isUndefinedColumnError(error) }
    return { rows: (data || []) as T[], missing: false }
  } catch {
    return { rows: [], missing: false }
  }
}

export type VaultData = {
  company: Row[]
  hr: Row[]
  hrEmployees: Row[]
  legal: Row[]
  contracts: Row[]
  clientNames: Record<string, string>
  collateral: SalesCollateral[]
  /** The vault SQL (20261362090000) is not on the database yet. */
  needsSql: boolean
}

export async function loadVault(opts: { company: boolean; hr: boolean }): Promise<VaultData> {
  const [company, hr, legal, contracts, collateral] = await Promise.all([
    opts.company
      ? read(db.from('company_documents').select('id, category, title, expires_on, drive_url, deleted_at').not('expires_on', 'is', null))
      : Promise.resolve({ rows: [], missing: false }),
    opts.hr
      ? read(db.from('hr_employee_documents').select('id, employee_id, doc_type, title, expires_on').not('expires_on', 'is', null))
      : Promise.resolve({ rows: [], missing: false }),
    read(db.from('legal_documents').select('*').order('created_at', { ascending: false }).limit(1000)),
    read(db.from('service_contracts').select('id, title, status, end_date, client_id, deleted_at').not('end_date', 'is', null)),
    read<SalesCollateral>(db.from('sales_collateral').select('*').order('updated_at', { ascending: false })),
  ])
  const hrEmployees = hr.rows.length
    ? (await read(db.from('hr_employees').select('id, full_name, employment_status, deleted_at'))).rows
    : []
  const clientIds = [...new Set(contracts.rows.map((c) => String(c.client_id || '')).filter(Boolean))]
  const clients = clientIds.length ? (await read(db.from('clients').select('id, company_name').in('id', clientIds))).rows : []
  return {
    company: company.rows,
    hr: hr.rows,
    hrEmployees,
    legal: legal.rows,
    contracts: contracts.rows,
    clientNames: Object.fromEntries(clients.map((c) => [String(c.id), String(c.company_name || '')])),
    collateral: collateral.rows,
    needsSql: collateral.missing,
  }
}

export async function saveCollateral(
  id: string | null,
  row: Pick<SalesCollateral, 'title' | 'category' | 'divisions' | 'tags' | 'file_url' | 'description' | 'review_on'>,
): Promise<void> {
  const { error } = id ? await db.from('sales_collateral').update(row).eq('id', id) : await db.from('sales_collateral').insert(row)
  if (error) throw error
}

export async function archiveCollateral(id: string, archived: boolean): Promise<void> {
  const { error } = await db.from('sales_collateral').update({ deleted_at: archived ? new Date().toISOString() : null }).eq('id', id)
  if (error) throw error
}

/** End date for renewals on a contract or NDA (vault row). */
export async function setLegalEndDate(id: string, endDate: string | null): Promise<void> {
  const { error } = await db.from('legal_documents').update({ end_date: endDate }).eq('id', id)
  if (error) {
    if (isUndefinedColumnError(error)) throw new Error('Run the vault SQL (20261362090000) in Supabase first.')
    throw error
  }
}
