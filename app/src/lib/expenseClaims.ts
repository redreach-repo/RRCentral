import { add, convert, divide, moneyOrZero, multiply, sub, zero, type Money } from './money/index'

/** Employee expense claims (HighMast Phase 3B): pure helpers. Money is exact (bigint minor units). */

export type ClaimStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'canceled'
export type DealKind = 'company' | 'ai_crm' | 'ctrm_next'

export type ExpenseClaim = {
  id: string
  claim_number: string
  employee_id: string
  claim_date: string
  category: string
  merchant: string
  description: string
  currency: string
  amount: number | string
  vat_amount: number | string
  fx_rate: number | string
  amount_aed: number | string
  vat_aed: number | string
  link_type: 'overhead' | 'deal' | 'project'
  deal_kind: DealKind | null
  deal_id: string | null
  quote_ref: string
  project_id: string | null
  receipt_path: string
  receipt_name: string
  status: ClaimStatus
  submitted_at: string | null
  decided_at: string | null
  decision_note: string
  paid_on: string | null
  payment_reference: string
  payment_proof_path: string
  ledger_note: string
  approval_journal_id: string | null
  payment_journal_id: string | null
  created_at: string
  hr_employees?: { full_name: string } | null
}

export const CLAIM_CATEGORIES: { value: string; label: string }[] = [
  { value: 'travel', label: 'Travel and taxis' },
  { value: 'fuel', label: 'Fuel' },
  { value: 'parking', label: 'Parking and tolls (Salik)' },
  { value: 'meals', label: 'Meals' },
  { value: 'accommodation', label: 'Accommodation' },
  { value: 'client_entertainment', label: 'Client entertainment' },
  { value: 'office_supplies', label: 'Office supplies' },
  { value: 'phone_internet', label: 'Phone and internet' },
  { value: 'training', label: 'Training' },
  { value: 'visa_fees', label: 'Visa and government fees' },
  { value: 'other', label: 'Other' },
]

export function claimCategoryLabel(value: string): string {
  return CLAIM_CATEGORIES.find((c) => c.value === value)?.label ?? value
}

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved, to pay',
  rejected: 'Rejected',
  paid: 'Paid',
  canceled: 'Cancelled',
}

export const DEAL_KIND_LABEL: Record<DealKind, string> = {
  company: 'Company pipeline',
  ai_crm: 'AI CRM',
  ctrm_next: 'CTRM Next',
}

/** UAE standard VAT included in a gross amount (5/105), exact to the fil. */
export function vatFromGross(gross: string | number, currency = 'AED', ratePercent = 5): Money {
  const g = moneyOrZero(gross, currency)
  const net = divide(multiply(g, 100), 100 + ratePercent)
  return sub(g, net)
}

/** AED value of a claim amount at its exchange rate (AED claims use 1). Same rounding as the database. */
export function claimAed(amount: string | number, currency: string, fxRate: string | number): Money {
  const m = moneyOrZero(amount, currency || 'AED')
  if ((currency || 'AED') === 'AED') return moneyOrZero(amount, 'AED')
  return convert(m, String(fxRate || '1'), 'AED')
}

/** Totals per status for a list of claims, in AED. */
export function claimTotals(claims: Pick<ExpenseClaim, 'status' | 'amount_aed'>[]): Record<ClaimStatus, Money> {
  const out: Record<ClaimStatus, Money> = {
    draft: zero('AED'),
    submitted: zero('AED'),
    approved: zero('AED'),
    rejected: zero('AED'),
    paid: zero('AED'),
    canceled: zero('AED'),
  }
  for (const c of claims) out[c.status] = add(out[c.status], moneyOrZero(c.amount_aed, 'AED'))
  return out
}

export function claimEditable(c: Pick<ExpenseClaim, 'status'>): boolean {
  return c.status === 'draft' || c.status === 'submitted'
}

/** "ai_crm:<uuid>" from a deal pick list value, or null. */
export function parseDealRef(ref: string): { kind: DealKind; id: string } | null {
  const m = /^(company|ai_crm|ctrm_next):([0-9a-f-]{36})$/.exec(ref)
  return m ? { kind: m[1] as DealKind, id: m[2] } : null
}

export function isImageReceipt(nameOrPath: string): boolean {
  return /\.(jpe?g|png|webp|heic)$/i.test(nameOrPath)
}
