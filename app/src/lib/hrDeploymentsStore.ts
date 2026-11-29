/** Loads the client work of HR employees (see hrDeployments.ts). Managers and admins only, like HR. */
import { format } from 'date-fns'
import { db, isSupabaseConfigured } from './db'
import { loadContractPeople } from './contractPersonnelStore'
import { deploymentsByEmployee, unlinkedCount, type Deployment, type DeploymentContract } from './hrDeployments'

export type HrDeploymentsLoad = {
  byEmployee: Map<string, Deployment[]>
  /** Nominated people not linked to an HR employee yet. */
  unlinked: number
  /** false until the contract personnel and HR link SQL is run. */
  ready: boolean
}

const EMPTY: HrDeploymentsLoad = { byEmployee: new Map(), unlinked: 0, ready: false }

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
  return {
    byEmployee: deploymentsByEmployee(r.people, r.terms, contracts, clientNames, today),
    unlinked: unlinkedCount(r.people),
    ready: true,
  }
}
