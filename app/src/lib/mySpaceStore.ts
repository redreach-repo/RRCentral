import { db, isSupabaseConfigured } from './db'
import { isMissingFunctionError, isMissingRelationError, isUndefinedColumnError } from './errors'
import type {
  AwayRow,
  CompanyPolicy,
  DirectoryPerson,
  LeaveBalance,
  MyDocument,
  MyProfile,
  Payslip,
  PolicyAck,
} from './mySpace'

/** My Space SQL (20261363090000) is not on the database yet. */
export class MySpaceSetupNeeded extends Error {
  constructor() {
    super('My Space needs its database update (20261363090000_my_space_self_service). Ask an admin to run it.')
  }
}

export function needsMySpaceSql(error: unknown): boolean {
  return isMissingFunctionError(error) || isMissingRelationError(error) || isUndefinedColumnError(error)
}

type Res = { data: unknown; error: unknown }

function rows<T>(res: Res): T[] {
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
  return (Array.isArray(res.data) ? res.data : res.data ? [res.data] : []) as T[]
}

function one<T>(res: Res): T {
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
  return (Array.isArray(res.data) ? res.data[0] : res.data) as T
}

export const HR_SELF_SERVICE_BUCKET = 'hr-self-service'

export async function loadMyProfile(): Promise<MyProfile | null> {
  if (!isSupabaseConfigured()) return null
  return (one<MyProfile | null>(await db.rpc('rr_my_profile')) ?? null) as MyProfile | null
}

export async function updateMyProfile(input: {
  holidayRegion?: string
  birthday?: string | null
  birthdayPrivate?: boolean
}): Promise<MyProfile> {
  return one<MyProfile>(
    await db.rpc('rr_my_profile_update', {
      p_holiday_region: input.holidayRegion ?? null,
      p_birthday: input.birthday || null,
      p_birthday_private: input.birthdayPrivate ?? null,
      p_clear_birthday: input.birthday === null,
    }),
  )
}

export async function loadMyLeaveBalances(year?: number): Promise<LeaveBalance[]> {
  return rows<LeaveBalance>(await db.rpc('rr_my_leave_balances', { p_year: year ?? null }))
}

export type MyLeaveRow = {
  id: string
  leave_type: string
  starts_on: string
  ends_on: string
  days: number
  status: string
  reason: string
  decision_note: string
}

/** My own leave requests (RLS: employees read their own rows). */
export async function loadMyLeaveRequests(employeeId: string): Promise<MyLeaveRow[]> {
  const res = await db
    .from('hr_leave_requests')
    .select('id, leave_type, starts_on, ends_on, days, status, reason, decision_note')
    .eq('employee_id', employeeId)
    .order('starts_on', { ascending: false })
    .limit(200)
  return rows<MyLeaveRow>(res)
}

export async function requestMyLeave(input: {
  leaveType: string
  startsOn: string
  endsOn: string
  days: string
  reason: string
}): Promise<void> {
  one(
    await db.rpc('rr_my_leave_request', {
      p_leave_type: input.leaveType,
      p_starts_on: input.startsOn,
      p_ends_on: input.endsOn,
      p_days: input.days,
      p_reason: input.reason,
    }),
  )
}

export async function cancelLeave(id: string): Promise<void> {
  one(await db.rpc('rr_hr_leave_decide', { p_id: id, p_decision: 'cancel', p_note: '' }))
}

export async function loadTeamAway(from: string, to: string): Promise<AwayRow[]> {
  return rows<AwayRow>(await db.rpc('rr_team_away', { p_from: from, p_to: to }))
}

export async function loadDirectory(): Promise<DirectoryPerson[]> {
  return rows<DirectoryPerson>(await db.rpc('rr_company_directory'))
}

export async function loadMyDocuments(): Promise<MyDocument[]> {
  return rows<MyDocument>(await db.rpc('rr_my_documents'))
}

export type RenewalRow = {
  id: string
  employee_id: string
  document_id: string | null
  doc_type: string
  new_expires_on: string | null
  file_path: string
  file_name: string
  note: string
  status: string
  decision_note: string
  created_at: string
  hr_employees?: { full_name: string } | null
}

export async function loadRenewals(opts: { employeeId?: string; pendingOnly?: boolean } = {}): Promise<RenewalRow[]> {
  let q = db
    .from('hr_document_renewals')
    .select('id, employee_id, document_id, doc_type, new_expires_on, file_path, file_name, note, status, decision_note, created_at, hr_employees(full_name)')
    .order('created_at', { ascending: false })
    .limit(200)
  if (opts.employeeId) q = q.eq('employee_id', opts.employeeId)
  if (opts.pendingOnly) q = q.eq('status', 'pending')
  return rows<RenewalRow>(await q)
}

function safeFileName(name: string): string {
  const base = name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80)
  return base || 'file'
}

/** Upload a file to my own folder in a private bucket. Returns the stored path. */
export async function uploadToMyFolder(
  bucket: string,
  tenantId: string,
  employeeId: string,
  file: File,
  sub = '',
): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const path = `${tenantId}/${employeeId}/${sub ? `${sub}/` : ''}${stamp}-${safeFileName(file.name)}`
  const { error } = await db.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw error
  return path
}

