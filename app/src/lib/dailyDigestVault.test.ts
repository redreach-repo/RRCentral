import { describe, expect, it } from 'vitest'
import { digestSections, vaultDocumentItems, type Digest } from './dailyDigest'

const now = new Date('2026-12-25T04:00:00Z')

describe('daily digest: company and client documents', () => {
  it('lists documents on their reminder days, names and dates only', () => {
    const items = vaultDocumentItems(
      {
        companyDocs: [
          { id: 'c1', category: 'trade_license', title: 'Trade licence 2026', expires_on: '2027-01-24' },
          { id: 'c2', category: 'insurance', title: 'Insurance', expires_on: '2027-01-20' },
        ],
        legalDocs: [
          { id: 'l1', doc_type: 'nda', title: 'NDA HM-NDA-2026-0001', company_name: 'Gulf Co', status: 'signed', end_date: '2027-03-25' },
          { id: 'l2', doc_type: 'nda', title: 'NDA', company_name: 'Void Co', status: 'void', end_date: '2027-03-25' },
        ],
        serviceContracts: [{ id: 's1', title: 'Monthly', status: 'active', end_date: '2026-12-18', client_id: 'k1' }],
        clientNames: { k1: 'Sharjah Co' },
      },
      now,
    )
    expect(items.map((i) => i.name)).toEqual(['Sharjah Co', 'Trade licence 2026', 'Gulf Co'])
    expect(items[0]).toMatchObject({ detail: 'Service contract, ended 7 days ago', urgent: true })
    expect(items[1].detail).toBe('Trade licence, ends in 30 days')
    expect(items[2].detail).toBe('NDA, ends in 90 days')
    expect(JSON.stringify(items)).not.toContain('HM-NDA')
  })

  it('adds a section only when something is due', () => {
    const base = { date: '2026-12-25', tickets: [], renewals: [], overdueActions: [], overHours: [] } as unknown as Digest
    expect(digestSections(base).some((s) => s.key === 'vaultDocuments')).toBe(false)
    const withDocs = { ...base, vaultDocuments: [{ name: 'Gulf Co', detail: 'NDA, ends in 90 days', path: '/crm', urgent: false }] }
    expect(digestSections(withDocs).find((s) => s.key === 'vaultDocuments')?.title).toBe('Company and client documents to renew')
  })
})
