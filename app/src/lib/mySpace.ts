import { moneyOrZero, sub, sum, toDecimalString, type Money } from './money/index'

/**
 * My Space (HighMast Phase 3A): pure helpers for the employee self-service
 * screens. Data comes from the rr_my_* database functions, which only ever
 * return the signed in employee's own records.
 */

export type MyLeaveType = 'annual' | 'sick' | 'lieu' | 'unpaid' | 'other'

export const MY_LEAVE_TYPES: { value: MyLeaveType; label: string }[] = [
  { value: 'annual', label: 'Annual leave' },
  { value: 'sick', label: 'Sick leave' },
  { value: 'lieu', label: 'Leave in lieu' },
  { value: 'unpaid', label: 'Unpaid leave' },
  { value: 'other', label: 'Other leave' },
]

export function leaveTypeLabel(value: string): string {
  if (value === 'away') return 'Away'
  return MY_LEAVE_TYPES.find((t) => t.value === value)?.label ?? value
}

export const HOLIDAY_REGIONS: { value: string; label: string }[] = [
  { value: 'AE', label: 'United Arab Emirates' },
  { value: 'IN', label: 'India' },
  { value: 'PH', label: 'Philippines' },
  { value: 'PK', label: 'Pakistan' },
  { value: 'LK', label: 'Sri Lanka' },
  { value: 'NP', label: 'Nepal' },
  { value: 'EG', label: 'Egypt' },
  { value: 'UK', label: 'United Kingdom' },
  { value: 'other', label: 'Other' },
]

export function holidayRegionLabel(value: string): string {
  return HOLIDAY_REGIONS.find((r) => r.value === value)?.label ?? value
}

export type MyProfile = {
  employee_id: string
  employee_code: string
  full_name: string
  email: string
  job_title: string
  department: string
  employment_status: string
  start_date: string | null
  contract_type: string
  reports_to_id: string | null
  reports_to_name: string
  holiday_region: string
  birthday: string | null
  birthday_private: boolean
}

export type LeaveBalance = { leave_type: string; allocated: number; taken: number; pending: number; remaining: number }

export type MyDocument = {
  id: string
  doc_type: string
  title: string
  number_hint: string
  issued_on: string | null
  expires_on: string | null
  days_left: number | null
  renewal_status: string
}

export type DirectoryPerson = {
  employee_id: string
  full_name: string
  job_title: string
  department: string
  email: string
  reports_to_id: string | null
  away_today: boolean
  away_until: string | null
  birthday_day_month: string
  is_me: boolean
}

export type AwayRow = {
  employee_id: string
  full_name: string
  department: string
  starts_on: string
  ends_on: string
  leave_type: string
  status: string
}

export type Payslip = {
  run_id: string
  period_yyyy_mm: string
  run_status: string
  currency: string
  basic: number | string
  allowances: number | string
  deductions: number | string
  net: number | string
  overtime_hours: number | string
  overtime_amount: number | string
  employee_code: string
  full_name: string
  job_title: string
  department: string
}

export type CompanyPolicy = {
  id: string
  code: string
  title: string
  category: string
  summary: string
  body: string
  file_url: string
  version: number
  effective_on: string | null
  requires_ack: boolean
  active: boolean
  updated_at: string
  deleted_at: string | null
}

export type PolicyAck = { policy_id: string; policy_version: number; user_id: string; acknowledged_at: string }

export const POLICY_CATEGORIES: { value: string; label: string }[] = [
  { value: 'hr', label: 'HR' },
  { value: 'it', label: 'IT and security' },
  { value: 'finance', label: 'Finance' },
  { value: 'health_safety', label: 'Health and safety' },
  { value: 'conduct', label: 'Code of conduct' },
  { value: 'other', label: 'Other' },
]

export function policyCategoryLabel(value: string): string {
  return POLICY_CATEGORIES.find((c) => c.value === value)?.label ?? value
}

/** Policies I still need to acknowledge (current version not acknowledged). */
export function policiesToAcknowledge(policies: CompanyPolicy[], acks: PolicyAck[], userId: string): CompanyPolicy[] {
  const mine = new Set(acks.filter((a) => a.user_id === userId).map((a) => `${a.policy_id}:${a.policy_version}`))
  return policies.filter((p) => p.active && !p.deleted_at && p.requires_ack && !mine.has(`${p.id}:${p.version}`))
}

export function myAckFor(policy: CompanyPolicy, acks: PolicyAck[], userId: string): PolicyAck | null {
  return acks.find((a) => a.policy_id === policy.id && a.policy_version === policy.version && a.user_id === userId) ?? null
}

const DAYS_FORMAT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2, useGrouping: false })

/** Days shown as text, e.g. 2.5 -> "2.5", 3 -> "3". */
export function formatDays(n: number | string): string {
  return DAYS_FORMAT.format(Number(n) || 0)
}

/** Expiry tone for a document: expired, within 30 days, within 90 days, fine. */
export function expiryTone(daysLeft: number | null): 'danger' | 'warn' | 'notice' | 'ok' | 'none' {
  if (daysLeft === null || daysLeft === undefined) return 'none'
  if (daysLeft < 0) return 'danger'
  if (daysLeft <= 30) return 'warn'
  if (daysLeft <= 90) return 'notice'
  return 'ok'
}

