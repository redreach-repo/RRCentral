import { describe, expect, it } from 'vitest'
import { canEnableMakerChecker } from './securitySettings'
import { approvalRequestSchema, securitySettingsSchema, twoStepResetSchema, parseOrMessage } from './schemas/security'
import { canViewSensitiveField, visibleFields } from './fieldPermissions'
import { can } from './permissions'

describe('Phase 1B security settings', () => {
  it('maker-checker needs a second approver', () => {
    expect(canEnableMakerChecker({ eligibleApprovers: 1 })).toBe(false)
    expect(canEnableMakerChecker({ eligibleApprovers: 2 })).toBe(true)
  })

  it('validates settings input with Zod', () => {
    expect(parseOrMessage(securitySettingsSchema, { makerChecker: false, creditNoteThresholdAed: 5000, sensitiveScope: 'manager_admin', requireAal2: true }).ok).toBe(true)
    expect(parseOrMessage(securitySettingsSchema, { makerChecker: false, creditNoteThresholdAed: -1, sensitiveScope: 'manager_admin', requireAal2: true })).toEqual({ ok: false, message: 'The credit note limit cannot be negative' })
    expect(parseOrMessage(securitySettingsSchema, { makerChecker: false, creditNoteThresholdAed: Number.NaN, sensitiveScope: 'manager_admin', requireAal2: true }).ok).toBe(false)
    expect(parseOrMessage(securitySettingsSchema, { makerChecker: false, creditNoteThresholdAed: 1, sensitiveScope: 'everyone', requireAal2: true }).ok).toBe(false)
  })

  it('validates approval requests and two step resets', () => {
    expect(parseOrMessage(approvalRequestSchema, { objectType: 'credit_note', objectId: ' inv-1 ', amountAed: 6000 })).toEqual({ ok: true, value: { objectType: 'credit_note', objectId: 'inv-1', amountAed: 6000 } })
    expect(parseOrMessage(approvalRequestSchema, { objectType: 'expense', objectId: 'x', amountAed: null }).ok).toBe(false)
    expect(parseOrMessage(approvalRequestSchema, { objectType: 'payroll_run', objectId: '  ', amountAed: null }).ok).toBe(false)
    expect(twoStepResetSchema.safeParse({ email: 'A@redreach.ae', reason: 'lost phone' }).data?.email).toBe('a@redreach.ae')
    expect(twoStepResetSchema.safeParse({ email: 'a@redreach.ae', reason: 'x' }).success).toBe(false)
  })
})

describe('Phase 1B field permissions (safe default: managers and admins)', () => {
  it.each(['admin', 'manager'] as const)('%s sees sensitive HR fields', (role) => {
    expect(can(role, 'hr.sensitive')).toBe(true)
    expect(visibleFields(role)).toEqual(expect.arrayContaining(['hr.salary', 'hr.iban', 'hr.id_numbers', 'payroll.amounts']))
  })

  it.each(['sales', 'staff', 'viewer'] as const)('%s does not', (role) => {
    expect(can(role, 'hr.sensitive')).toBe(false)
    expect(canViewSensitiveField(role, 'hr.salary')).toBe(false)
  })

  it('admin_only scope narrows sensitive fields to admins', () => {
    expect(canViewSensitiveField('manager', 'hr.iban', 'admin_only')).toBe(false)
    expect(canViewSensitiveField('admin', 'hr.iban', 'admin_only')).toBe(true)
    expect(canViewSensitiveField('manager', 'finance.profit', 'admin_only')).toBe(true)
  })
})
