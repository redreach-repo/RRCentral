/**
 * Service contracts with clients (consultancy, marketing, outsourced work) and
 * the invoices raised against them. Pure helpers: no database here.
 * Tables: supabase/migrations/20261343090000_service_contracts.sql.
 */
import { round2 } from './money'

export const CONTRACT_TYPES = [
  { value: 'consultancy', label: 'Consultancy' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'outsourced', label: 'Outsourced work' },
  { value: 'other', label: 'Other' },
] as const
export type ContractType = (typeof CONTRACT_TYPES)[number]['value']

export const CONTRACT_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'ended', label: 'Ended' },
  { value: 'cancelled', label: 'Cancelled' },
] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]['value']

export const BILLING_CYCLES = [
  { value: 'monthly', label: 'Monthly', months: 1 },
  { value: 'quarterly', label: 'Quarterly', months: 3 },
  { value: 'yearly', label: 'Yearly', months: 12 },
] as const
export type BillingCycle = (typeof BILLING_CYCLES)[number]['value']

export interface ServiceContract {
  id: string
  tenant_id?: string
  client_id: string
  title: string
  contract_type: ContractType
  reference: string
  division_code: string
  status: ContractStatus
  start_date: string
  end_date: string | null
  billing_cycle: BillingCycle
  /** Fee per billing cycle, before VAT. */
  fee_amount: number
  currency: string
  vat_mode: 'standard' | 'zero'
  payment_terms: string
  /** Wording for the invoice line; the period is added after it. */
  invoice_line: string
  document_url: string
  notes: string
  merged_from_client_id?: string | null
  created_by: string
  created_at: string
  updated_at: string
  deleted_at?: string | null
}

/** The few invoice fields the contract screens need. */
export interface ContractInvoiceRef {
  id: string
  reference_number: string
  date: string | null
  amount: number
  status: string
  payment_status?: string
  service_contract_id?: string | null
  service_period?: string | null
  deleted_at?: string | null
}

export const typeLabel = (t: string) => CONTRACT_TYPES.find((x) => x.value === t)?.label || t
export const statusLabel = (t: string) => CONTRACT_STATUSES.find((x) => x.value === t)?.label || t
export const cycleLabel = (t: string) => BILLING_CYCLES.find((x) => x.value === t)?.label || t
const cycleMonths = (t: string) => BILLING_CYCLES.find((x) => x.value === t)?.months ?? 1