export function expiryText(daysLeft: number | null): string {
  if (daysLeft === null || daysLeft === undefined) return 'No expiry date'
  if (daysLeft < 0) return `Expired ${-daysLeft} day${daysLeft === -1 ? '' : 's'} ago`
  if (daysLeft === 0) return 'Expires today'
  return `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`
}

/** Inclusive days between two ISO dates (0 when the range is backwards). */
export function daysBetween(startsOn: string, endsOn: string): number {
  const a = Date.parse(`${startsOn}T00:00:00Z`)
  const b = Date.parse(`${endsOn}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0
  return Math.floor((b - a) / 86_400_000) + 1
}

/** Working days (Monday to Friday, the UAE working week) between two dates, inclusive. */
export function workingDaysBetween(startsOn: string, endsOn: string): number {
  const total = daysBetween(startsOn, endsOn)
  let n = 0
  const start = Date.parse(`${startsOn}T00:00:00Z`)
  for (let i = 0; i < total; i++) {
    const d = new Date(start + i * 86_400_000).getUTCDay()
    if (d !== 0 && d !== 6) n++
  }
  return n
}

export type OrgNode = DirectoryPerson & { reports: OrgNode[] }

/** Org chart: people under their manager; anyone whose manager is missing (or a loop) sits at the top. */
export function buildOrgTree(people: DirectoryPerson[]): OrgNode[] {
  const byId = new Map<string, OrgNode>(people.map((p) => [p.employee_id, { ...p, reports: [] }]))
  const roots: OrgNode[] = []
  for (const node of byId.values()) {
    const parent = node.reports_to_id ? byId.get(node.reports_to_id) : undefined
    if (parent && !reachesUp(parent, node.employee_id, byId)) parent.reports.push(node)
    else roots.push(node)
  }
  const sortTree = (list: OrgNode[]) => {
    list.sort((a, b) => a.full_name.localeCompare(b.full_name))
    for (const n of list) sortTree(n.reports)
  }
  sortTree(roots)
  return roots
}

function reachesUp(start: OrgNode, target: string, byId: Map<string, OrgNode>): boolean {
  const seen = new Set<string>()
  let cur: OrgNode | undefined = start
  while (cur) {
    if (cur.employee_id === target) return true
    if (seen.has(cur.employee_id)) return true
    seen.add(cur.employee_id)
    cur = cur.reports_to_id ? byId.get(cur.reports_to_id) : undefined
  }
  return false
}

/** Away people for the dashboard widget: today first, then the next days. */
export function whoIsAway(rows: AwayRow[], todayIso: string): { today: AwayRow[]; soon: AwayRow[] } {
  const today = rows.filter((r) => r.starts_on <= todayIso && r.ends_on >= todayIso)
  const soon = rows.filter((r) => r.starts_on > todayIso).sort((a, b) => a.starts_on.localeCompare(b.starts_on))
  return { today, soon }
}

/** Days of a month grid row: which people are away on each date. */
export function awayByDate(rows: AwayRow[], dates: string[]): Map<string, AwayRow[]> {
  const out = new Map<string, AwayRow[]>()
  for (const d of dates) out.set(d, rows.filter((r) => r.starts_on <= d && r.ends_on >= d))
  return out
}

export function monthDates(year: number, monthIndex: number): string[] {
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  return Array.from({ length: days }, (_, i) => new Date(Date.UTC(year, monthIndex, i + 1)).toISOString().slice(0, 10))
}

export type PayslipLine = { label: string; amount: Money }

/** Payslip lines with exact money (bigint minor units). Overtime is shown inside allowances. */
export function payslipBreakdown(p: Payslip): {
  earnings: PayslipLine[]
  deductions: PayslipLine[]
  gross: Money
  net: Money
  checkNet: Money
} {
  const cur = p.currency || 'AED'
  const basic = moneyOrZero(p.basic, cur)
  const allowances = moneyOrZero(p.allowances, cur)
  const overtime = moneyOrZero(p.overtime_amount, cur)
  const otherAllowances = sub(allowances, overtime)
  const deductions = moneyOrZero(p.deductions, cur)
  const earnings: PayslipLine[] = [{ label: 'Basic salary', amount: basic }]
  if (otherAllowances.minor !== 0n) earnings.push({ label: 'Allowances', amount: otherAllowances })
  if (overtime.minor !== 0n) earnings.push({ label: `Overtime (${formatDays(p.overtime_hours)} hours)`, amount: overtime })
  const gross = sum(earnings.map((e) => e.amount), cur)
  const ded: PayslipLine[] = deductions.minor !== 0n ? [{ label: 'Deductions', amount: deductions }] : []
  return {
    earnings,
    deductions: ded,
    gross,
    net: moneyOrZero(p.net, cur),
    checkNet: sub(gross, deductions),
  }
}

export function periodLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number)
  if (!y || !m) return yyyyMm
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export function moneyText(m: Money): string {
  return `${m.currency} ${toDecimalString(m).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}
