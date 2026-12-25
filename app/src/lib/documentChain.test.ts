import { describe, expect, it } from 'vitest'
import { agreementName, assembleChain, chainBadges, chainHref, liveQuote, quoteBase, summarizeChain, type DocumentChain } from './documentChain'

const base: DocumentChain = {
  client: 'Sharjah Ready Mix',
  quotes: [
    { id: 'r1', reference_number: 'RR-01-26003-R1', base_reference: 'RR-01-26003', revision: 1, status: 'Awarded', date: '2026-11-20' },
    { id: 'q0', reference_number: 'RR-01-26003', base_reference: 'RR-01-26003', revision: 0, status: 'Superseded', date: '2026-11-01' },
  ],
  pos: [{ id: 'p1', po_number: '4200050362', quotation_id: 'r1', issued_on: '2026-11-25' }],
  dns: [
    { id: 'd2', reference_number: 'DN-01-26002', date: '2026-11-28', quote_ref: 'RR-01-26003-R1', invoice_ref: '' },
    { id: 'd1', reference_number: 'DN-01-26001', date: '2026-11-26', quote_ref: 'RR-01-26003-R1', invoice_ref: 'INV-1' },
  ],
  invoices: [
    { id: 'i1', reference_number: 'INV-1', amount: 1050, status: 'Sent', date: '2026-11-27' },
    { id: 'i9', reference_number: 'INV-9', amount: 500, status: 'Cancelled', date: '2026-11-27' },
  ],
  payments: [
    { id: 'pay1', invoice_ref: 'INV-1', amount: 1000.1, created_at: '2026-11-29' },
    { id: 'pay9', invoice_ref: 'INV-9', amount: 500, created_at: '2026-11-29' },
  ],
}

describe('document chain', () => {
  it('orders revisions and documents and drops duplicates', () => {
    const c = assembleChain({ ...base, pos: [...base.pos, base.pos[0]] })
    expect(c.quotes.map((q) => q.id)).toEqual(['q0', 'r1'])
    expect(c.dns.map((d) => d.id)).toEqual(['d1', 'd2'])
    expect(c.pos).toHaveLength(1)
  })

  it('finds the base number and the live revision', () => {
    expect(quoteBase({ reference_number: 'RR-01-26003-R2' })).toBe('RR-01-26003')
    expect(quoteBase({ reference_number: 'RR-01-26003_revision 1' })).toBe('RR-01-26003')
    expect(quoteBase({ reference_number: 'X', base_reference: 'RR-01-1' })).toBe('RR-01-1')
    expect(liveQuote(assembleChain(base).quotes)?.id).toBe('r1')
  })

  it('totals invoiced, paid and balance, ignoring cancelled invoices', () => {
    const s = summarizeChain(assembleChain(base))
    expect(s.invoiced).toBe(1050)
    expect(s.paid).toBe(1000.1)
    expect(s.balance).toBe(49.9)
    expect(s.gaps).toEqual(['1 delivery note not on an invoice', 'Payment still owed'])
  })

  it('names what is missing', () => {
    const s = summarizeChain({ ...base, quotes: [{ ...base.quotes[0], status: 'Expired' }], pos: [], dns: [], invoices: [], payments: [] })
    expect(s.gaps).toEqual(['No client PO linked yet', 'No delivery note yet'])
    const late = summarizeChain({ ...base, quotes: [{ ...base.quotes[0], status: 'Expired' }], dns: [], invoices: [], payments: [] })
    expect(late.gaps).toEqual(['Quote RR-01-26003-R1 is Expired, not Awarded', 'No delivery note yet'])
    const delivered = summarizeChain({ ...base, invoices: [], payments: [] })
    expect(delivered.gaps).toEqual(['Delivered but not invoiced yet'])
  })

  it('links to each document page', () => {
    expect(chainHref('dn', 'x')).toBe('/document/delivery-note/x')
    expect(chainHref('quote', 'x')).toBe('/document/quote/x')
  })
})

describe('revenue chain (Phase 2D)', () => {
  const base: DocumentChain = { client: 'Chain Holdings', quotes: [], pos: [], dns: [], invoices: [], payments: [] }

  it('flags an unsigned agreement and a signed one with nothing after it', () => {
    const unsigned = summarizeChain(
      { ...base, agreements: [{ id: 'a', title: 'MSA', doc_type: 'service_agreement', status: 'sent', agreement_number: 'HM-MSA-2026-0001' }] },
      '2026-12-25',
    )
    expect(unsigned.gaps).toContain('HM-MSA-2026-0001 is not signed yet')
    const signed = summarizeChain(
      { ...base, agreements: [{ id: 'a', title: 'MSA', doc_type: 'service_agreement', status: 'signed' }] },
      '2026-12-25',
    )
    expect(signed.gaps).toContain('Signed, but no contract or invoice yet')
  })

  it('counts obligations past due and ignores void agreements', () => {
    const s = summarizeChain(
      {
        ...base,
        agreements: [{ id: 'v', title: 'Old', doc_type: 'nda', status: 'void' }],
        obligations: [
          { id: 'o1', title: 'Kick-off', status: 'open', due_date: '2026-12-01' },
          { id: 'o2', title: 'Report', status: 'open', due_date: '2027-01-10' },
          { id: 'o3', title: 'Done', status: 'done', due_date: '2026-11-01' },
        ],
      },
      '2026-12-25',
    )
    expect(s.gaps).toContain('1 obligation past due')
    expect(s.gaps.some((g) => g.includes('not signed'))).toBe(false)
  })

  it('builds badges only for the steps that apply', () => {
    const goods = chainBadges({
      ...base,
      quotes: [{ id: 'q', reference_number: 'RR-01-26001', status: 'Sent' }],
    })
    expect(goods.map((b) => b.key)).toEqual(['quote', 'invoiced'])

    const full = chainBadges({
      ...base,
      quotes: [{ id: 'q', reference_number: 'RR-05-26001', status: 'Awarded' }],
      agreements: [{ id: 'a', title: 'MSA', doc_type: 'service_agreement', status: 'signed', drive_url: 'https://drive.google.com/x' }],
      obligations: [{ id: 'o', title: 'Kick-off', status: 'open' }],
      contracts: [{ id: 'c', title: 'Monthly', status: 'active' }],
      invoices: [{ id: 'i', reference_number: 'RR-05-26001', status: 'Sent' }],
    })
    expect(full.map((b) => `${b.key}:${b.tone}`)).toEqual([
      'quote:done',
      'agreement:done',
      'pdf:done',
      'obligations:open',
      'contract:done',
      'invoiced:done',
    ])
  })

  it('names agreements by number and version', () => {
    expect(agreementName({ agreement_number: 'HM-CA-2026-0001', version_no: 2, title: 'x' })).toBe('HM-CA-2026-0001 v2')
    expect(agreementName({ agreement_number: '', title: 'Consultancy' })).toBe('Consultancy')
  })
})
