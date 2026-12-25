import { z } from 'zod'
import type { AgreementType, CommissionBasis } from '../agreements'
import { firstZodError } from './common'

const TYPES = ['nda', 'service_agreement', 'introducer', 'partnership', 'consultancy', 'employment', 'other'] as const satisfies readonly AgreementType[]

const isoDate = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Choose a valid date')

export type NewAgreementFormInput = {
  docType: string
  title: string
  companyName: string
  crmId: string
  partyName: string
  partyEmail: string
  effectiveDate: string
  endDate: string
  commissionPct: string
  commissionBasis: string
  commissionYears: number[]
  hrEmployeeId: string
}

export type NewAgreementForm = {
  docType: AgreementType
  title: string
  companyName: string
  crmId: string
  partyName: string
  partyEmail: string
  effectiveDate: string | null
  endDate: string | null
  commissionPct: number | null
  commissionBasis: CommissionBasis
  commissionYears: number[]
  hrEmployeeId: string | null
}

const schema = z
  .object({
    docType: z.enum(TYPES),
    title: z.string().trim().max(200, 'Keep the title under 200 characters'),
    companyName: z.string().trim().min(1, 'Choose the company').max(200),
    crmId: z.string().trim(),
    partyName: z.string().trim().min(2, 'Type the signatory name').max(200),
    partyEmail: z.union([z.literal(''), z.string().trim().email('Enter a valid signatory email')]),
    effectiveDate: isoDate,
    endDate: isoDate,
    commissionPct: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d{1,3}(\.\d{1,3})?$/.test(v), 'Commission is a percent like 10 or 7.5'),
    commissionBasis: z.enum(['', 'first_year', 'full_duration', 'selected_years']),
    commissionYears: z.array(z.number().int().min(1).max(20)),
    hrEmployeeId: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    if (v.effectiveDate && v.endDate && v.endDate < v.effectiveDate) {
      ctx.addIssue({ code: 'custom', message: 'The end date cannot be before the effective date', path: ['endDate'] })
    }
    if (v.docType === 'introducer') {
      if (v.commissionPct === '') ctx.addIssue({ code: 'custom', message: 'Enter the commission %', path: ['commissionPct'] })
      else if (Number(v.commissionPct) > 100) ctx.addIssue({ code: 'custom', message: 'Commission cannot be over 100%', path: ['commissionPct'] })
      if (!v.commissionBasis) ctx.addIssue({ code: 'custom', message: 'Choose the commission basis', path: ['commissionBasis'] })
      if (v.commissionBasis === 'selected_years' && !v.commissionYears.length) {
        ctx.addIssue({ code: 'custom', message: 'Type the years the commission is paid for, for example 1, 2', path: ['commissionYears'] })
      }
    }
  })

export function parseNewAgreementForm(
  input: NewAgreementFormInput,
): { ok: true; data: NewAgreementForm } | { ok: false; error: string } {
  const r = schema.safeParse(input)
  if (!r.success) return { ok: false, error: firstZodError(r.error, 'Check the agreement form') }
  const v = r.data
  const introducer = v.docType === 'introducer'
  return {
    ok: true,
    data: {
      docType: v.docType,
      title: v.title,
      companyName: v.companyName,
      crmId: v.crmId,
      partyName: v.partyName,
      partyEmail: v.partyEmail,
      effectiveDate: v.effectiveDate || null,
      endDate: v.endDate || null,
      // A percent typed as text (up to 3 decimals), not money.
      commissionPct: introducer && v.commissionPct !== '' ? Number(v.commissionPct) : null,
      commissionBasis: introducer ? (v.commissionBasis as CommissionBasis) : '',
      commissionYears: introducer && v.commissionBasis === 'selected_years' ? v.commissionYears : [],
      hrEmployeeId: v.hrEmployeeId || null,
    },
  }
}
