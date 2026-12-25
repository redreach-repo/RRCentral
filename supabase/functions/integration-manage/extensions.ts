// Integrations added after WhatsApp (Telegram in 4D, tax and e-invoicing in 4F)
// plug in here, so index.ts keeps the shared auth, admin check and status.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import type { Caller } from "../_shared/phase4Http.ts"

export type ExtensionContext = {
  body: Record<string, unknown>
  svc: SupabaseClient
  tenant: string
  caller: Caller
  json: (body: unknown, status?: number) => Response
  functionsBase: string
}

export const integrationExtensions = {
  /** Extra status pills for the Integrations Hub. */
  status(_svc: SupabaseClient, _tenant: string): Promise<Record<string, string>> {
    return Promise.resolve({})
  },
  /** Handles an admin action, or returns null when the action is not theirs. */
  handle(_action: string, _ctx: ExtensionContext): Promise<Response | null> {
    return Promise.resolve(null)
  },
}
