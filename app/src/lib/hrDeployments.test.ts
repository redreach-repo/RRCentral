import { describe, expect, it } from 'vitest'
import { billedByEmployee, billedTotals, deploymentsByEmployee, unlinkedCount } from './hrDeployments'
import type { ContractPerson, PersonTerms } from './contractPersonnel'

function person(p: Partial<ContractPerson>): ContractPerson {
  return {
    id: 'p1',
    contract_id: 'c1',
    full_legal_name: 'JANE Q DOE',
    nationality: 'Canadian',
    assignment_start: '2026-11-01',
    assignment_end: null,
    notes: '',
    employee_id: 'e1',
    created_by: '',
    created_at: '',
    updated_at: '',
    deleted_at: null,
    ...p,
  }
}

function terms(t: Partial<PersonTerms>): PersonTerms {
  return {
    id: 't1',
    personnel_id: 'p1',
    effective_from: '2026-11-01',
    effective_to: null,
    role_title: 'Growth Specialist',
    engagement_basis: 'full_time',
    hours_per_week: null,
    monthly_rate: 15000,
    currency: 'AED',
    nomination_date: null,
    nomination_ref: '',
    created_by: '',
    created_at: '',
    ...t,
  }
}

const contracts = [
  { id: 'c1', client_id: 'k1', contract_number: 'FZC-CA-2026-0101', title: 'Growth services' },
  { id: 'c2', client_id: 'k2', contract_number: 'FZC-CA-2025-0009', title: 'Old work' },
]
const names = new Map([
  ['k1', 'CTRM Next Ltd'],
  ['k2', 'Green Cement'],
])

describe('deploymentsByEmployee', () => {
  it('groups linked people by employee with client, contract and terms in force', () => {
    const m = deploymentsByEmployee(
      [person({}), person({ id: 'p2', employee_id: null })],
      [
        terms({ effective_to: '2026-12-31' }),
        terms({ id: 't2', effective_from: '2027-01-01', role_title: 'Senior Growth Specialist', monthly_rate: 18000 }),
      ],
      contracts,
      names,
      '2027-02-10',
    )
    expect([...m.keys()]).toEqual(['e1'])
    expect(m.get('e1')).toEqual([
      {
        personnelId: 'p1',
        contractId: 'c1',
        contractNumber: 'FZC-CA-2026-0101',
        contractTitle: 'Growth services',
        clientId: 'k1',
        clientName: 'CTRM Next Ltd',
        legalName: 'JANE Q DOE',
        start: '2026-11-01',
        end: null,
        status: 'Active',
        role: 'Senior Growth Specialist',
        monthlyRate: 18000,
        currency: 'AED',
      },
    ])
  })

  it('shows the last terms of an ended assignment and puts active work first', () => {
    const m = deploymentsByEmployee(
      [
        person({ id: 'p0', contract_id: 'c2', assignment_start: '2025-01-01', assignment_end: '2025-12-31' }),
        person({}),
      ],
      [terms({ id: 't0', personnel_id: 'p0', effective_from: '2025-01-01', monthly_rate: 9000, role_title: 'Analyst' }), terms({})],
      contracts,
      names,
      '2026-11-29',
    )
    const list = m.get('e1') || []
    expect(list.map((d) => [d.clientName, d.status, d.role, d.monthlyRate])).toEqual([
      ['CTRM Next Ltd', 'Active', 'Growth Specialist', 15000],
      ['Green Cement', 'Ended', 'Analyst', 9000],
    ])
  })

  it('copes with a person with no terms and a contract it cannot see', () => {
    const m = deploymentsByEmployee([person({ contract_id: 'missing' })], [], contracts, names, '2026-11-29')
    expect(m.get('e1')?.[0]).toMatchObject({ clientName: 'Client', role: '', monthlyRate: null, currency: '' })
  })
})

describe('unlinkedCount', () => {
  it('counts nominated people with no HR employee, archived ones aside', () => {
    expect(
      unlinkedCount([
        person({ employee_id: null }),
        person({ id: 'p2', employee_id: undefined }),
        person({ id: 'p3' }),
        person({ id: 'p4', employee_id: null, deleted_at: '2026-11-01T00:00:00Z' }),
      ]),
    ).toBe(2)
  })
})

describe('billedByEmployee', () => {
  it('lists invoiced lines per employee by service month, newest first, with totals', () => {
    const deployments = deploymentsByEmployee([person({})], [terms({})], contracts, names, '2026-12-10')
    const row = (ref: string, periodStart: string, net: number, kind: 'invoice' | 'credit_note' = 'invoice') => ({
      ref,
      kind,
      date: `${periodStart.slice(0, 7)}-28`,
      creditsRef: '',
      periodStart,
      periodEnd: '',
      role: '',
      description: '',
      currency: 'AED',
      net,
      vat: 0,
      total: net,
      payments: [],
    })
    const billed = billedByEmployee(
      [person({}), person({ id: 'p9', employee_id: null })],
      deployments,
      new Map([
        ['p1', [row('RR-1', '2026-11-01', 15000), row('RR-2', '2026-12-01', 15000), row('CN-2026-0001', '2026-11-01', -3000, 'credit_note')]],
        ['p9', [row('RR-9', '2026-11-01', 1)]],
      ]),
    )
    expect([...billed.keys()]).toEqual(['e1'])
    expect(billed.get('e1')?.map((r) => [r.month, r.ref, r.clientName, r.net])).toEqual([
      ['2026-12-01', 'RR-2', 'CTRM Next Ltd', 15000],
      ['2026-11-01', 'RR-1', 'CTRM Next Ltd', 15000],
      ['2026-11-01', 'CN-2026-0001', 'CTRM Next Ltd', -3000],
    ])
    expect(billedTotals(billed.get('e1') || [])).toEqual([{ currency: 'AED', net: 27000 }])
  })
})
