import { describe, expect, it } from 'vitest'
import { creditedOn, creditNoteProblem, creditTotal, isCreditNote, isFinalisedInvoice } from './invoiceLock'

describe('finalised invoices', () => {
  it('locks invoices with an RR number once the lock SQL is run', () => {
    expect(isFinalisedInvoice({ reference_number: 'RR-03-26101', finalised_at: '2026-11-30T10:00:00Z' })).toBe(true)
    expect(isFinalisedInvoice({ reference_number: 'RR-03-26101', finalised_at: null })).toBe(true)
    expect(isFinalisedInvoice({ reference_number: 'INV-DRAFT-123', finalised_at: null })).toBe(false)
    expect(isFinalisedInvoice({ reference_number: 'RR-03-26101' })).toBe(false)
  })

  it('knows credit notes and adds up credits', () => {
    expect(isCreditNote({ document_kind: 'credit_note' })).toBe(true)
    expect(isCreditNote({ document_kind: 'invoice' })).toBe(false)
    const all = [
      { credits_invoice_id: 'a', document_kind: 'credit_note', amount: -525 },
      { credits_invoice_id: 'a', document_kind: 'credit_note', amount: -225.5 },
      { credits_invoice_id: 'b', document_kind: 'credit_note', amount: -1 },
      { credits_invoice_id: null, document_kind: 'invoice', amount: 100 },
    ]
    expect(creditedOn('a', all)).toBe(750.5)
  })
})

describe('credit note', () => {
  const lines = [
    { description: 'Jane Q Doe, 1 day', qty: 1, unit_price: 500, include: true },
    { description: 'Other', qty: 2, unit_price: 100, include: false },
  ]
  it('totals the ticked lines with VAT', () => {
    expect(creditTotal(lines, 0.05)).toEqual({ subtotal: 500, vat: 25, total: 525 })
  })
  it('says what is wrong', () => {
    expect(creditNoteProblem(lines, '', 525, 15750, 0)).toMatch(/why/)
    expect(creditNoteProblem(lines.map((l) => ({ ...l, include: false })), 'x', 0, 15750, 0)).toMatch(/Tick/)
    expect(creditNoteProblem(lines, 'Day not worked', 525, 15750, 15500)).toMatch(/more than what is left/)
    expect(creditNoteProblem(lines, 'Day not worked', 525, 15750, 0)).toBeNull()
  })
})
