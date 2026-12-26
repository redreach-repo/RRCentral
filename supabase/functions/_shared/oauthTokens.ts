// OAuth refresh tokens for Gmail, Microsoft 365 and Google Drive (service role).
//
// The tokens live in gmail_connection, m365_connection and drive_connection.
// Migration 20261371090000 keeps an encrypted copy (refresh_token_enc) and,
// once app_settings fle.enforce.oauth is 'true', blanks the plain column. While
// the plain token is there it is used as is; when it is blank the token is read
// through rr_oauth_refresh_token(table). Before that SQL is applied the function
// does not exist and the plain value (or nothing) is used, so nothing breaks
// during the move.
//
// Never log the values this returns.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { isMissingFunction } from "./appSecrets.ts"

export type OauthConnectionTable = "gmail_connection" | "m365_connection" | "drive_connection"

/** The refresh token to use: the plain column when set, else the decrypted copy. "" when there is none. */
export async function resolveRefreshToken(
  sb: SupabaseClient,
  table: OauthConnectionTable,
  plain: string | null | undefined,
): Promise<string> {
  const p = String(plain ?? "").trim()
  if (p) return p
  const { data, error } = await sb.rpc("rr_oauth_refresh_token", { p_table: table })
  if (error) {
    // Missing function: the encryption SQL is not applied yet, so there is no encrypted copy.
    if (!isMissingFunction(error)) console.error(`rr_oauth_refresh_token(${table}) failed: ${error.code || ""} ${error.message || ""}`)
    return ""
  }
  return typeof data === "string" ? data.trim() : ""
}
