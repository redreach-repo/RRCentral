/**
 * Signed confirmation tokens for Apple Shortcuts two-stage writes.
 * Propose → speak summary → Alfred says yes → confirm with confirmation_id.
 */
import { sha256Hex, signJwt } from "../highmast-mcp/auth.ts"

const CONFIRM_TTL_SECONDS = 180 // 3 minutes — enough for Siri to ask and hear "yes"
const ISSUER = "apple-shortcuts-confirm"

export type PendingAction = {
  action: string
  params: Record<string, unknown>
  keyId: string
  summary: string
  irreversible: boolean
  /** Proposed in test mode: must be confirmed in test mode (sandbox only). */
  test_mode?: boolean
}

export type ConfirmClaims = PendingAction & {
  iss: string
  jti: string
  iat: number
  exp: number
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4)
  const b64 = (s + pad).replace(/-/g, "+").replace(/_/g, "/")
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function decodeJwtPart(part: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part))) as Record<string, unknown>
}

async function hmacVerify(secret: string, data: string, sigB64url: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )
  const sig = b64urlToBytes(sigB64url)
  const sigCopy = new Uint8Array(sig)
  return crypto.subtle.verify("HMAC", key, sigCopy, new TextEncoder().encode(data))
}

export function confirmTtlSeconds(): number {
  return CONFIRM_TTL_SECONDS
}

/** Build a confirmation_id JWT Alfred's Shortcut must POST back after he says yes. */
export async function issueConfirmation(
  pending: PendingAction,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<{ confirmation_id: string; expires_at: string; expires_in_seconds: number }> {
  const jti = crypto.randomUUID()
  const token = await signJwt(
    {
      iss: ISSUER,
      jti,
      iat: nowSeconds,
      exp: nowSeconds + CONFIRM_TTL_SECONDS,
      action: pending.action,
      params: pending.params,
      keyId: pending.keyId,
      summary: pending.summary,
      irreversible: pending.irreversible,
      test_mode: !!pending.test_mode,
    },
    secret,
  )
  return {
    confirmation_id: token,
    expires_at: new Date((nowSeconds + CONFIRM_TTL_SECONDS) * 1000).toISOString(),
    expires_in_seconds: CONFIRM_TTL_SECONDS,
  }
}

export type VerifyResult =
  | { ok: true; claims: ConfirmClaims }
  | { ok: false; error: string; status: 400 | 401 | 410 }

/** Verify Alfred's confirmation_id and that it belongs to this key. */
export async function verifyConfirmation(
  confirmationId: string,
  keyId: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<VerifyResult> {
  const parts = String(confirmationId || "").split(".")
  if (parts.length !== 3) return { ok: false, error: "confirmation_id is not a valid token.", status: 400 }

  const [head, body, sig] = parts
  const valid = await hmacVerify(secret, `${head}.${body}`, sig)
  if (!valid) return { ok: false, error: "confirmation_id signature is invalid.", status: 401 }

  let claims: ConfirmClaims
  try {
    claims = decodeJwtPart(body) as ConfirmClaims
  } catch {
    return { ok: false, error: "confirmation_id payload is invalid.", status: 400 }
  }

  if (claims.iss !== ISSUER) return { ok: false, error: "confirmation_id issuer mismatch.", status: 401 }
  if (String(claims.keyId) !== String(keyId)) {
    return { ok: false, error: "This confirmation was issued for a different API key.", status: 401 }
  }
  if (typeof claims.exp !== "number" || claims.exp < nowSeconds) {
    return { ok: false, error: "This confirmation expired. Ask again and confirm within three minutes.", status: 410 }
  }
  if (!claims.action || !claims.jti) {
    return { ok: false, error: "confirmation_id is missing action details.", status: 400 }
  }

  return { ok: true, claims }
}

/** Stable hash of confirmation jti for audit args (never log the full JWT). */
export async function confirmationFingerprint(confirmationId: string): Promise<string> {
  return (await sha256Hex(confirmationId)).slice(0, 16)
}
