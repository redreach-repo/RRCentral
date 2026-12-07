import { describe, expect, it } from 'vitest'
import {
  canGenerateInvoiceReceipt,
  receiptDocumentTitle,
  receiptFilenameHint,
  receiptPaymentDate,
  sumPaymentLogAmounts,
} from './invoiceReceipt'

describe('canGenerateInvoiceReceipt', () => {
  it('allows paid invoices', () => {
    expect(
      canGenerateInvoiceReceipt({ status: 'Awarded', payment_status: 'Paid' }),
    ).toBe(true)
  })

  it('blocks unpaid, partial, cancelled, credit notes, and archived', () => {
    expect(
      canGenerateInvoiceReceipt({ status: 'Awarded', payment_status: 'Pending' }),
    ).toBe(false)
    expect(
      canGenerateInvoiceReceipt({ status: 'Awarded', payment_status: 'Partial' }),
    ).toBe(false)
    expect(
      canGenerateInvoiceReceipt({ status: 'Cancelled', payment_status: 'Paid' }),
    ).toBe(false)
    expect(
      canGenerateInvoiceReceipt({
        status: 'Awarded',
        payment_status: 'Paid',
        document_kind: 'credit_note',
      }),
    ).toBe(false)
    expect(
      canGenerateInvoiceReceipt({
        status: 'Awarded',
        payment_status: 'Paid',
        deleted_at: '2026-01-01T00:00:00Z',
      }),
    ).toBe(false)
  })
})

describe('receipt helpers', () => {
  it('titles and names the file from the invoice ref', () => {
    expect(receiptDocumentTitle()).toBe('PAYMENT RECEIPT')
    expect(receiptFilenameHint({ reference_number: 'RR-01-26003', client: 'Acme' })).toBe(
      'Receipt - RR-01-26003 | Acme',
    )
    expect(receiptFilenameHint({ reference_number: '', client: 'Acme' })).toBe(
      'Receipt - DRAFT | Acme',
    )
  })

  it('sums payments and picks the latest payment day', () => {
    expect(sumPaymentLogAmounts([{ amount: 100 }, { amount: 50.5 }])).toBe(150.5)
    expect(
      receiptPaymentDate(
        [{ created_at: '2026-03-01T10:00:00Z' }, { created_at: '2026-03-10T08:00:00Z' }],
        '2026-01-01',
      ),
    ).toBe('2026-03-10')
    expect(receiptPaymentDate([], '2026-02-15')).toBe('2026-02-15')
  })
})
