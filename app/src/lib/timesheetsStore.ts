import { db } from './db'
import { MySpaceSetupNeeded, needsMySpaceSql } from './mySpaceStore'
import type { GridEntry, Timesheet } from './timesheets'

type Res = { data: unknown; error: unknown }
function check<T>(res: Res): T {
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
  return res.data as T
}
const first = <T,>(d: T | T[]) => (Array.isArray(d) ? d[0] : d)

export async function loadWeekEntries(userId: string, from: string, to: string): Promise<GridEntry[]> {
  const res = await db
    .from('time_entries')
    .select('id, account_id, date, hours, category, note, deal_kind, deal_id, accounts(name)')
    .eq('user_id', userId)
    .gte('date', from)
    .lte('date', to)
    .order('date')
  return (check<GridEntry[]>(res) || []) as GridEntry[]
}

export async function loadMyTimesheet(userId: string, weekStart: string): Promise<Timesheet | null> {
  const res = await db.from('timesheets').select('*').eq('user_id', userId).eq('week_start', weekStart).maybeSingle()
  return (check<Timesheet | null>(res) ?? null) as Timesheet | null
}

export async function loadAccountOptions(): Promise<{ value: string; label: string }[]> {
  const res = await db.from('accounts').select('id, name').order('name').limit(1000)
  if (res.error) return []
  return ((res.data || []) as { id: string; name: string }[]).map((a) => ({ value: a.id, label: a.name }))
}

export async function addTimeEntry(input: {
  userId: string
  userEmail: string
  accountId: string
  date: string
  hours: string
  category: string
  note: string
  dealKind: string | null
  dealId: string | null
}): Promise<void> {
  check(
    await db.from('time_entries').insert({
      user_id: input.userId,
      user_email: input.userEmail,
      account_id: input.accountId,
      date: input.date,
      hours: input.hours,
      category: input.category,
      note: input.note,
      deal_kind: input.dealKind,
      deal_id: input.dealId,
    }),
  )
}

export async function deleteTimeEntry(id: string): Promise<void> {
  check(await db.from('time_entries').delete().eq('id', id))
}

export async function submitWeek(weekStart: string): Promise<Timesheet> {
  return first(check<Timesheet | Timesheet[]>(await db.rpc('rr_timesheet_submit', { p_week_start: weekStart })))
}

export async function withdrawWeek(weekStart: string): Promise<void> {
  check(await db.rpc('rr_timesheet_withdraw', { p_week_start: weekStart }))
}

export async function loadTimesheetsToApprove(): Promise<Timesheet[]> {
  const res = await db.from('timesheets').select('*, app_users!timesheets_user_id_fkey(name, email)').eq('status', 'submitted').order('week_start').limit(200)
  if (res.error) {
    const plain = await db.from('timesheets').select('*').eq('status', 'submitted').order('week_start').limit(200)
    return (check<Timesheet[]>(plain) || []) as Timesheet[]
  }
  return (res.data || []) as Timesheet[]
}

export async function decideTimesheet(id: string, decision: 'approve' | 'reject', note = ''): Promise<void> {
  check(await db.rpc('rr_timesheet_decide', { p_id: id, p_decision: decision, p_note: note }))
}

export type CostRate = { employee_id: string; full_name: string; department: string; app_user_id: string | null; hourly_cost_rate: number | null; encrypted: boolean }

export async function loadCostRates(): Promise<CostRate[]> {
  return (check<CostRate[]>(await db.rpc('rr_hr_cost_rates')) || []) as CostRate[]
}

export async function setCostRate(employeeId: string, rate: string | null): Promise<void> {
  check(await db.rpc('rr_hr_cost_rate_set', { p_employee: employeeId, p_rate: rate === null || rate === '' ? null : rate }))
}

export type DealCost = {
  deal_kind: 'company' | 'ai_crm' | 'ctrm_next'
  deal_id: string
  deal_name: string
  stage: string
  outcome: 'open' | 'won' | 'lost'
  hours: number
  hours_without_rate: number
  time_cost: number | string
  expense_cost: number | string
  total_cost: number | string
}

export async function loadProspectingCosts(from?: string, to?: string): Promise<DealCost[]> {
  return (check<DealCost[]>(await db.rpc('rr_prospecting_cost_per_deal', { p_from: from || null, p_to: to || null })) || []) as DealCost[]
}

export type ClientMargin = {
  client_id: string
  client_name: string
  revenue: number | string
  time_hours: number
  time_cost: number | string
  project_cost: number | string
  delivery_cost: number | string
  margin: number | string
  margin_percent: number | null
}

export async function loadDeliveryMargins(from?: string, to?: string): Promise<ClientMargin[]> {
  return (check<ClientMargin[]>(await db.rpc('rr_client_delivery_margin', { p_from: from || null, p_to: to || null })) || []) as ClientMargin[]
}
