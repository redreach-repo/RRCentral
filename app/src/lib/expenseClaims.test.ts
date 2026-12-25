import { describe, expect, it } from 'vitest'
import { toDecimalString } from './money/index'
import { claimAed, claimEditable, claimTotals, isImageReceipt, parseDealRef, vatFromGross } from './expenseClaims'
import { parseExpenseClaim, receiptFileProblem } from './schemas/mySpace'

const base = {
  claimDate: '2027-01-04',
  category: 'travel',
  merchant: 'Taxi',
  description: 'Client visit',
  currency: 'AED',
  amount: '105',
  vatAmount: '',
  fxRate: '',
  linkType: 'overhead' as const,
  dealRef: '',
  projectId: '',
  quoteRef: '',
}

describe('expense claims', () => {
  it('takes UAE VAT out of a gross amount exactly', () => {
    expect(toDecimalString(vatFromGross('105'))).toBe('5.00')
    expect(toDecimalString(vatFromGross('10.50'))).toBe('0.50')
    expect(toDecimalString(vatFromGross('0.10'))).toBe('0.00')
  })

  it('converts foreign claims to AED and leaves AED alone', () => {
    expect(toDecimalString(claimAed('100', 'AED', '9'))).toBe('100.00')
    expect(toDecimalString(claimAed('100', 'USD', '3.6725'))).toBe('367.25')
  })

  it('totals by status in AED', () => {
    const t = claimTotals([
      { status: 'submitted', amount_aed: '10.10' },
      { status: 'submitted', amount_aed: '0.20' },
      { status: 'paid', amount_aed: '5' },
    ])
    expect(toDecimalString(t.submitted)).toBe('10.30')
    expect(toDecimalString(t.paid)).toBe('5.00')
    expect(toDecimalString(t.approved)).toBe('0.00')
  })

  it('only lets drafts and submitted claims be edited', () => {
    expect(claimEditable({ status: 'draft' })).toBe(true)
    expect(claimEditable({ status: 'submitted' })).toBe(true)
    expect(claimEditable({ status: 'approved' })).toBe(false)
    expect(claimEditable({ status: 'paid' })).toBe(false)
  })

  it('reads deal references and receipt types', () => {
    expect(parseDealRef('ai_crm:11111111-1111-1111-1111-111111111111')).toEqual({ kind: 'ai_crm', id: '11111111-1111-1111-1111-111111111111' })
    expect(parseDealRef('nope:1')).toBeNull()
    expect(isImageReceipt('a/b/receipt.JPG')).toBe(true)
    expect(isImageReceipt('a/b/receipt.pdf')).toBe(false)
  })

  it('validates the claim form', () => {
    expect(parseExpenseClaim(base).ok).toBe(true)
    expect(parseExpenseClaim({ ...base, amount: '0' })).toMatchObject({ ok: false })
    expect(parseExpenseClaim({ ...base, vatAmount: '105' })).toEqual({ ok: false, error: 'VAT must be less than the amount' })
    expect(parseExpenseClaim({ ...base, currency: 'USD' })).toEqual({ ok: false, error: 'Enter the exchange rate to AED' })
    expect(parseExpenseClaim({ ...base, linkType: 'deal' })).toEqual({ ok: false, error: 'Pick the deal' })
    expect(parseExpenseClaim({ ...base, linkType: 'project', projectId: 'x' })).toEqual({ ok: false, error: 'Pick the project' })
  })

  it('checks receipt files', () => {
    expect(receiptFileProblem(null)).toBe('Choose a file')
    expect(receiptFileProblem({ type: 'application/zip', size: 1 })).toMatch(/PDF or a photo/)
    expect(receiptFileProblem({ type: 'image/png', size: 11 * 1024 * 1024 })).toMatch(/10 MB/)
    expect(receiptFileProblem({ type: 'application/pdf', size: 1000 })).toBeNull()
  })
})
