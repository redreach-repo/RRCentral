/** Zod checks for the Phase 1B/1C security boundaries (settings, approval requests, two step reset). */
import { z } from 'zod'
import { firstZodError } from './common'

export const SENSITIVE_SCOPES = ['manager_admin', 'admin_only'] as const
export type SensitiveScope = (typeof SENSITIVE_SCOPES)[number]

export const securitySettingsSchema = z.object({
  makerChecker: z.boolean(),
  creditNoteThresholdAed: z
    .number({ message: 'Enter a credit note limit' })
    .finite('Enter a credit note limit')
    .min(0, 'The credit note limit cannot be negative')
    .max(100_000_000, 'The credit note limit is too large'),
  sensitiveScope: z.enum(SENSITIVE_SCOPES),
  requireAal2: z.boolean(),
})
export type SecuritySettingsInput = z.infer<typeof securitySettingsSchema>

/** Approvals the database checks when maker-checker is on. */
export const CHECKED_APPROVAL_TYPES = ['payroll_run', 'payment_reversal', 'credit_note'] as const
export type CheckedApprovalType = (typeof CHECKED_APPROVAL_TYPES)[number]

export const approvalRequestSchema = z.object({
  objectType: z.enum(CHECKED_APPROVAL_TYPES),
  objectId: z.string().trim().min(1, 'Enter the record (payroll run, payment or invoice)').max(200),
  amountAed: z.number().finite().min(0).max(1_000_000_000).nullable(),
})
export type ApprovalRequestInput = z.infer<typeof approvalRequestSchema>

export const twoStepResetSchema = z.object({
  email: z.string().trim().toLowerCase().email('Pick a team member'),
  reason: z.string().trim().min(3, 'Give a short reason (for example "lost phone")').max(200),
})

export function parseOrMessage<T>(schema: z.ZodType<T>, input: unknown): { ok: true; value: T } | { ok: false; message: string } {
  const r = schema.safeParse(input)
  return r.success ? { ok: true, value: r.data } : { ok: false, message: firstZodError(r.error) }
}
