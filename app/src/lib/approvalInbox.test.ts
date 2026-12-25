import { describe, expect, it } from 'vitest'
import { claimItem, contractItem, countByKind, leaveItem, sortInbox, waitingLabel } from './approvalInbox'

describe('approval inbox', () => {
  const leave = leaveItem({ id: 'l1', leave_type: 'annual', starts_on: '2026-12-20', ends_on: '2026-12-22', days: 3, hr_employees: { full_name: 'Sara' } })
  const claim = claimItem({ id: 'c1', claim_number: 'EC-0001', merchant: 'ENOC', category: 'fuel', amount_aed: '105.00', submitted_at: '2026-12-18T09:00:00Z', claim_date: '2026-12-18' })
  const contract = contractItem({ id: 'd1', title: 'Service agreement', party_company: 'Acme', status: 'final', updated_at: '2026-12-24T09:00:00Z' })

  it('shapes rows into cards', () => {
    expect(leave.title).toBe('Sara: annual leave')
    expect(leave.figure).toBe('3 days')
    expect(claim.figure).toMatch(/105\.00/)
    expect(contract.decidable).toBe(false)
    expect(contract.href).toBe('/agreements/d1')
  })

  it('puts the longest waiting first and counts by kind', () => {
    expect(sortInbox([contract, leave, claim]).map((i) => i.id)).toEqual(['c1', 'l1', 'd1'])
    expect(countByKind([leave, claim, contract])).toEqual({ leave: 1, claim: 1, contract: 1 })
  })

  it('labels the wait', () => {
    const now = new Date('2026-12-25T10:00:00Z')
    expect(waitingLabel('2026-12-25T08:00:00Z', now)).toBe('Today')
    expect(waitingLabel('2026-12-24T08:00:00Z', now)).toBe('1 day waiting')
    expect(waitingLabel('2026-12-20', now)).toBe('5 days waiting')
  })
})
