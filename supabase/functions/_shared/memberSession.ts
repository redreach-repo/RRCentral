// Phase 4: a database client that acts as one linked team member (Telegram),
// so their own role and row level security decide every read and write.
//
// The login token is short-lived (5 minutes), signed with the project's JWT
// secret (MCP_JWT_SECRET, the same HS256 secret the AI connector uses) and
// carries hm_channel = "telegram". It claims aal1 only: tables that need two
// step sign in (HR, payroll, ledger) stay closed from chat apps.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2"
import { publicApiKey } from "./supabaseKeys.ts"

function b64url(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
const b64urlText = (text: string) => b64url(new TextEncoder().encode(text))

export async function signHs256(claims: Record<string, unknown>, secret: string, kid?: string): Promise<string> {
  const head = b64urlText(JSON.stringify(kid ? { alg: "HS256", typ: "JWT", kid } : { alg: "HS256", typ: "JWT" }))
  const body = b64urlText(JSON.stringify(claims))
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${head}.${body}`)))
  return `${head}.${body}.${b64url(sig)}`
}

export function memberClaims(authUserId: string, email: string, channel: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  return {
    iss: `highmast-${channel}`,
    aud: "authenticated",
    role: "authenticated",
    sub: authUserId,
    email,
    aal: "aal1",
    iat: nowSeconds,
    exp: nowSeconds + 300,
    hm_channel: channel,
  }
}

export async function memberDb(authUserId: string, email: string, channel: string): Promise<SupabaseClient> {
  const secret = Deno.env.get("MCP_JWT_SECRET") || ""
  if (!secret) throw new Error("MCP_JWT_SECRET is not set")
  const token = await signHs256(memberClaims(authUserId, email, channel), secret, Deno.env.get("MCP_JWT_KID") || undefined)
  return createClient(Deno.env.get("SUPABASE_URL") || "", publicApiKey() || "", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
}
