/**
 * Company security settings (Phase 1B/1C, migration 20261358090000):
 * maker-checker, credit note limit, who sees sensitive fields, two step in the
 * database. Read by everyone in the company; changed by an admin with two step done.
 * null while the migration is not applied (callers keep today's behaviour).
 */
import { db } from './db'
import { isMissingFunctionError } from './payroll/payrollServer'
import { securitySettingsSchema, type SecuritySettingsInput, type SensitiveScope } from './schemas/security'

export type SecuritySettings = {
  makerChecker: boolean
  creditNoteThresholdAed: number
  sensitiveScope: SensitiveScope
  requireAal2: boolean
  eligibleApprovers: number
  makerCheckerActive: boolean
  sessionAal: string
}

export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
  makerChecker: false,
  creditNoteThresholdAed: 5000,
  sensitiveScope: 'manager_admin',
  requireAal2: true,
  eligibleApprovers: 0,
  makerCheckerActive: false,
  sessionAal: 'aal1',
}

function fromRow(r: Record<string, unknown>): SecuritySettings {
  return {
    makerChecker: Boolean(r.maker_checker_enabled),
    creditNoteThresholdAed: Number(r.credit_note_threshold_aed ?? 5000),
    sensitiveScope: r.sensitive_fields_scope === 'admin_only' ? 'admin_only' : 'manager_admin',
    requireAal2: r.require_aal2 !== false,
    eligibleApprovers: Number(r.eligible_approvers) || 0,
    makerCheckerActive: Boolean(r.maker_checker_active),
    sessionAal: String(r.session_aal || 'aal1'),
  }
}

export async function getSecuritySettings(): Promise<SecuritySettings | null> {
  const { data, error } = await db.rpc('rr_security_settings')
  if (error) {
    if (isMissingFunctionError(error)) return null
    throw error
  }
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined
  return row ? fromRow(row) : null
}

/** Maker-checker can be switched on only with two or more active managers or admins. */
export function canEnableMakerChecker(s: Pick<SecuritySettings, 'eligibleApprovers'>): boolean {
  return s.eligibleApprovers >= 2
}

export async function saveSecuritySettings(input: SecuritySettingsInput): Promise<void> {
  const v = securitySettingsSchema.parse(input)
  const { error } = await db.rpc('rr_security_settings_update', {
    p_maker_checker: v.makerChecker,
    p_credit_note_threshold: v.creditNoteThresholdAed,
    p_sensitive_scope: v.sensitiveScope,
    p_require_aal2: v.requireAal2,
  })
  if (error) throw error
}
