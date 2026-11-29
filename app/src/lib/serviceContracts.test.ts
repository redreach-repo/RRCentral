import { describe, expect, it } from 'vitest'
import {
  addMonths,
  contractCaption,
  cyclePeriod,
  dueDate,
  monthBounds,
  periodRangeLabel,
  dueForMonth,
  emptyContractForm,
  endsSoon,
  invoiceLineFor,
  invoicesForMonth,
  isBillingMonth,
  monthlyValue,
  monthName,
  parseContractForm,
  periodLabel,
  runsInMonth,
  type ContractInvoiceRef,
  type ServiceContract,
} from './serviceContracts'

function contract(p: Partial<ServiceContract> = {}): ServiceContract {
  return {
    id: 'c1',
    client_id: 'cl1',
    title: 'Monthly consultancy',
    contract_type: 'consultancy',
    contract_number: 'FZC-CA-2026-0001',
    client_licence_no: '',
    our_signatory: '',
    our_signed_on: null,
    client_signatory: '',
    client_signed_on: null,
    contract_date: '2026-11-02',
    division_code: '',
    status: 'active',
    start_date: '2026-09-15',
    end_date: null,
    billing_cycle: 'monthly',
    fee_amount: 12000,
    currency: 'AED',
    vat_mode: 'standard',
    payment_terms: '',
    payment_days: 30,
    invoice_line: '',
    document_url: '',
    notes: '',
    created_by: '',
    created_at: '',
    updated_at: '',
    ...p,
  }
}

function inv(p: Partial<ContractInvoiceRef>): ContractInvoiceRef {
  return { id: 'i', reference_number: 'RR-03-26001', date: '2026-11-30', amount: 12600, status: 'Sent', ...p }
}

describe('months', () => {
  it('adds months across years and names them', () => {
    expect(addMonths('2026-11', 3)).toBe('2027-02')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(monthName('2026-11')).toBe('November 2026')
  })

  it('labels a period by billing cycle', () => {
    expect(periodLabel(contract(), '2026-11')).toBe('November 2026')
    expect(periodLabel(contract({ billing_cycle: 'quarterly' }), '2026-11')).toBe('November 2026 to January 2027')
    expect(periodLabel(contract({ billing_cycle: 'yearly' }), '2026-11')).toBe('November 2026 to October 2027')
  })
})

describe('which months a contract bills', () => {
  it('runs from its start month to its end month', () => {
    const c = contract({ start_date: '2026-09-15', end_date: '2026-12-10' })
    expect(runsInMonth(c, '2026-08')).toBe(false)
    expect(runsInMonth(c, '2026-09')).toBe(true)
    expect(runsInMonth(c, '2026-12')).toBe(true)
    expect(runsInMonth(c, '2027-01')).toBe(false)
  })

  it('monthly bills every month; quarterly every third month from the start', () => {
    expect(isBillingMonth(contract(), '2026-10')).toBe(true)
    const q = contract({ billing_cycle: 'quarterly' })
    expect(['2026-09', '2026-10', '2026-11', '2026-12'].map((m) => isBillingMonth(q, m))).toEqual([true, false, false, true])
    const y = contract({ billing_cycle: 'yearly' })
    expect(isBillingMonth(y, '2027-09')).toBe(true)
    expect(isBillingMonth(y, '2027-08')).toBe(false)
  })
})

describe('to invoice this month', () => {
  const contracts = [
    contract({ id: 'a' }),
    contract({ id: 'b', title: 'Marketing retainer' }),
    contract({ id: 'c', status: 'on_hold' }),
    contract({ id: 'd', status: 'draft' }),
    contract({ id: 'e', deleted_at: '2026-11-01' }),
    contract({ id: 'f', start_date: '2026-12-01' }),
    contract({ id: 'g', billing_cycle: 'quarterly', start_date: '2026-10-01' }),
  ]

  it('lists active contracts with no invoice for the month', () => {
    const invoices = [
      inv({ id: '1', service_contract_id: 'a', service_period_start: '2026-11-01' }),
      inv({ id: '2', service_contract_id: 'b', service_period_start: '2026-10-01' }),
    ]
    expect(dueForMonth(contracts, invoices, '2026-11').map((r) => r.contract.id)).toEqual(['b'])
  })

  it('a cancelled or archived invoice does not count as invoiced', () => {
    const invoices = [
      inv({ id: '1', service_contract_id: 'a', service_period_start: '2026-11-01', status: 'Cancelled' }),
      inv({ id: '2', service_contract_id: 'b', service_period_start: '2026-11-01', deleted_at: '2026-11-20' }),
    ]
    expect(dueForMonth(contracts, invoices, '2026-11').map((r) => r.contract.id)).toEqual(['a', 'b'])
    expect(invoicesForMonth('a', '2026-11', invoices)).toEqual([])
  })

  it('a quarterly contract shows up in its billing months only', () => {
    expect(dueForMonth(contracts, [], '2027-01').map((r) => r.contract.id)).toContain('g')
    expect(dueForMonth(contracts, [], '2026-12').map((r) => r.contract.id)).not.toContain('g')
  })
})

