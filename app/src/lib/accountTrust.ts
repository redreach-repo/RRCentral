/**
 * Phase 1B enterprise account trust (migration 20261373090000):
 *   - which roles must finish two step sign in (company setting)
 *   - your own signed-in devices, and signing them out
 *   - instant offboarding: access off, WhatsApp/Telegram send rights gone,
 *     sessions revoked, sign in blocked, one audit row
 * Every rule is enforced in the database; these helpers only call it.
 */
import { db } from './db'
import { getSupabaseClient, isSupabaseConfigured } from './supabaseConfig'
import { isMissingFunctionError } from './errors'
import { browserLabel } from './securityLogStore'
import { TWO_STEP_ROLES } from './twoStep'
import type { UserRole } from './types'

export const ALL_ROLES: UserRole[] = ['admin', 'manager', 'sales', 'staff', 'viewer']

export const TWO_STEP_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admins',
  manager: 'Finance and managers',
  sales: 'Sales',
  staff: 'Staff',
  viewer: 'Viewers',
}

/** Known roles only, each once, in the fixed order above. */
export function normalizeTwoStepRoles(raw: unknown): UserRole[] {
  const list = Array.isArray(raw) ? raw.map((r) => String(r)) : []
  return ALL_ROLES.filter((r) => list.includes(r))
}

/** The company list, or the safe default (admin, manager, sales) when it cannot be read. */
export async function getTwoStepRoles(): Promise<UserRole[]> {
  if (!isSupabaseConfigured()) return [...TWO_STEP_ROLES]
  try {
    const { data, error } = await db.rpc('rr_two_step_roles')
    if (error) return [...TWO_STEP_ROLES]
    const roles = normalizeTwoStepRoles(data)
    return roles.length || Array.isArray(data) ? roles : [...TWO_STEP_ROLES]
  } catch {
    return [...TWO_STEP_ROLES]
  }
}

/** Admins with two step done. Returns null while the migration is not applied. */
export async function saveTwoStepRoles(roles: UserRole[]): Promise<UserRole[] | null> {
  const { data, error } = await db.rpc('rr_two_step_roles_update', { p_roles: normalizeTwoStepRoles(roles) })
  if (error) {
    if (isMissingFunctionError(error)) return null
    throw error
  }
  return normalizeTwoStepRoles(data)
}

/** Warning text when the admin is about to take admins or Finance off the list. */
export function weakerTwoStepWarning(before: UserRole[], after: UserRole[]): string | null {
  const dropped = (['admin', 'manager'] as UserRole[]).filter((r) => before.includes(r) && !after.includes(r))
  if (!dropped.length) return null
  return `${dropped.map((r) => TWO_STEP_ROLE_LABELS[r]).join(' and ')} would sign in with a password only. A stolen password would then be enough to reach money and HR data. Continue?`
}

// ------------------------------------------------------------ signed-in devices

export type DeviceSession = {
  id: string
  createdAt: string
  lastActiveAt: string
  device: string
  ip: string
  twoStep: boolean
  current: boolean
}

export function sessionFromRow(r: Record<string, unknown>): DeviceSession {
  return {
    id: String(r.id),
    createdAt: String(r.created_at || ''),
    lastActiveAt: String(r.last_active_at || r.created_at || ''),
    device: browserLabel(String(r.user_agent || '')),
    ip: String(r.ip || ''),
    twoStep: String(r.aal || '') === 'aal2',
    current: r.is_current === true,
  }
}

/** Current device first, then most recently active. null while the migration is not applied. */
export async function listMySessions(): Promise<DeviceSession[] | null> {
  const { data, error } = await db.rpc('rr_my_sessions')
  if (error) {
    if (isMissingFunctionError(error)) return null
    throw error
  }
  return ((data || []) as Record<string, unknown>[])
    .map(sessionFromRow)
    .sort((a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt))
}

export async function revokeMySession(id: string): Promise<boolean> {
  const { data, error } = await db.rpc('rr_revoke_my_session', { p_session: id })
  if (error) throw error
  return Number(data) > 0
}

export type SecurityEvent = 'two_step_enrolled' | 'two_step_removed' | 'signed_out_other_devices' | 'signed_out_everywhere'

