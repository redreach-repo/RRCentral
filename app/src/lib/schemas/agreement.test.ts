import { describe, expect, it } from 'vitest'
import { parseNewAgreementForm, type NewAgreementFormInput } from './agreement'

const base: NewAgreementFormInput = {
  docType: 'introducer',
  title: '',
  companyName: 'Intro Partners',
  crmId: '',
  partyName: 'Omar Khan',
  partyEmail: 'omar@example.com',
  effectiveDate: '2026-12-25',
  endDate: '',
  commissionPct: '10',
  commissionBasis: 'first_year',
  commissionYears: [],
  hrEmployeeId: '',
}

describe('new agreement form', () => {
  it('accepts an introducer with commission', () => {
    const r = parseNewAgreementForm(base)
    expect(r.ok && r.data.commissionPct).toBe(10)
    expect(r.ok && r.data.endDate).toBe(null)
  })
  it('needs commission for introducers', () => {
    expect(parseNewAgreementForm({ ...base, commissionPct: '' })).toEqual({ ok: false, error: 'Enter the commission %' })
    expect(parseNewAgreementForm({ ...base, commissionPct: '150' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, commissionPct: '1e3' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, commissionBasis: 'selected_years' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, commissionBasis: 'selected_years', commissionYears: [1, 2] }).ok).toBe(true)
  })
  it('drops commission on other types', () => {
    const r = parseNewAgreementForm({ ...base, docType: 'consultancy', hrEmployeeId: 'e1' })
    expect(r.ok && r.data.commissionPct).toBe(null)
    expect(r.ok && r.data.commissionBasis).toBe('')
    expect(r.ok && r.data.hrEmployeeId).toBe('e1')
  })
  it('checks dates, names and email', () => {
    expect(parseNewAgreementForm({ ...base, endDate: '2026-01-01' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, partyName: 'O' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, partyEmail: 'not-an-email' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, companyName: ' ' }).ok).toBe(false)
    expect(parseNewAgreementForm({ ...base, docType: 'lease' }).ok).toBe(false)
  })
})
