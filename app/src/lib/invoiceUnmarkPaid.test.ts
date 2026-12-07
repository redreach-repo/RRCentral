import { describe, expect, it } from 'vitest'
import { canUnmarkInvoicePaid } from './invoiceUnmarkPaid'

describe('canUnmarkInvoicePaid', () => {
  it('allows paid and partial invoices', () => {
    expect(
      canUnmarkInvoicePaid({ status: 'Awarded', payment_status: 'Paid' }),
    ).toBe(true)
    expect(
      canUnmarkInvoicePaid({ status: 'Sent', payment_status: 'Partial' }),
    ).toBe(true)
  })

  it('blocks unpaid, cancelled, credit notes, and archived', () => {
    expect(
      canUnmarkInvoicePaid({ status: 'Sent', payment_status: 'Pending' }),
    ).toBe(false)
    expect(
      canUnmarkInvoicePaid({ status: 'Cancelled', payment_status: 'Paid' }),
    ).toBe(false)
    expect(
      canUnmarkInvoicePaid({
        status: 'Awarded',
        payment_status: 'Paid',
        document_kind: 'credit_note',
      }),
    ).toBe(false)
    expect(
      canUnmarkInvoicePaid({
        status: 'Awarded',
        payment_status: 'Paid',
        deleted_at: '2026-01-01T00:00:00Z',
      }),
    ).toBe(false)
  })
})
