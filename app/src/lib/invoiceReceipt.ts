import { effectiveInvoicePaymentStatus } from './finance'
import type { Invoice, PaymentLogEntry } from './types'

/**
 * Paid tax invoices (not credit notes, not cancelled, not archived) can
 * print a payment receipt for the customer.
 */
export function canGenerateInvoiceReceipt(
  inv: Pick<Invoice, 'status' | 'payment_status' | 'document_kind'> & {
    deleted_at?: string | null
  },
): boolean {
  if (inv.deleted_at) return false
  if (String(inv.document_kind || '').toLowerCase() === 'credit_note') return false
  return effectiveInvoicePaymentStatus(inv).toLowerCase() === 'paid'
}

/** Letterhead heading on the receipt sheet. */
export function receiptDocumentTitle(): string {
  return 'PAYMENT RECEIPT'
}

/** PDF / download filename hint (no extension). */
export function receiptFilenameHint(
  inv: Pick<Invoice, 'reference_number' | 'client'>,
): string {
  const ref = String(inv.reference_number || '').trim()
  if (ref) return `Receipt ${ref}`
  const client = String(inv.client || '').trim()
  return client ? `Receipt ${client}` : 'Payment receipt'
}

export function sumPaymentLogAmounts(
  payments: Array<Pick<PaymentLogEntry, 'amount'> | { amount?: number | null }>,
): number {
  return payments.reduce((sum, row) => sum + Number(row.amount || 0), 0)
}

/** Prefer the latest payment row's day as the receipt date. */
export function receiptPaymentDate(
  payments: Array<Pick<PaymentLogEntry, 'created_at'>>,
  fallbackIsoDate?: string | null,
): string | null {
  const latest = payments
    .map((p) => String(p.created_at || '').trim())
    .filter(Boolean)
    .sort()
    .at(-1)
  if (latest) return latest.slice(0, 10)
  const fb = String(fallbackIsoDate || '').trim()
  return fb ? fb.slice(0, 10) : null
}
