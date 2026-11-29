import { describe, expect, it } from 'vitest'
import {
  historyTotals,
  lineIsFor,
  roleFromLine,
  serviceHistoryRows,
  type HistoryInvoice,
  type HistoryLine,
} from './serviceHistory'

const NAME = 'Jane Q Doe'

const inv = (p: Partial<HistoryInvoice> & { id: string; reference_number: string }): HistoryInvoice => ({
  date: '2026-11-30',
  client: 'CTRM Next Ltd',
  status: 'Sent',
  currency: 'AED',
  service_period_start: '2026-11-01',
  service_period_end: '2026-11-30',
  document_kind: 'invoice',
  credits_invoice_id: null,
  ...p,
})
const line = (reference: string, description: string, amount: number, line_no = 1): HistoryLine => ({
  reference,
  line_no,
  description,
  qty: 1,
  unit_price: amount,
  amount,
  vat_amount: amount * 0.05,
  line_total: amount * 1.05,
})

describe('lineIsFor', () => {
  it('matches the name then a comma, ignoring case and spaces', () => {
    expect(lineIsFor(NAME, 'Jane Q Doe, Growth Specialist: services')).toBe(true)
    expect(lineIsFor(NAME, '  jane  q doe , x')).toBe(false)
    expect(lineIsFor(NAME, 'JANE Q  DOE, x')).toBe(true)
  })
  it('does not match a longer name or another person', () => {
    expect(lineIsFor(NAME, 'Jane Q Doerr, Analyst: x')).toBe(false)
    expect(lineIsFor(NAME, 'John Doe, Analyst: x')).toBe(false)
    expect(lineIsFor('', 'anything')).toBe(false)
  })
})

describe('roleFromLine', () => {
  it('takes the text between the name and the colon', () => {
    expect(roleFromLine(NAME, 'Jane Q Doe, Growth Specialist, part-time, 20 h/week: Services, Nov 2026')).toBe(
      'Growth Specialist, part-time, 20 h/week',
    )
    expect(roleFromLine(NAME, 'Jane Q Doe, no colon here')).toBe('')
  })
})

describe('serviceHistoryRows', () => {
  const invoices = [
    inv({ id: 'a', reference_number: 'RR-03-26101' }),
    inv({
      id: 'b',
      reference_number: 'RR-03-26120',
      date: '2026-12-31',
      service_period_start: '2026-12-01',
      service_period_end: '2026-12-31',
    }),
    inv({ id: 'd', reference_number: 'INV-DRAFT-9', status: 'Draft' }),
    inv({ id: 'x', reference_number: 'RR-03-26130', status: 'Cancelled' }),
    inv({
      id: 'c',
      reference_number: 'CN-2026-0001',
      date: '2027-01-05',
      document_kind: 'credit_note',
      credits_invoice_id: 'b',
      service_period_start: null,
      service_period_end: null,
    }),
  ]
  const lines = [
    line('RR-03-26101', 'Jane Q Doe, Growth Specialist: Services, Nov 2026', 15000),
    line('RR-03-26101', 'John Roe, Analyst: Services, Nov 2026', 9000, 2),
    line('RR-03-26120', 'Jane Q Doe, Senior Growth Specialist: Services, Dec 2026', 16000),
    line('INV-DRAFT-9', 'Jane Q Doe, Growth Specialist: draft', 1),
    line('RR-03-26130', 'Jane Q Doe, Growth Specialist: cancelled', 2),
    line('CN-2026-0001', 'Jane Q Doe, Senior Growth Specialist: Services, Dec 2026', -1000),
  ]
  const payments = [
    {
      invoice_ref: 'RR-03-26101',
      amount: 15750 + 9450,
      created_at: '2026-12-10T08:00:00Z',
      bank_reference: 'FT26344ABC',
    },
  ]
  const rows = serviceHistoryRows(NAME, invoices, lines, payments)

  it("lists only the person's lines on real, uncancelled invoices, oldest first", () => {
    expect(rows.map((r) => r.ref)).toEqual(['RR-03-26101', 'RR-03-26120', 'CN-2026-0001'])
    expect(rows[0].role).toBe('Growth Specialist')
    expect(rows[1].role).toBe('Senior Growth Specialist')
  })
  it('carries the invoice amounts exactly and the payments with bank references', () => {
    expect(rows[0]).toMatchObject({
      net: 15000,
      vat: 750,
      total: 15750,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    })
    expect(rows[0].payments).toEqual([{ date: '2026-12-10', amount: 25200, bank_reference: 'FT26344ABC' }])
    expect(rows[1].payments).toEqual([])
  })
  it('shows a credit note as a negative row against its invoice and period', () => {
    expect(rows[2]).toMatchObject({
      kind: 'credit_note',
      creditsRef: 'RR-03-26120',
      net: -1000,
      periodStart: '2026-12-01',
    })
  })
  it('totals by currency net of credits', () => {
    expect(historyTotals(rows)).toEqual([{ currency: 'AED', net: 30000, vat: 1500, total: 31500 }])
  })
})

describe('matching by person id', () => {
  const JANE = { id: 'p1', full_legal_name: NAME }
  const invoices = [inv({ id: 'a', reference_number: 'RR-03-26201' })]
  it('counts a reworded line that carries the id, with no role read from it', () => {
    const rows = serviceHistoryRows(JANE, invoices, [{ ...line('RR-03-26201', 'Consulting, November', 15000), personnel_id: 'p1' }], [])
    expect(rows.map((r) => [r.ref, r.net, r.role])).toEqual([['RR-03-26201', 15000, '']])
  })
  it('leaves out a line with her name that carries someone else\'s id', () => {
    const rows = serviceHistoryRows(JANE, invoices, [{ ...line('RR-03-26201', 'Jane Q Doe, Analyst: x', 9000), personnel_id: 'p2' }], [])
    expect(rows).toEqual([])
  })
  it('still matches older lines without an id by name', () => {
    const rows = serviceHistoryRows(JANE, invoices, [line('RR-03-26201', 'Jane Q Doe, Analyst: x', 9000)], [])
    expect(rows.map((r) => [r.net, r.role])).toEqual([[9000, 'Analyst']])
  })
})
