import { getSupabaseClient, isSupabaseConfigured } from '../supabaseConfig'
import { PRODUCT } from '../product'

export const NEEDS_SUPABASE = `This works once ${PRODUCT.name} is connected to Supabase.`

export class FunctionError extends Error {
  code: string
  status: number
  body: Record<string, unknown>
  constructor(message: string, code = '', status = 0, body: Record<string, unknown> = {}) {
    super(message)
    this.code = code
    this.status = status
    this.body = body
  }
}

/** Call a Phase 4 Edge Function with the signed-in session and surface its own error message. */
export async function invokeFn<T = Record<string, unknown>>(name: string, body: Record<string, unknown>): Promise<T> {
  if (!isSupabaseConfigured()) throw new FunctionError(NEEDS_SUPABASE, 'local')
  const { data, error } = await getSupabaseClient().functions.invoke(name, { body })
  if (error) {
    let message = 'That did not work. Please try again.'
    let code = ''
    let status = 0
    let errBody: Record<string, unknown> = {}
    try {
      const ctx = (error as { context?: Response }).context
      status = ctx?.status || 0
      errBody = ((await ctx?.json()) || {}) as Record<string, unknown>
      if (errBody.error) message = String(errBody.error)
      if (errBody.code) code = String(errBody.code)
    } catch {
      // keep the plain message
    }
    throw new FunctionError(message, code, status, errBody)
  }
  return (data || {}) as T
}
