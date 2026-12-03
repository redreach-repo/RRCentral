import { describe, expect, it } from 'vitest'
import { parseExpenseForm } from './expense'

const base = {
  date: '2026-11-13',
  vendor: 'Acme Supplies',
  category: 'Office',
  amount: 105,
  amount_ex_vat: 100,
  vat_amount: 5,
  charges_vat: true,
  payment_method: 'Bank Transfer',
  references_text: '',
  notes: '',
  quote_ref: '',
  supplier_invoice_no: '',
  hr_employee_id: '',
}

describe('parseExpenseForm', () => {
  it('requires a vendor', () => {
    const r = parseExpenseForm({ ...base, vendor: '  ' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/vendor/i)
  })

  it('requires a positive amount', () => {
    const r = parseExpenseForm({ ...base, amount: 0, amount_ex_vat: 0, vat_amount: 0 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/amount/i)
  })

  it('allows a legacy category label', () => {
    const r = parseExpenseForm({ ...base, category: 'Custom legacy' })
    expect(r.ok).toBe(true)
  })

  it('accepts a valid expense', () => {
    const r = parseExpenseForm(base)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data.vendor).toBe('Acme Supplies')
  })

  it('requires an HR employee for staff disbursements', () => {
    const r = parseExpenseForm({
      ...base,
      category: 'Staff disbursement',
      vendor: 'Jacob',
      charges_vat: false,
      hr_employee_id: '',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/staff|HR/i)
  })

  it('accepts a staff disbursement with an employee id', () => {
    const r = parseExpenseForm({
      ...base,
      category: 'Staff disbursement',
      vendor: 'Jacob',
      charges_vat: false,
      hr_employee_id: 'emp-1',
    })
    expect(r.ok).toBe(true)
  })
})