describe('invoice line and values', () => {
  it('uses the invoice wording, else the title, with the period', () => {
    expect(invoiceLineFor(contract(), '2026-11-01', '2026-11-30')).toBe('Monthly consultancy, November 2026')
    expect(invoiceLineFor(contract({ invoice_line: 'Business advisory services' }), '2026-11-01', '2027-01-31')).toBe(
      'Business advisory services, November 2026 to January 2027',
    )
    expect(invoiceLineFor(contract(), '2026-11-15', '2026-11-30')).toBe('Monthly consultancy, 15 Nov 2026 to 30 Nov 2026')
  })

  it('monthly value spreads quarterly and yearly fees', () => {
    expect(monthlyValue(contract({ fee_amount: 9000, billing_cycle: 'quarterly' }))).toBe(3000)
    expect(monthlyValue(contract({ fee_amount: 10000, billing_cycle: 'yearly' }))).toBe(833.33)
  })

  it('ends soon within 30 days', () => {
    const today = new Date(2026, 10, 29)
    expect(endsSoon(contract({ end_date: '2026-12-15' }), today)).toBe(true)
    expect(endsSoon(contract({ end_date: '2027-02-15' }), today)).toBe(false)
    expect(endsSoon(contract({ end_date: '2026-11-01' }), today)).toBe(false)
  })
})

describe('caption, periods and due date', () => {
  it('names the agreement, number and date', () => {
    expect(contractCaption(contract())).toBe('Services under Consultancy Agreement FZC-CA-2026-0001 dated 2 November 2026')
    expect(contractCaption(contract({ contract_type: 'outsourced', contract_number: '', contract_date: null }))).toBe(
      'Services under Outsourced Work Agreement "Monthly consultancy"',
    )
  })

  it('gives each cycle its period', () => {
    expect(monthBounds('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' })
    expect(cyclePeriod(contract({ billing_cycle: 'quarterly' }), '2026-11')).toEqual({ start: '2026-11-01', end: '2027-01-31' })
    expect(periodRangeLabel('2026-11-01', '2026-11-30')).toBe('1 Nov 2026 to 30 Nov 2026')
  })

  it('due date is the invoice date plus payment days', () => {
    expect(dueDate('2026-11-30', 30)).toBe('2026-12-30')
    expect(dueDate('2026-11-30', null)).toBeNull()
  })
})

describe('contract form', () => {
  const base = { ...emptyContractForm('2026-11-01'), client_id: 'cl1', title: ' Retainer ', fee_amount: '12,500' }

  it('saves a good form', () => {
    const r = parseContractForm(base)
    expect(r.ok && r.row).toMatchObject({ title: 'Retainer', fee_amount: 12500, end_date: null })
  })

  it('says what is wrong', () => {
    const err = (f: Partial<typeof base>) => {
      const r = parseContractForm({ ...base, ...f })
      return r.ok ? '' : r.error
    }
    expect(err({ client_id: '' })).toMatch(/client/)
    expect(err({ title: ' ' })).toMatch(/title/)
    expect(err({ end_date: '2026-10-01' })).toMatch(/before the start/)
    expect(err({ fee_amount: '-5' })).toMatch(/0 or more/)
    expect(err({ document_url: 'drive.google.com/x' })).toMatch(/https/)
    expect(err({ currency: 'dollars' })).toMatch(/3 letter/)
    expect(err({ payment_days: '2.5' })).toMatch(/whole number/)
  })
})
