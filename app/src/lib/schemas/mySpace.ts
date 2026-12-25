import { z } from 'zod'
import { firstZodError } from './common'

/** Zod checks for the My Space forms (leave, overtime, renewal scans, expense claims). The database checks again. */

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const optionalIsoDate = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Pick a date')
const decimalText = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, `${label}: use a number with up to 2 decimals`)

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string }

function parseWith<T>(schema: z.ZodType<T>, input: unknown, fallback: string): ParseResult<T> {
  const r = schema.safeParse(input)
  return r.success ? { ok: true, data: r.data } : { ok: false, error: firstZodError(r.error, fallback) }
}

export const leaveRequestSchema = z
  .object({
    leaveType: z.enum(['annual', 'sick', 'lieu', 'unpaid', 'other']),
    startsOn: isoDate,
    endsOn: isoDate,
    days: decimalText('Days').refine((v) => Number(v) > 0, 'Days must be above zero'),
    reason: z.string().trim().max(1000, 'Keep the reason under 1,000 characters'),
  })
  .refine((v) => v.endsOn >= v.startsOn, { message: 'The end date is before the start date', path: ['endsOn'] })

export type LeaveRequestInput = z.input<typeof leaveRequestSchema>
export function parseLeaveRequest(input: LeaveRequestInput) {
  return parseWith(leaveRequestSchema, input, 'Check the leave request')
}

export const overtimeSchema = z.object({
  workDate: isoDate,
  hours: decimalText('Hours').refine((v) => Number(v) > 0 && Number(v) <= 16, 'Hours must be between 0 and 16'),
  compensation: z.enum(['pay', 'leave']),
  reason: z.string().trim().min(1, 'Say what the overtime was for').max(1000),
})
export type OvertimeInput = z.input<typeof overtimeSchema>
export function parseOvertime(input: OvertimeInput) {
  return parseWith(overtimeSchema, input, 'Check the overtime request')
}

export const renewalSchema = z.object({
  documentId: z.string().uuid().or(z.literal('')),
  newExpiresOn: optionalIsoDate,
  note: z.string().trim().max(1000),
})
export type RenewalInput = z.input<typeof renewalSchema>
export function parseRenewal(input: RenewalInput) {
  return parseWith(renewalSchema, input, 'Check the renewal')
}

export const RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic']
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024

/** A receipt or scan file is the right type and size. Returns a message or null. */
export function receiptFileProblem(file: { type: string; size: number } | null | undefined): string | null {
  if (!file) return 'Choose a file'
  if (!RECEIPT_TYPES.includes(file.type)) return 'Use a PDF or a photo (JPG, PNG, WebP or HEIC)'
  if (file.size > RECEIPT_MAX_BYTES) return 'The file is over 10 MB'
  return null
}

export const expenseClaimSchema = z
  .object({
    claimDate: isoDate,
    category: z.string().trim().min(1, 'Pick a category'),
    merchant: z.string().trim().max(200),
    description: z.string().trim().max(2000),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency is three letters, e.g. AED'),
    amount: decimalText('Amount').refine((v) => Number(v) > 0, 'Enter the amount'),
    vatAmount: z.string().trim().refine((v) => v === '' || /^\d+(\.\d{1,2})?$/.test(v), 'VAT: use a number with up to 2 decimals'),
    fxRate: z.string().trim().refine((v) => v === '' || /^\d+(\.\d{1,8})?$/.test(v), 'Exchange rate: use a number'),
    linkType: z.enum(['overhead', 'deal', 'project']),
    dealRef: z.string().trim(),
    projectId: z.string().trim(),
    quoteRef: z.string().trim().max(60),
  })
  .refine((v) => v.vatAmount === '' || Number(v.vatAmount) < Number(v.amount), {
    message: 'VAT must be less than the amount',
    path: ['vatAmount'],
  })
  .refine((v) => v.currency === 'AED' || (v.fxRate !== '' && Number(v.fxRate) > 0), {
    message: 'Enter the exchange rate to AED',
    path: ['fxRate'],
  })
  .refine((v) => v.linkType !== 'deal' || /^(company|ai_crm|ctrm_next):[0-9a-f-]{36}$/.test(v.dealRef), {
    message: 'Pick the deal',
    path: ['dealRef'],
  })
  .refine((v) => v.linkType !== 'project' || /^[0-9a-f-]{36}$/.test(v.projectId), {
    message: 'Pick the project',
    path: ['projectId'],
  })

export type ExpenseClaimInput = z.input<typeof expenseClaimSchema>
export function parseExpenseClaim(input: ExpenseClaimInput) {
  return parseWith(expenseClaimSchema, input, 'Check the claim')
}
