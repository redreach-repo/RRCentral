/**
 * Finalised invoices and credit notes (supabase/migrations/20261347090000_invoice_lock_credit_notes.sql).
 * An invoice with its RR number is finalised: its content can no longer change
 * and corrections go through a credit note (a negative invoice row with its own
 * CN-<year>-<0001> number that points at the invoice).
 */
import { isTempDocumentRef } from './documentRefs'
import { round2 } from './money'
import type { Invoice } from './types'

export const isCreditNote = (inv: Pick<Invoice, 'document_kind'>) => inv.document_kind === 'credit_note'

/**
 * Locked in the app as soon as the invoice has its RR number (the database
 * allows 10 minutes for the save that gave the number to finish). Before the
 * lock SQL is run (no finalised_at column) nothing is locked.
 */
export function isFinalisedInvoice(inv: Pick<Invoice, 'reference_number' | 'finalised_at'>): boolean {
  if (inv.finalised_at === undefined) return false
  return !isTempDocumentRef(inv.reference_number)
}

/** Total credited so far on an invoice (a positive number). */
export function creditedOn(invoiceId: string, all: Pick<Invoice, 'credits_invoice_id' | 'document_kind' | 'amount'>[]): number {
  return round2(
    all
      .filter((c) => c.credits_invoice_id === invoiceId && c.document_kind === 'credit_note')
      .reduce((s, c) => s + Math.abs(Number(c.amount) || 0), 0),
  )
}

export type CreditLine = {
  description: string
  qty: number
  unit_price: number
  include: boolean
  /** The nominated person the credited line billed, carried onto the credit note line. */
  personnel_id?: string | null
}

/** Total of the ticked lines including VAT, rounded to fils. */
export function creditTotal(lines: CreditLine[], vatRate: number): { subtotal: number; vat: number; total: number } {
  const subtotal = round2(lines.filter((l) => l.include).reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0))
  const vat = round2(subtotal * vatRate)
  return { subtotal, vat, total: round2(subtotal + vat) }
}

/** What is wrong with a credit note, or null. */
export function creditNoteProblem(
  lines: CreditLine[],
  reason: string,
  total: number,
  invoiceAmount: number,
  alreadyCredited: number,
): string | null {
  if (!reason.trim()) return 'Say why the credit note is issued (it prints on the credit note).'
  const picked = lines.filter((l) => l.include)
  if (!picked.length) return 'Tick at least one line to credit.'
  if (picked.some((l) => !l.description.trim())) return 'Every credited line needs a description.'
  if (picked.some((l) => !(Number(l.qty) > 0) || !(Number(l.unit_price) >= 0))) {
    return 'Quantities must be more than 0 and prices 0 or more.'
  }
  if (!(total > 0)) return 'The credit note total must be more than 0.'
  const left = round2(invoiceAmount - alreadyCredited)
  if (total > left + 0.01) return `The credit is more than what is left to credit on this invoice (${left}).`
  return null
}