/** A short-lived link to a private file I may read. */
export async function signedFileUrl(bucket: string, path: string): Promise<string | null> {
  if (!path) return null
  const { data, error } = await db.storage.from(bucket).createSignedUrl(path, 300)
  if (error) return null
  return (data as { signedUrl?: string } | null)?.signedUrl ?? null
}

export async function sendRenewal(input: {
  documentId: string | null
  docType: string
  newExpiresOn: string
  filePath: string
  fileName: string
  note: string
}): Promise<void> {
  one(
    await db.rpc('rr_my_document_renewal', {
      p_document_id: input.documentId || null,
      p_doc_type: input.docType,
      p_new_expires_on: input.newExpiresOn || null,
      p_file_path: input.filePath,
      p_file_name: input.fileName,
      p_note: input.note,
    }),
  )
}

export async function decideRenewal(id: string, decision: 'approve' | 'reject', note = ''): Promise<void> {
  one(await db.rpc('rr_hr_renewal_decide', { p_id: id, p_decision: decision, p_note: note }))
}

export async function loadMyPayslips(): Promise<Payslip[]> {
  return rows<Payslip>(await db.rpc('rr_my_payslips'))
}

export type OvertimeRow = {
  id: string
  employee_id: string
  work_date: string
  hours: number
  compensation: 'pay' | 'leave'
  reason: string
  status: string
  rate_multiplier: number
  amount: number
  lieu_days: number
  decision_note: string
  hr_employees?: { full_name: string } | null
}

export async function loadOvertime(opts: { employeeId?: string; pendingOnly?: boolean } = {}): Promise<OvertimeRow[]> {
  let q = db
    .from('hr_overtime_requests')
    .select('id, employee_id, work_date, hours, compensation, reason, status, rate_multiplier, amount, lieu_days, decision_note, hr_employees(full_name)')
    .order('work_date', { ascending: false })
    .limit(200)
  if (opts.employeeId) q = q.eq('employee_id', opts.employeeId)
  if (opts.pendingOnly) q = q.eq('status', 'pending')
  return rows<OvertimeRow>(await q)
}

export async function requestOvertime(input: { workDate: string; hours: string; compensation: 'pay' | 'leave'; reason: string }): Promise<void> {
  one(
    await db.rpc('rr_my_overtime_request', {
      p_work_date: input.workDate,
      p_hours: input.hours,
      p_compensation: input.compensation,
      p_reason: input.reason,
    }),
  )
}

export async function decideOvertime(id: string, decision: 'approve' | 'reject' | 'cancel', note = '', rate?: number): Promise<void> {
  one(await db.rpc('rr_hr_overtime_decide', { p_id: id, p_decision: decision, p_note: note, p_rate_multiplier: rate ?? null }))
}

export async function loadPolicies(): Promise<CompanyPolicy[]> {
  const res = await db.from('company_policies').select('*').is('deleted_at', null).order('code')
  return rows<CompanyPolicy>(res)
}

export async function loadPolicyAcks(): Promise<PolicyAck[]> {
  const res = await db.from('policy_acknowledgements').select('policy_id, policy_version, user_id, acknowledged_at').limit(5000)
  return rows<PolicyAck>(res)
}

export async function acknowledgePolicy(policyId: string): Promise<void> {
  one(await db.rpc('rr_policy_acknowledge', { p_policy_id: policyId }))
}

export async function savePolicy(input: {
  id?: string
  code: string
  title: string
  category: string
  summary: string
  body: string
  fileUrl: string
  effectiveOn: string
  requiresAck: boolean
  active: boolean
}): Promise<void> {
  const row = {
    code: input.code.trim().toUpperCase(),
    title: input.title.trim(),
    category: input.category,
    summary: input.summary.trim(),
    body: input.body,
    file_url: input.fileUrl.trim(),
    effective_on: input.effectiveOn || null,
    requires_ack: input.requiresAck,
    active: input.active,
  }
  const res = input.id
    ? await db.from('company_policies').update(row).eq('id', input.id)
    : await db.from('company_policies').insert(row)
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
}

export async function archivePolicy(id: string): Promise<void> {
  const res = await db.from('company_policies').update({ deleted_at: new Date().toISOString(), active: false }).eq('id', id)
  if (res.error) throw res.error
}

export async function loadHrLeaveBalances(employeeId: string, year?: number): Promise<LeaveBalance[]> {
  return rows<LeaveBalance>(await db.rpc('rr_hr_leave_balances', { p_employee: employeeId, p_year: year ?? null }))
}

/** Set an employee's leave days for a year and type (managers and admins). */
export async function setLeaveAllowance(input: { employeeId: string; year: number; leaveType: string; days: string }): Promise<void> {
  const res = await db
    .from('hr_leave_allowances')
    .upsert(
      { employee_id: input.employeeId, leave_year: input.year, leave_type: input.leaveType, allocated_days: input.days },
      { onConflict: 'employee_id,leave_year,leave_type' },
    )
  if (res.error) {
    if (needsMySpaceSql(res.error)) throw new MySpaceSetupNeeded()
    throw res.error
  }
}
