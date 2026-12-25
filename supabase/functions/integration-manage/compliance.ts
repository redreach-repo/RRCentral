// Tax rate and e-invoicing (ASP) providers: added in Phase 4F.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import type { ExtensionContext } from "./extensions.ts"

export const complianceExtension = {
  status(_svc: SupabaseClient, _tenant: string): Promise<Record<string, string>> {
    return Promise.resolve({})
  },
  handle(_action: string, _ctx: ExtensionContext): Promise<Response | null> {
    return Promise.resolve(null)
  },
}