/** 'YYYY-MM' of a date string or Date (local calendar). */
export function monthOf(d: string | Date): string {
  if (typeof d === 'string') return d.slice(0, 7)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** 'YYYY-MM' -> 'YYYY-MM-01'. */
export const periodDate = (month: string) => `${month.slice(0, 7)}-01`

function monthIndex(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return y * 12 + (m - 1)
}

function monthFromIndex(i: number): string {
  const y = Math.floor(i / 12)
  return `${y}-${String((i % 12) + 1).padStart(2, '0')}`
}

export function addMonths(month: string, n: number): string {
  return monthFromIndex(monthIndex(month) + n)
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** 'November 2026'. */
export function monthName(month: string): string {
  const i = monthIndex(month)
  return `${MONTH_NAMES[i % 12]} ${Math.floor(i / 12)}`
}

/** What one invoice of this contract covers, starting at `month`: 'November 2026' or 'November 2026 to January 2027'. */
export function periodLabel(contract: Pick<ServiceContract, 'billing_cycle'>, month: string): string {
  const n = cycleMonths(contract.billing_cycle)
  if (n === 1) return monthName(month)
  return `${monthName(month)} to ${monthName(addMonths(month, n - 1))}`
}

/** Is this contract running in that month (dates only, not status)? */
export function runsInMonth(contract: Pick<ServiceContract, 'start_date' | 'end_date'>, month: string): boolean {
  if (!contract.start_date) return false
  if (monthOf(contract.start_date) > month) return false
  if (contract.end_date && monthOf(contract.end_date) < month) return false
  return true
}

/**
 * Is `month` a billing month of this contract? Monthly bills every month it
 * runs; quarterly and yearly bill every 3rd / 12th month from the start month.
 */
export function isBillingMonth(contract: Pick<ServiceContract, 'start_date' | 'end_date' | 'billing_cycle'>, month: string): boolean {
  if (!runsInMonth(contract, month)) return false
  const n = cycleMonths(contract.billing_cycle)
  return (monthIndex(month) - monthIndex(monthOf(contract.start_date))) % n === 0
}

/** Contracts that may be invoiced: not archived, not draft or cancelled. */
export function isBillable(contract: Pick<ServiceContract, 'status' | 'deleted_at'>): boolean {
  return !contract.deleted_at && (contract.status === 'active' || contract.status === 'ended' || contract.status === 'on_hold')
}

const isCancelled = (inv: ContractInvoiceRef) => /cancel/i.test(inv.status || '')

/** Live (not archived, not cancelled) invoices of a contract, newest period first. */
export function invoicesOf(contractId: string, invoices: ContractInvoiceRef[]): ContractInvoiceRef[] {
  return invoices
    .filter((i) => i.service_contract_id === contractId && !i.deleted_at && !isCancelled(i))
    .sort((a, b) => String(b.service_period || b.date || '').localeCompare(String(a.service_period || a.date || '')))
}

/** Invoices of this contract for that billing month. */
export function invoicesForMonth(contractId: string, month: string, invoices: ContractInvoiceRef[]): ContractInvoiceRef[] {
  return invoicesOf(contractId, invoices).filter((i) => monthOf(i.service_period || i.date || '') === month)
}

export type DueRow = { contract: ServiceContract; month: string; label: string }

/**
 * Contracts to invoice for `month`: active, a billing month, and no live
 * invoice for that month yet. On hold and ended contracts are left out.
 */
export function dueForMonth(contracts: ServiceContract[], invoices: ContractInvoiceRef[], month: string): DueRow[] {
  return contracts
    .filter((c) => !c.deleted_at && c.status === 'active' && isBillingMonth(c, month))
    .filter((c) => invoicesForMonth(c.id, month, invoices).length === 0)
    .map((c) => ({ contract: c, month, label: periodLabel(c, month) }))
}

/** Link that opens a new invoice for this contract and month on the Invoices page. */
export const raiseInvoiceHref = (contractId: string, month: string) =>
  `/invoices?contract=${encodeURIComponent(contractId)}&period=${encodeURIComponent(month)}`

/** The invoice line for one billing period. */
export function invoiceLineFor(contract: Pick<ServiceContract, 'invoice_line' | 'title' | 'billing_cycle'>, month: string): string {
  const what = contract.invoice_line.trim() || contract.title.trim()
  return `${what} for ${periodLabel(contract, month)}`
}

/** Ends within `days` days of `today` (and has not ended yet). */
export function endsSoon(contract: Pick<ServiceContract, 'end_date' | 'status'>, today: Date, days = 30): boolean {
  if (!contract.end_date || contract.status !== 'active') return false
  const end = new Date(`${contract.end_date}T00:00:00`)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const diff = (end.getTime() - start.getTime()) / 86_400_000
  return diff >= 0 && diff <= days
}

/** The fee as one month's worth, for the monthly total (quarterly / 3, yearly / 12). */
export function monthlyValue(contract: Pick<ServiceContract, 'fee_amount' | 'billing_cycle'>): number {
  return round2((Number(contract.fee_amount) || 0) / cycleMonths(contract.billing_cycle))
}

export type ContractForm = {
  client_id: string
  title: string
  contract_type: ContractType
  reference: string
  division_code: string
  status: ContractStatus
  start_date: string
  end_date: string
  billing_cycle: BillingCycle
  fee_amount: string
  vat_mode: 'standard' | 'zero'
  payment_terms: string
  invoice_line: string
  document_url: string
  notes: string
}

export type ContractRow = Omit<
  ServiceContract,
  'id' | 'tenant_id' | 'created_by' | 'created_at' | 'updated_at' | 'deleted_at' | 'currency' | 'merged_from_client_id'
>

export function emptyContractForm(today: string): ContractForm {
  return {
    client_id: '',
    title: '',
    contract_type: 'consultancy',
    reference: '',
    division_code: '',
    status: 'active',
    start_date: today,
    end_date: '',
    billing_cycle: 'monthly',
    fee_amount: '',
    vat_mode: 'standard',
    payment_terms: '',
    invoice_line: '',
    document_url: '',
    notes: '',
  }
}

export function contractToForm(c: ServiceContract): ContractForm {
  return {
    client_id: c.client_id,
    title: c.title,
    contract_type: c.contract_type,
    reference: c.reference || '',
    division_code: c.division_code || '',
    status: c.status,
    start_date: c.start_date || '',
    end_date: c.end_date || '',
    billing_cycle: c.billing_cycle,
    fee_amount: String(c.fee_amount ?? ''),
    vat_mode: c.vat_mode,
    payment_terms: c.payment_terms || '',
    invoice_line: c.invoice_line || '',
    document_url: c.document_url || '',
    notes: c.notes || '',
  }
}

/** Checks the form and returns the row to save, or the first problem in plain words. */
export function parseContractForm(f: ContractForm): { ok: true; row: ContractRow } | { ok: false; error: string } {
  if (!f.client_id) return { ok: false, error: 'Pick the client.' }
  if (!f.title.trim()) return { ok: false, error: 'Give the contract a title, for example "Monthly consultancy".' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.start_date)) return { ok: false, error: 'Enter the start date.' }
  if (f.end_date && !/^\d{4}-\d{2}-\d{2}$/.test(f.end_date)) return { ok: false, error: 'The end date is not a date.' }
  if (f.end_date && f.end_date < f.start_date) return { ok: false, error: 'The end date is before the start date.' }
  const fee = Number(String(f.fee_amount).replace(/,/g, '').trim() || '0')
  if (!Number.isFinite(fee) || fee < 0) return { ok: false, error: 'The fee must be a number, 0 or more.' }
  const url = f.document_url.trim()
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: 'The agreement link must start with https://' }
  return {
    ok: true,
    row: {
      client_id: f.client_id,
      title: f.title.trim(),
      contract_type: f.contract_type,
      reference: f.reference.trim(),
      division_code: f.division_code,
      status: f.status,
      start_date: f.start_date,
      end_date: f.end_date || null,
      billing_cycle: f.billing_cycle,
      fee_amount: round2(fee),
      vat_mode: f.vat_mode,
      payment_terms: f.payment_terms.trim(),
      invoice_line: f.invoice_line.trim(),
      document_url: url,
      notes: f.notes.trim(),
    },
  }
}
