import { describe, expect, it } from 'vitest'
import { ibanLabel, payFromRows, salaryLabel, visibleSalary } from './hrPayView'
import { expenseVatParts, incomeVatParts } from './finance'
import { effectiveLandedUnitCost, landedSharePerUnit } from './purchasing'
import { recomputeCommercial } from './wandersDeals'

const row = { id: 'e1', basic_salary_aed: 12345.67, iban: 'AE070331234567890129999' }
const blank = { id: 'e2', basic_salary_aed: null, iban: '' }
const fmt = (n: number) => `AED ${n.toFixed(2)}`

describe('HR pay view (masked by default)', () => {
  it('hides salary and masks IBAN until pay is shown', () => {
    expect(salaryLabel(row, null, null, fmt)).toBe('•••')
    expect(ibanLabel(row, null, null)).toBe('AE•• •••• 9999')
    expect(visibleSalary(row, null)).toBeNull()
  })

  it('uses the server masks when present (plain columns blanked by enforcement)', () => {
    const masked = new Map([['e2', { employee_id: 'e2', basic_salary: '•••', iban: 'AE•• •••• 1111', has_salary: true, has_iban: true, encrypted: true }]])
    expect(salaryLabel(blank, null, masked, fmt)).toBe('•••')
    expect(ibanLabel(blank, null, masked)).toBe('AE•• •••• 1111')
  })

  it('shows plain values after Show pay', () => {
    const pay = payFromRows([row, blank])
    expect(salaryLabel(row, pay, null, fmt)).toBe('AED 12345.67')
    expect(salaryLabel(blank, pay, null, fmt)).toBe('not set')
    expect(ibanLabel(row, pay, null)).toBe('AE070331234567890129999')
    expect(visibleSalary(row, pay)).toBe(12345.67)
  })
})

describe('Phase 1A float money conversions', () => {
  it('splits a VAT-inclusive total exactly, VAT = total - exclusive', () => {
    expect(incomeVatParts({ total_amount: 105 } as never)).toEqual({ exclusive: 100, vat: 5, inclusive: 105 })
    const p = expenseVatParts({ amount: 10.01 } as never)
    expect(p.exclusive + p.vat).toBeCloseTo(10.01, 10)
    expect(p).toEqual({ exclusive: 9.53, vat: 0.48, inclusive: 10.01 })
  })

  it('rounds landed cost half away from zero like the database', () => {
    expect(landedSharePerUnit(10, 3)).toBe(3.33)
    expect(effectiveLandedUnitCost(1.005, 0)).toBe(1.01)
    expect(effectiveLandedUnitCost(0.1, 0.2)).toBe(0.3)
  })

  it('keeps Wanders deposit + balance equal to the quote value', () => {
    const r = recomputeCommercial({ quote_value: 1000.01, estimated_cost: 800, deposit_percent: 30 } as never)
    expect(r.deposit_amount).toBe(300)
    expect(r.balance_amount).toBe(700.01)
    expect(r.estimated_profit).toBe(200.01)
  })
})
