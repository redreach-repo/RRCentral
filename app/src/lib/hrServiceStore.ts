/**
 * Unpaid absence per employee, for days worked and end of service: approved
 * unpaid leave and days marked absent on attendance. Managers and admins only,
 * like the rest of HR. Missing tables (SQL not run) count as no absence.
 */
import { db, isSupabaseConfigured } from './db'
import { isMissingRelationError } from './errors'
import type { AttendanceDay, UnpaidLeave } from './endOfService'

export type HrAbsence = {
  leave: Map<string, UnpaidLeave[]>
  absent: Map<string, AttendanceDay[]>
}

async function all<T>(table: string, columns: string, filter: (q: any) => any): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(db.from(table).select(columns)).order('id').range(from, from + 999)
    if (error) {
      if (isMissingRelationError(error)) return out
      throw error
    }
    const rows = (data || []) as T[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

function group<T extends { employee_id: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const list = m.get(r.employee_id) || []
    list.push(r)
    m.set(r.employee_id, list)
  }
  return m
}

export async function loadHrAbsence(): Promise<HrAbsence> {
  if (!isSupabaseConfigured()) return { leave: new Map(), absent: new Map() }
  const [leave, absent] = await Promise.all([
    all<UnpaidLeave & { employee_id: string }>(
      'hr_leave_requests',
      'id, employee_id, leave_type, status, starts_on, ends_on',
      (q) => q.eq('leave_type', 'unpaid').eq('status', 'approved'),
    ),
    // '*' so it works whether or not the archive column (deleted_at) is set up.
    all<AttendanceDay & { employee_id: string; deleted_at?: string | null }>(
      'hr_attendance_days',
      '*',
      (q) => q.eq('status', 'absent'),
    ),
  ])
  return { leave: group(leave), absent: group(absent.filter((a) => !a.deleted_at)) }
}
