/**
 * Client work of HR employees: the service contracts each employee is
 * nominated under (contract_personnel.employee_id, see
 * supabase/migrations/20261348090000_contract_personnel_hr_link.sql), with the
 * client, dates and the terms in force. Passport numbers are never part of it.
 */
import { personStatus, termsOf, termsOn, type ContractPerson, type PersonTerms } from './contractPersonnel'
import { round2 } from './money'
import type { HistoryRow } from './serviceHistory'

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

/* ---------- what was invoiced for each employee ---------- */

export type BilledRow = {
  personnelId: string
  clientName: string
  contractNumber: string
  /** Invoice or credit note number. */
  ref: string
  kind: 'invoice' | 'credit_note'
  /** First day of the service month (period start, else document date), YYYY-MM-01. */
  month: string
  date: string
  currency: string
  /** Before VAT; negative on a credit note. */
  net: number
}

/**
 * Invoiced lines (and credit notes) per employee, newest month first. `history`
 * is serviceHistoryRows for each nominated person, by person id; drafts and
 * cancelled invoices are already left out there.
 */
export function billedByEmployee(
  people: Pick<ContractPerson, 'id' | 'employee_id'>[],
  deployments: Map<string, Deployment[]>,
  history: Map<string, HistoryRow[]>,
): Map<string, BilledRow[]> {
  const deployment = new Map<string, Deployment>()
  for (const list of deployments.values()) for (const d of list) deployment.set(d.personnelId, d)
  const out = new Map<string, BilledRow[]>()
  for (const p of people) {
    if (!p.employee_id) continue
    const d = deployment.get(p.id)
    const rows = (history.get(p.id) || []).map(
      (r): BilledRow => ({
        personnelId: p.id,
        clientName: d?.clientName || 'Client',
        contractNumber: d?.contractNumber || '',
        ref: r.ref,
        kind: r.kind,
        month: `${(r.periodStart || r.date).slice(0, 7)}-01`,
        date: r.date,
        currency: r.currency,
        net: r.net,
      }),
    )
    if (!rows.length) continue
    out.set(p.employee_id, [...(out.get(p.employee_id) || []), ...rows])
  }
  for (const list of out.values()) {
    list.sort((a, b) => b.month.localeCompare(a.month) || b.date.localeCompare(a.date) || b.ref.localeCompare(a.ref))
  }
  return out
}

/** Net billed per currency (credit notes taken off). */
export function billedTotals(rows: BilledRow[]): { currency: string; net: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.currency, round2((m.get(r.currency) || 0) + r.net))
  return [...m.entries()].map(([currency, net]) => ({ currency, net }))
}
