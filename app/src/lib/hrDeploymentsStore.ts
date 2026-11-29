/** Loads the client work of HR employees (see hrDeployments.ts). Managers and admins only, like HR. */
import { format } from 'date-fns'
import { db, isSupabaseConfigured } from './db'
import { loadContractPeople } from './contractPersonnelStore'
import {
  billedByEmployee,
  deploymentsByEmployee,
  unlinkedCount,
  type BilledRow,
  type Deployment,
  type DeploymentContract,
} from './hrDeployments'
import { isUndefinedColumnError } from './errors'
import { serviceHistoryRows, type HistoryInvoice, type HistoryLine, type HistoryRow } from './serviceHistory'

export type HrDeploymentsLoad = {
  byEmployee: Map<string, Deployment[]>
  /** Invoice lines (and credit notes) for each employee's work, newest month first. */
  billed: Map<string, BilledRow[]>
  /** Nominated people not linked to an HR employee yet. */
  unlinked: number
  /** false until the contract personnel and HR link SQL is run. */
  ready: boolean
}

const EMPTY: HrDeploymentsLoad = { byEmployee: new Map(), billed: new Map(), unlinked: 0, ready: false }

/**
 * Invoice lines that carry one of these people's ids, with their invoices (and
 * the invoices credit notes credit, for the service period). Empty until the
 * person link on invoice lines is set up.
 */
async function loadBilledHistory(people: { id: string; full_legal_name: string }[]) {
  const history = new Map<string, HistoryRow[]>()
  const personnelIds = people.map((p) => p.id)
  if (!personnelIds.length) return history
  const ln = await db
    .from('line_items')
    .select('reference, line_no, description, qty, unit_price, amount, vat_amount, line_total, personnel_id')
    .eq('doc_type', 'Invoice')
    .in('personnel_id', personnelIds)
  if (ln.error) {
    if (isUndefinedColumnError(ln.error)) return history
    throw ln.error
  }
  const lines = (ln.data || []) as HistoryLine[]
  const refs = [...new Set(lines.map((l) => l.reference))]
  if (!refs.length) return history
  const inv = await db.from('invoices').select('*').in('reference_number', refs)
  if (inv.error) throw inv.error
  const invoices = (inv.data || []) as HistoryInvoice[]
  const have = new Set(invoices.map((i) => i.id))
  const originals = [...new Set(invoices.map((i) => i.credits_invoice_id).filter((id): id is string => !!id && !have.has(id)))]
  if (originals.length) {
    const o = await db.from('invoices').select('*').in('id', originals)
    if (o.error) throw o.error
    invoices.push(...((o.data || []) as HistoryInvoice[]))
  }
  for (const p of people) {
    const mine = lines.filter((l) => l.personnel_id === p.id)
    if (mine.length) history.set(p.id, serviceHistoryRows(p, invoices, mine, []))
  }
  return history
}

export async function loadHrDeployments(): Promise<HrDeploymentsLoad> {
  if (!isSupabaseConfigured()) return EMPTY
  const r = await loadContractPeople()
  if (!r.ready) return EMPTY
  // The HR link column comes with 20261348090000; rows without it mean that SQL is not run yet.
  if (r.people.length && !r.people.some((p) => 'employee_id' in p)) return EMPTY
  const contractIds = [...new Set(r.people.filter((p) => p.employee_id).map((p) => p.contract_id))]
  let contracts: DeploymentContract[] = []
  const clientNames = new Map<string, string>()
  if (contractIds.length) {
    const c = await db.from('service_contracts').select('id, client_id, contract_number, title').in('id', contractIds)
    if (c.error) throw c.error
    contracts = (c.data || []) as DeploymentContract[]
    const clientIds = [...new Set(contracts.map((x) => x.client_id))]
    if (clientIds.length) {
      const k = await db.from('clients').select('id, company_name').in('id', clientIds)
      if (k.error) throw k.error
      for (const row of (k.data || []) as { id: string; company_name: string }[]) clientNames.set(row.id, row.company_name)
    }
  }
  const today = format(new Date(), 'yyyy-MM-dd')
  const linked = r.people.filter((p) => p.employee_id)
  const byEmployee = deploymentsByEmployee(r.people, r.terms, contracts, clientNames, today)
  const history = await loadBilledHistory(linked)
  return {
    byEmployee,
    billed: billedByEmployee(linked, byEmployee, history),
    unlinked: unlinkedCount(r.people),
    ready: true,
  }
}
