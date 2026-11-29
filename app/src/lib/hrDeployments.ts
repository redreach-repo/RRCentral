/**
 * Client work of HR employees: the service contracts each employee is
 * nominated under (contract_personnel.employee_id, see
 * supabase/migrations/20261348090000_contract_personnel_hr_link.sql), with the
 * client, dates and the terms in force. Passport numbers are never part of it.
 */
import { personStatus, termsOf, termsOn, type ContractPerson, type PersonTerms } from './contractPersonnel'

export type DeploymentContract = {
  id: string
  client_id: string
  contract_number: string
  title: string
}

export type Deployment = {
  personnelId: string
  contractId: string
  contractNumber: string
  contractTitle: string
  clientId: string
  clientName: string
  /** The name as nominated (exactly as on the passport). */
  legalName: string
  start: string
  end: string | null
  status: 'Active' | 'Ended' | 'Archived'
  /** Terms today, or the last ones when the assignment has ended. */
  role: string
  monthlyRate: number | null
  currency: string
}

/** Every deployment of each linked employee, by employee id; active first, then newest start. */
export function deploymentsByEmployee(
  people: ContractPerson[],
  terms: PersonTerms[],
  contracts: DeploymentContract[],
  clientNames: Map<string, string>,
  today: string,
): Map<string, Deployment[]> {
  const contractById = new Map(contracts.map((c) => [c.id, c]))
  const out = new Map<string, Deployment[]>()
  for (const p of people) {
    if (!p.employee_id) continue
    const c = contractById.get(p.contract_id)
    const history = termsOf(p.id, terms)
    const t = termsOn(history, today) || history[history.length - 1] || null
    const row: Deployment = {
      personnelId: p.id,
      contractId: p.contract_id,
      contractNumber: c?.contract_number || '',
      contractTitle: c?.title || '',
      clientId: c?.client_id || '',
      clientName: (c && clientNames.get(c.client_id)) || 'Client',
      legalName: p.full_legal_name,
      start: p.assignment_start,
      end: p.assignment_end,
      status: personStatus(p, today),
      role: t?.role_title || '',
      monthlyRate: t ? Number(t.monthly_rate) || 0 : null,
      currency: t?.currency || '',
    }
    const list = out.get(p.employee_id) || []
    list.push(row)
    out.set(p.employee_id, list)
  }
  const rank = (s: Deployment['status']) => (s === 'Active' ? 0 : s === 'Ended' ? 1 : 2)
  for (const list of out.values()) {
    list.sort((a, b) => rank(a.status) - rank(b.status) || b.start.localeCompare(a.start))
  }
  return out
}

/** Nominated people (not archived) not linked to any HR employee yet. */
export function unlinkedCount(people: ContractPerson[]): number {
  return people.filter((p) => !p.employee_id && !p.deleted_at).length
}
