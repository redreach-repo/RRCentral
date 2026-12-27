/**
 * Calls from the public Drop-Off and Magic Receipt pages (no sign in). The
 * token rides in the address hash (#t=...), which is never sent to a web
 * server, and goes to the field-handover function in the request body.
 */
import { getSupabaseClient, isSupabaseConfigured } from '../supabaseConfig'
import { isHandoverToken } from './fieldHandover'

export type PublicResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string; state?: string }

export function handoverTokenFromLocation(hash: string, search: string): string {
  const t = (new URLSearchParams(hash.replace(/^#/, '')).get('t') || new URLSearchParams(search).get('t') || '').trim()
  return isHandoverToken(t) ? t : ''
}

export async function callHandover<T>(token: string, action: string, body: Record<string, unknown> = {}): Promise<PublicResult<T>> {
  if (!token) return { ok: false, status: 404, message: 'This link is not complete. Ask the sender for a new one.' }
  if (!isSupabaseConfigured()) return { ok: false, status: 503, message: 'This link only works when the app is connected to the cloud.' }
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('field-handover', { body: { action, token, ...body } })
    if (error) {
      const ctx = (error as { context?: Response }).context
      let message = 'Connection lost. Please try again.'
      let state: string | undefined
      try {
        const b = await ctx?.json()
        if (b?.error) message = String(b.error)
        if (b?.state) state = String(b.state)
      } catch {
        // keep the plain message
      }
      return { ok: false, status: ctx?.status || 0, message, state }
    }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, status: 0, message: 'Connection lost. Please try again.' }
  }
}
