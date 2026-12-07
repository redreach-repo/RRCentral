import { effectiveInvoicePaymentStatus, isCancelledInvoice } from './finance'
import type { Invoice } from './types'

/**
 * Fully paid (or partly paid) invoices can be unmarked so mistaken payments
 * can be cleared and the invoice set back to unpaid.
 */
export function canUnmarkInvoicePaid(
  inv: Pick<Invoice, 'status' | 'payment_status' | 'document_kind'> & {
    deleted_at?: string | null
  },
): boolean {
  if (inv.deleted_at) return false
  if (isCancelledInvoice(inv)) return false
  if (String(inv.document_kind || '').toLowerCase() === 'credit_note') return false
  const pay = effectiveInvoicePaymentStatus(inv).toLowerCase()
  return pay === 'paid' || pay === 'partial'
}
