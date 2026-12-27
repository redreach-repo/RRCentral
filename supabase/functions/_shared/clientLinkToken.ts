// One-Link Client Portal tokens (Phase 1B).
//
// A token is  hm1.<payload>.<signature>  where payload is base64url JSON
// {l: link id, t: tenant id, c: client id, p: project id or "", e: expiry
// (unix seconds)} and signature is base64url HMAC-SHA256(secret, "hm1." +
// payload). The secret (CLIENT_LINK_SECRET, at least 32 characters) never
// leaves the client-link function; the database only keeps the link row, so
// revoking a row kills the token at once.
//
// Checking order, failing closed:
//   malformed or bad signature  -> "forbidden" (HTTP 403)
//   past its expiry             -> "expired"   (HTTP 410)
// The caller then loads the link row and gives 403 when it is missing or does
// not match the token's tenant/client/project, and 410 when it was revoked
// or its stored expiry has passed.
//
// No Deno or Node APIs: only Web Crypto, so it runs in Edge Functions and tests.

export type ClientLinkClaims = { l: string; t: string; c: string; p: string; e: number }
export type ClientLinkCheck =
  | { ok: true; claims: ClientLinkClaims }
  | { ok: false; reason: "forbidden" | "expired" }

const PREFIX = "hm1"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MIN_SECRET_LENGTH = 32

function b64url(bytes: Uint8Array): string {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromB64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null
  try {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")
    const raw = atob(b64)
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

function assertSecret(secret: string) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`CLIENT_LINK_SECRET must be at least ${MIN_SECRET_LENGTH} characters`)
  }
}

export async function signClientLink(secret: string, claims: ClientLinkClaims): Promise<string> {
  assertSecret(secret)
  if (!UUID.test(claims.l) || !UUID.test(claims.t) || !UUID.test(claims.c) || (claims.p !== "" && !UUID.test(claims.p))) {
    throw new Error("Link ids must be UUIDs")
  }
  if (!Number.isInteger(claims.e) || claims.e <= 0) throw new Error("Expiry must be unix seconds")
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ l: claims.l, t: claims.t, c: claims.c, p: claims.p, e: claims.e })))
  const sig = b64url(await hmac(secret, `${PREFIX}.${payload}`))
  return `${PREFIX}.${payload}.${sig}`
}

export async function verifyClientLink(secret: string, token: unknown, nowSeconds: number): Promise<ClientLinkCheck> {
  assertSecret(secret)
  if (typeof token !== "string" || token.length > 600) return { ok: false, reason: "forbidden" }
  const parts = token.split(".")
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: "forbidden" }
  const sig = fromB64url(parts[2])
  if (!sig) return { ok: false, reason: "forbidden" }
  const expected = await hmac(secret, `${PREFIX}.${parts[1]}`)
  if (!sameBytes(sig, expected)) return { ok: false, reason: "forbidden" }
  const raw = fromB64url(parts[1])
  if (!raw) return { ok: false, reason: "forbidden" }
  let claims: ClientLinkClaims
  try {
    const j = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>
    claims = { l: String(j.l || ""), t: String(j.t || ""), c: String(j.c || ""), p: String(j.p ?? ""), e: Number(j.e) }
  } catch {
    return { ok: false, reason: "forbidden" }
  }
  if (!UUID.test(claims.l) || !UUID.test(claims.t) || !UUID.test(claims.c) || (claims.p !== "" && !UUID.test(claims.p))) {
    return { ok: false, reason: "forbidden" }
  }
  if (!Number.isFinite(claims.e) || claims.e <= nowSeconds) return { ok: false, reason: "expired" }
  return { ok: true, claims }
}

export type LinkRowState = {
  id: string
  tenant_id: string
  client_id: string
  project_id: string | null
  expires_at: string
  revoked_at: string | null
}

/** The stored row must match the token exactly; revoked or expired rows are gone (410). */
export function linkRowProblem(row: LinkRowState | null, claims: ClientLinkClaims, now: Date): "forbidden" | "expired" | null {
  if (!row) return "forbidden"
  if (row.id !== claims.l || row.tenant_id !== claims.t || row.client_id !== claims.c || (row.project_id || "") !== claims.p) {
    return "forbidden"
  }
  if (row.revoked_at) return "expired"
  if (Date.parse(row.expires_at) <= now.getTime()) return "expired"
  return null
}

export function statusFor(reason: "forbidden" | "expired"): number {
  return reason === "expired" ? 410 : 403
}

/** SHA-256 hex of the quote as the client saw it when signing. */
export async function quoteDigest(fields: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(fields).sort()
  const canonical = JSON.stringify(keys.map((k) => [k, fields[k] ?? null]))
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)))
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("")
}
