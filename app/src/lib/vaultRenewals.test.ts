import { describe, expect, it } from 'vitest'
import { buildRenewals, filterRenewals, renewalCounts, renewalMonths, renewalText, renewalWindow, vaultDigestDue } from './vaultRenewals'

const today = new Date('2026-12-25T08:00:00Z')

describe('vault renewals', () => {
  it('puts days into the 14, 30, 60 and 90 day windows', () => {
    expect([-1, 0, 14, 15, 30, 31, 60, 61, 90, 91].map(renewalWindow)).toEqual([
      'overdue', 'd14', 'd14', 'd30', 'd30', 'd60', 'd60', 'd90', 'd90', 'later',
    ])
    expect(renewalText(-3)).toBe('Ended 3 days ago')
    expect(renewalText(1)).toBe('Ends tomorrow')
  })

  it('builds one list from every source, skipping void, cancelled, archived and exited', () => {
    const items = buildRenewals(
      {
        company: [
          { id: 'c1', category: 'trade_license', title: '', expires_on: '2027-01-05' },
          { id: 'c2', category: 'insurance', title: 'Old', expires_on: '2027-01-05', deleted_at: '2026-01-01' },
        ],
        companyLabel: () => 'Trade licence',
        hr: [
          { id: 'h1', employee_id: 'e1', doc_type: 'visa', title: '', expires_on: '2026-12-20' },
          { id: 'h2', employee_id: 'e2', doc_type: 'visa', title: '', expires_on: '2026-12-30' },
        ],
        hrEmployees: [
          { id: 'e1', full_name: 'Aisha' },
          { id: 'e2', full_name: 'Gone', employment_status: 'exited' },
        ],
        legal: [
          { id: 'l1', doc_type: 'nda', title: 'NDA', company_name: 'Gulf Co', status: 'signed', end_date: '2027-03-01', crm_id: 'x1' },
          { id: 'l2', doc_type: 'nda', title: 'NDA', company_name: 'Void Co', status: 'void', end_date: '2027-03-01' },
        ],
        contracts: [
          { id: 's1', title: 'Monthly', status: 'active', end_date: '2027-02-10', client_id: 'k1' },
          { id: 's2', title: 'Dead', status: 'cancelled', end_date: '2027-02-10', client_id: 'k1' },
        ],
        clientNames: { k1: 'Sharjah Co' },
        collateral: [{ id: 'm1', title: 'Profile', category: 'company_profile', review_on: '2027-06-30' }],
      },
      today,
    )
    expect(items.map((i) => i.key)).toEqual(['hr:h1', 'company:c1', 'contract:s1', 'legal:l1', 'collateral:m1'])
    expect(items[0]).toMatchObject({ name: 'Aisha', window: 'overdue', days: -5 })
    expect(items.find((i) => i.key === 'contract:s1')?.name).toBe('Sharjah Co')
    expect(items.find((i) => i.key === 'legal:l1')?.href).toContain('edit=x1')
    expect(JSON.stringify(items)).not.toMatch(/doc_number/)

    expect(filterRenewals(items, { scopes: ['client'] }).length).toBe(2)
    expect(filterRenewals(items, { window: 'next90' }).map((i) => i.key)).not.toContain('collateral:m1')
    expect(renewalCounts(items)).toMatchObject({ overdue: 1, d14: 1, d60: 1, d90: 1, later: 1 })
    expect(renewalMonths(items).map((g) => g.label)).toEqual(['Overdue', 'Jan 2027', 'Feb 2027', 'Mar 2027', 'Jun 2027'])
  })

  it('reminds in the digest at 90, 60, 30, 14 days, the last week and weekly after', () => {
    const due = [-14, -7, -3, -1, 0, 5, 7, 8, 14, 30, 45, 60, 90, 91].filter(vaultDigestDue)
    expect(due).toEqual([-14, -7, -1, 0, 5, 7, 14, 30, 60, 90])
  })
})
