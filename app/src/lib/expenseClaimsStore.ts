import { db } from './db'
import { parseDealRef, type ExpenseClaim } from './expenseClaims'
import { MySpaceSetupNeeded, needsMySpaceSql } from './mySpaceStore'

export const EXPENSE_RECEIPTS_BUCKET = 'expense-receipts'

type Res = { data: unknown; error: unknown }
function check<T>(res: Res): T {
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
  return res.data as T
}

const CLAIM_SELECT = '*, hr_employees(full_name)'

export async function loadClaims(opts: { employeeId?: string; status?: string[] } = {}): Promise<ExpenseClaim[]> {
  let q = db.from('expense_claims').select(CLAIM_SELECT).is('deleted_at', null).order('claim_date', { ascending: false }).limit(500)
  if (opts.employeeId) q = q.eq('employee_id', opts.employeeId)
  if (opts.status?.length) q = q.in('status', opts.status)
  return (check<ExpenseClaim[]>(await q) || []) as ExpenseClaim[]
}

export type ClaimSaveInput = {
  id?: string
  claimDate: string
  category: string
  merchant: string
  description: string
  currency: string
  amount: string
  vatAmount: string
  fxRate: string
  linkType: 'overhead' | 'deal' | 'project'
  dealRef: string
  projectId: string
  quoteRef: string
  receiptPath: string
  receiptName: string
}

export async function saveClaim(input: ClaimSaveInput, submit: boolean): Promise<ExpenseClaim> {
  const deal = input.linkType === 'deal' ? parseDealRef(input.dealRef) : null
  const p = {
    id: input.id || '',
    claim_date: input.claimDate,
    category: input.category,
    merchant: input.merchant,
    description: input.description,
    currency: input.currency.toUpperCase(),
    amount: input.amount,
    vat_amount: input.vatAmount || '0',
    fx_rate: input.currency.toUpperCase() === 'AED' ? '1' : input.fxRate,
    link_type: input.linkType,
    deal_kind: deal?.kind ?? '',
    deal_id: deal?.id ?? '',
    project_id: input.linkType === 'project' ? input.projectId : '',
    quote_ref: input.quoteRef,
    receipt_path: input.receiptPath,
    receipt_name: input.receiptName,
  }
  const data = check<ExpenseClaim | ExpenseClaim[]>(await db.rpc('rr_expense_claim_save', { p, p_submit: submit }))
  return (Array.isArray(data) ? data[0] : data) as ExpenseClaim
}

export async function cancelClaim(id: string): Promise<void> {
  check(await db.rpc('rr_expense_claim_cancel', { p_id: id }))
}

export async function decideClaim(id: string, decision: 'approve' | 'reject', note = ''): Promise<void> {
  check(await db.rpc('rr_expense_claim_decide', { p_id: id, p_decision: decision, p_note: note }))
}

export async function markClaimPaid(id: string, paidOn: string, reference: string, proofPath = ''): Promise<void> {
  check(await db.rpc('rr_expense_claim_mark_paid', { p_id: id, p_paid_on: paidOn, p_reference: reference, p_proof_path: proofPath }))
}

export type DealOption = { value: string; label: string }

/** Open deals in the three pipelines the person can see, for the claim and timesheet pickers. */
export async function loadDealOptions(): Promise<DealOption[]> {
  const [crm, sales, ctrm] = await Promise.all([
    db.from('crm').select('id, company_name, pipeline_stage').not('pipeline_stage', 'in', '(Won,Lost)').is('deleted_at', null).order('company_name').limit(500),
    db.from('sales_deals').select('id, stage, accounts(name)').not('stage', 'in', '(signed,lost)').limit(500),
    db.from('ctrm_deals').select('id, stage, accounts(name)').not('stage', 'in', '(signed,lost)').limit(500),
  ])
  const out: DealOption[] = []
  const nameOf = (r: Record<string, unknown>) => {
    const a = r.accounts as { name?: string } | { name?: string }[] | null
    return (Array.isArray(a) ? a[0]?.name : a?.name) || 'Deal'
  }
  for (const r of (crm.data || []) as Record<string, unknown>[]) out.push({ value: `company:${r.id}`, label: `Company: ${String(r.company_name || 'Deal')}` })
  for (const r of (sales.data || []) as Record<string, unknown>[]) out.push({ value: `ai_crm:${r.id}`, label: `AI CRM: ${nameOf(r)}` })
  for (const r of (ctrm.data || []) as Record<string, unknown>[]) out.push({ value: `ctrm_next:${r.id}`, label: `CTRM Next: ${nameOf(r)}` })
  return out.sort((a, b) => a.label.localeCompare(b.label))
}

export async function loadProjectOptions(): Promise<DealOption[]> {
  const res = await db.from('delivery_projects').select('id, code, name, status').in('status', ['planned', 'active', 'on_hold']).order('name').limit(500)
  if (res.error) return []
  return ((res.data || []) as { id: string; code: string; name: string }[]).map((p) => ({
    value: p.id,
    label: p.code ? `${p.code} ${p.name}` : p.name,
  }))
}
