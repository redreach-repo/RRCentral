/**
 * HR People page: salary and IBAN are masked by default (Phase 1A). Plain values
 * appear only after "Show pay", which reads them through rr_hr_people_pay
 * (role checked, rate limited, logged). Before that SQL is applied the page
 * falls back to the plain columns it already loaded.
 */
import { maskIban, type HrPay, type HrPeopleMasked } from './fieldEncryption/fieldEncryption'

type PayRow = { id: string; basic_salary_aed: number | null; iban: string }

/** Pay map from the plain columns (fallback while the server function is missing). */
export function payFromRows(rows: readonly PayRow[]): Map<string, HrPay> {
  const out = new Map<string, HrPay>()
  for (const r of rows) out.set(r.id, { basic_salary_aed: r.basic_salary_aed, iban: r.iban || '' })
  return out
}

/** Basic salary to use for sums (end of service). null while pay is hidden or unknown. */
export function visibleSalary(row: PayRow, pay: Map<string, HrPay> | null): number | null {
  if (!pay) return null
  const p = pay.get(row.id)
  return p ? p.basic_salary_aed : null
}

/** "AED 12,345.67", "•••" (hidden) or "not set". */
export function salaryLabel(
  row: PayRow,
  pay: Map<string, HrPay> | null,
  masked: Map<string, HrPeopleMasked> | null,
  format: (n: number) => string,
): string {
  if (pay) {
    const v = visibleSalary(row, pay)
    return v == null ? 'not set' : format(v)
  }
  const m = masked?.get(row.id)
  const has = m ? m.has_salary : row.basic_salary_aed != null
  return has ? '•••' : 'not set'
}

/** Plain IBAN after "Show pay", otherwise the mask (AE•• •••• 1234). "" when there is none. */
export function ibanLabel(row: PayRow, pay: Map<string, HrPay> | null, masked: Map<string, HrPeopleMasked> | null): string {
  if (pay) return pay.get(row.id)?.iban || ''
  const m = masked?.get(row.id)
  if (m) return m.iban || ''
  return row.iban ? maskIban(row.iban) : ''
}
