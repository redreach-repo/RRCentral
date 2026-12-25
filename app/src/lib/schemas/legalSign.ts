import { signProblem, signerProblem } from '../legalDocuments'
import { firstZodError } from './common'
import { z } from 'zod'

export type LegalSignFormInput = {
  name: string
  date: string
  agreed: boolean
  signaturePng: string
  /** Phase 2C. Optional so older callers keep working. */
  email?: string
  method?: string
  typedFont?: string
}

export type LegalSignFormParsed = {
  name: string
  date: string
  agreed: true
  signature_png: string
  email?: string
  method?: 'drawn' | 'typed'
  typed_font?: string
}

const legalSignFormSchema = z.object({
  name: z.string(),
  date: z.string(),
  agreed: z.boolean(),
  signaturePng: z.string(),
  email: z.string().optional(),
  method: z.string().optional(),
  typedFont: z.string().optional(),
})

/** Zod shell + shared `signProblem` / `signerProblem` rules. */
export function parseLegalSignForm(
  input: LegalSignFormInput,
  now: Date = new Date(),
): { ok: true; data: LegalSignFormParsed } | { ok: false; error: string } {
  const shape = legalSignFormSchema.safeParse(input)
  if (!shape.success) {
    return { ok: false, error: firstZodError(shape.error, 'Check the signature form') }
  }
  const problem = signProblem(shape.data, now)
  if (problem) return { ok: false, error: problem }
  const withSigner = shape.data.email !== undefined || shape.data.method !== undefined
  if (withSigner) {
    const signer = signerProblem({
      email: shape.data.email || '',
      method: shape.data.method || 'drawn',
      typedFont: shape.data.typedFont,
    })
    if (signer) return { ok: false, error: signer }
  }
  const method = shape.data.method === 'typed' ? 'typed' : 'drawn'
  return {
    ok: true,
    data: {
      name: shape.data.name.trim(),
      date: shape.data.date.trim(),
      agreed: true,
      signature_png: shape.data.signaturePng.trim(),
      ...(withSigner
        ? {
            email: (shape.data.email || '').trim(),
            method,
            typed_font: method === 'typed' ? shape.data.typedFont || '' : '',
          }
        : {}),
    },
  }
}
