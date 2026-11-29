import { describe, expect, it } from 'vitest'
import { serviceHistoryFilename, serviceHistoryPdf, type ServiceHistoryInput } from './serviceHistoryPdf'

const input: ServiceHistoryInput = {
  company: { name: 'Red Reach Middle East FZE', address: 'Sharjah, UAE', trn: '100000000000003', email: 'a@b.c', phone: '' },
  person: { full_legal_name: 'Jane Q Doe', nationality: 'Canadian', assignment_start: '2026-11-01', assignment_end: null },
  terms: [
    {
      id: 't1',
      personnel_id: 'p1',
      effective_from: '2026-11-01',
      effective_to: null,
      role_title: 'Growth Specialist',
      engagement_basis: 'full_time',
      hours_per_week: null,
      monthly_rate: 15000,
      currency: 'AED',
      nomination_date: '2026-10-28',
      nomination_ref: 'NOM-1',
      created_by: '',
      created_at: '',
    },
  ],
  contract: {
    caption: 'Services under Consultancy Agreement FZC-CA-2026-0001 dated 2 November 2026',
    number: 'FZC-CA-2026-0001',
    typeLabel: 'Consultancy',
    title: 'CTRM Next consultancy',
    contractDate: '2026-11-02',
    startDate: '2026-11-01',
    endDate: null,
    ourSignatory: 'Alfred',
    ourSignedOn: '2026-11-02',
    clientSignatory: 'B. Client',
    clientSignedOn: '2026-11-03',
  },
  client: { name: 'CTRM Next Ltd', licenceNo: 'LIC-123', address: 'London' },
  rows: [
    {
      ref: 'RR-03-26101',
      kind: 'invoice',
      date: '2026-11-30',
      creditsRef: '',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      role: 'Growth Specialist',
      description: 'Jane Q Doe, Growth Specialist: Services',
      currency: 'AED',
      net: 15000,
      vat: 750,
      total: 15750,
      payments: [{ date: '2026-12-10', amount: 15750, bank_reference: 'FT26344ABC' }],
    },
  ],
  annex: [],
  annexNote: 'The signed contract is not attached to this copy.',
  generatedOn: '2026-11-29',
  generatedBy: 'someone@example.com',
}

describe('serviceHistoryPdf', () => {
  it('writes the person, contract, invoice, amounts and bank reference', () => {
    const text = serviceHistoryPdf(input, false).output()
    for (const s of ['Jane Q Doe', 'FZC-CA-2026-0001', 'RR-03-26101', 'AED 15,000.00', '15,750.00', 'FT26344ABC', 'LIC-123']) {
      expect(text).toContain(s)
    }
  })
  it('names the file after the person and contract', () => {
    expect(serviceHistoryFilename('Jane Q. Doe', 'FZC-CA-2026-0001')).toBe('Service history - Jane Q. Doe - FZC-CA-2026-0001.pdf')
  })
})
