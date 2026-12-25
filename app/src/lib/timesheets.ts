import { add, moneyOrZero, multiply, zero, type Money } from './money/index'

/** Weekly timesheets (HighMast Phase 3C): grid helpers over time_entries. Weeks start on Monday (UAE working week). */

export type TimesheetStatus = 'draft' | 'submitted' | 'approved' | 'rejected'

export type Timesheet = {
  id: string
  user_id: string
  employee_id: string | null
  week_start: string
  status: TimesheetStatus
  total_hours: number
  submitted_at: string | null
  decided_at: string | null
  decision_note: string
  app_users?: { name: string; email: string } | null
}

export type GridEntry = {
  id: string
  account_id: string
  date: string
  hours: number | string
  category: string
  note: string
  deal_kind: string | null
  deal_id: string | null
  accounts?: { name: string } | null
}

export const TIMESHEET_STATUS_LABEL: Record<TimesheetStatus, string> = {
  draft: 'Not submitted',
  submitted: 'Submitted, waiting for approval',
  approved: 'Approved',
  rejected: 'Sent back',
}

export function toIso(d: Date): string {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)
}

/** Monday of the week that holds this ISO date. */
export function weekStart(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`)
  const dow = new Date(t).getUTCDay() // 0 Sunday
  const back = (dow + 6) % 7
  return new Date(t - back * 86_400_000).toISOString().slice(0, 10)
}

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export type GridRow = {
  key: string
  account_id: string
  account_name: string
  category: string
  deal_kind: string | null
  deal_id: string | null
  hours: Record<string, number>
  entries: Record<string, GridEntry[]>
  total: number
}

const CENTI = (n: number | string) => Math.round((Number(n) || 0) * 100) // money-guard: not money (hours)

/** Group a week's entries into rows: one per account, category and deal. Hours are added in hundredths, so 0.1 + 0.2 = 0.3. */
export function buildGrid(entries: GridEntry[], dates: string[]): { rows: GridRow[]; dayTotals: Record<string, number>; total: number } {
  const map = new Map<string, GridRow & { c: Record<string, number> }>()
  for (const e of entries) {
    const key = `${e.account_id}|${e.category}|${e.deal_kind || ''}|${e.deal_id || ''}`
    let row = map.get(key)
    if (!row) {
      row = {
        key,
        account_id: e.account_id,
        account_name: e.accounts?.name || 'Account',
        category: e.category,
        deal_kind: e.deal_kind,
        deal_id: e.deal_id,
        hours: {},
        entries: {},
        total: 0,
        c: {},
      }
      map.set(key, row)
    }
    row.c[e.date] = (row.c[e.date] || 0) + CENTI(e.hours)
    ;(row.entries[e.date] ||= []).push(e)
  }
  const dayC: Record<string, number> = Object.fromEntries(dates.map((d) => [d, 0]))
  let totalC = 0
  const rows: GridRow[] = []
  for (const r of map.values()) {
    let rowC = 0
    for (const d of dates) {
      const v = r.c[d] || 0
      r.hours[d] = v / 100
      rowC += v
      dayC[d] = (dayC[d] || 0) + v
    }
    totalC += rowC
    const { c: _c, ...rest } = r
    void _c
    rows.push({ ...rest, total: rowC / 100 })
  }
  rows.sort((a, b) => a.account_name.localeCompare(b.account_name) || a.category.localeCompare(b.category))
  return {
    rows,
    dayTotals: Object.fromEntries(Object.entries(dayC).map(([d, v]) => [d, v / 100])),
    total: totalC / 100,
  }
}

export function weekLocked(status: TimesheetStatus | null | undefined): boolean {
  return status === 'submitted' || status === 'approved'
}

/** A day's hours must be between 0 and 24. Returns a message or null. */
export function dayHoursProblem(text: string): string | null {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return 'Hours: a number like 7.5'
  const v = Number(t)
  if (v < 0 || v > 24) return 'Hours must be between 0 and 24'
  return null
}

/** Staff time cost: hours x hourly rate, exact. */
export function timeCost(hours: number | string, rate: number | string | null | undefined): Money {
  if (rate === null || rate === undefined || rate === '') return zero('AED')
  return multiply(moneyOrZero(rate, 'AED'), String(hours || 0))
}

export function sumMoney(values: Money[]): Money {
  return values.reduce((a, b) => add(a, b), zero('AED'))
}
