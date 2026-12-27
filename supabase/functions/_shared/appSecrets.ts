// Read settings from app_settings in an Edge Function (service role).
//
// Secret settings (keys that contain secret, token, password, apikey or
// api_key) are read through rr_app_secret(key). That function returns the
// encrypted copy (value_enc) once fle.enforce.settings has blanked the plain
// value. While the A1 encryption SQL is not applied, or a value has not been
// encrypted yet, the plain value is used, so nothing breaks during the move.
//
// Never log the values this returns.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { platformTenantId } from "./tenantScope.ts"

/** Same rule as rr_fle_is_secret_setting() in SQL. */
export function isSecretSettingKey(key: string): boolean {
  if (/^fle\./i.test(key)) return false
  return /secret|token|password|apikey|api_key/i.test(key)
}

type Row = { key: string; value: unknown }

/** True for "function does not exist" answers from PostgREST or Postgres. */
export function isMissingFunction(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  const code = String(error.code || "")
  return code === "PGRST202" || code === "42883" || /could not find the function/i.test(String(error.message || ""))
}

/**
 * Read several settings of ONE workspace at once (default: the platform
 * tenant, Red Reach). Plain settings come straight from the table; secret ones
 * are filled in from rr_app_secret_for() when the plain value is empty.
 * Missing keys come back as "". Values are trimmed.
 */
export async function readAppSettings(
  sb: SupabaseClient,
  keys: readonly string[],
  tenantId: string = platformTenantId(),
): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const k of keys) out[k] = ""
  if (keys.length === 0) return out

  const { data } = await sb.from("app_settings").select("key, value").eq("tenant_id", tenantId).in("key", [...keys])
  for (const row of (data || []) as Row[]) out[row.key] = String(row.value ?? "").trim()

  let rpcAvailable = true
  let scopedRpc = true
  for (const key of keys) {
    if (!rpcAvailable || out[key] || !isSecretSettingKey(key)) continue
    let { data: secret, error } = scopedRpc
      ? await sb.rpc("rr_app_secret_for", { p_tenant: tenantId, p_key: key })
      : await sb.rpc("rr_app_secret", { p_key: key })
    // Before the multi-tenant SQL: the old one-tenant function (platform only).
    if (error && scopedRpc && isMissingFunction(error) && tenantId === platformTenantId()) {
      scopedRpc = false
      ;({ data: secret, error } = await sb.rpc("rr_app_secret", { p_key: key }))
    }
    if (error) {
      // Before the A1 SQL is applied the function does not exist: keep the plain value.
      if (isMissingFunction(error)) rpcAvailable = false
      continue
    }
    if (typeof secret === "string") out[key] = secret.trim()
  }
  return out
}