/** Best effort: the audit row is a record, never a reason to fail the action. */
export async function recordSecurityEvent(kind: SecurityEvent): Promise<void> {
  if (!isSupabaseConfigured()) return
  try {
    await db.rpc('rr_security_event', { p_kind: kind, p_detail: {} })
  } catch {
    /* older database: nothing to record into */
  }
}

/** Supabase Auth: every other device's refresh token is revoked; this one stays signed in. */
export async function signOutOtherDevices(): Promise<void> {
  await recordSecurityEvent('signed_out_other_devices')
  const { error } = await getSupabaseClient().auth.signOut({ scope: 'others' })
  if (error) throw error
}

export async function signOutEverywhere(): Promise<void> {
  await recordSecurityEvent('signed_out_everywhere')
  const { error } = await getSupabaseClient().auth.signOut({ scope: 'global' })
  if (error) throw error
}

// ------------------------------------------------------------ instant offboarding

export type OffboardMemberResult = {
  email: string
  whatsappSendRemoved: number
  whatsappPersonalOff: number
  telegramUnlinked: number
  sessionsRevoked: number
  aiKeysRevoked: number
  handedTo: string
  signInBlocked: boolean
  signInNote: string
}

export function offboardResultFrom(r: Record<string, unknown>): Omit<OffboardMemberResult, 'signInBlocked' | 'signInNote'> {
  const handover = (r.handover || {}) as Record<string, unknown>
  return {
    email: String(r.email || ''),
    whatsappSendRemoved: Number(r.whatsapp_send_removed) || 0,
    whatsappPersonalOff: Number(r.whatsapp_personal_numbers_off) || 0,
    telegramUnlinked: Number(r.telegram_unlinked) || 0,
    sessionsRevoked: Math.max(0, Number(r.sessions_revoked) || 0),
    aiKeysRevoked: Number(r.ai_keys_revoked) || 0,
    handedTo: String(handover.handed_to || ''),
  }
}

export function offboardMemberSummary(r: OffboardMemberResult): string {
  const parts = [
    'access off',
    r.whatsappSendRemoved ? `WhatsApp sending removed on ${r.whatsappSendRemoved} number(s)` : '',
    r.whatsappPersonalOff ? `${r.whatsappPersonalOff} personal WhatsApp number(s) turned off` : '',
    r.telegramUnlinked ? 'Telegram unlinked' : '',
    r.sessionsRevoked ? `${r.sessionsRevoked} device(s) signed out` : 'no devices were signed in',
    r.aiKeysRevoked ? `${r.aiKeysRevoked} AI key(s) revoked` : '',
    r.handedTo ? `clients handed to ${r.handedTo}` : '',
    r.signInBlocked ? 'sign in blocked' : r.signInNote,
  ].filter(Boolean)
  return `${r.email} offboarded: ${parts.join(', ')}.`
}

/**
 * Database first (instant and all or nothing), then the sign in block on the
 * auth server. If the block fails the person is still locked out of every
 * record, because their membership is off.
 */
export async function offboardMember(userId: string, reason: string, handTo: string | null): Promise<OffboardMemberResult> {
  const { data, error } = await db.rpc('rr_offboard_member', { p_user: userId, p_reason: reason.trim(), p_hand_to: handTo || null })
  if (error) throw error
  const base = offboardResultFrom((data || {}) as Record<string, unknown>)
  let signInBlocked = false
  let signInNote = ''
  try {
    const { data: b, error: bErr } = await getSupabaseClient().functions.invoke('manage-auth-user', {
      body: { action: 'block_sign_in', email: base.email },
    })
    if (bErr) throw bErr
    signInBlocked = (b as { blocked?: boolean } | null)?.blocked === true
    if (!signInBlocked) signInNote = 'no sign in to block'
  } catch {
    signInNote = 'sign in block needs the latest manage-auth-user function (access is already off)'
  }
  return { ...base, signInBlocked, signInNote }
}

export async function restoreMember(userId: string, email: string): Promise<void> {
  const { error } = await db.rpc('rr_restore_member', { p_user: userId })
  if (error) throw error
  try {
    await getSupabaseClient().functions.invoke('manage-auth-user', { body: { action: 'restore_sign_in', email } })
  } catch {
    /* the admin can lift the block later; membership is back on */
  }
}
