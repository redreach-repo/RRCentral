/**
 * Phase 4: server-side secret box for tenant credentials (AI keys, WhatsApp
 * tokens, Telegram bot tokens, tax and e-invoicing provider keys).
 *
 * AES-256-GCM with a random 96-bit IV per value and additional data that binds
 * each ciphertext to its tenant and purpose, so a ciphertext copied into
 * another tenant's row, or into a different column, will not decrypt.
 *
 * Runs only inside Edge Functions (Deno) and tests (Node). The key comes from
 * the Edge Function secret HM_SECRET_BOX_KEY (32 random bytes, base64). The
 * browser never sees the key, the plain value or the ciphertext.
 *
 * Stored format: hmgcm:v1:<iv base64>:<ciphertext and tag base64>
 */

export const SECRET_BOX_PREFIX = 'hmgcm:v1:'

export type SecretPurpose = 'ai_key' | 'whatsapp' | 'telegram' | 'compliance'

function b64encode(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function b64decode(text: string): Uint8Array {
  const bin = atob(text)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto
  if (!c?.subtle) throw new Error('Web Crypto is not available')
  return c.subtle
}

/** Import the 32-byte key from base64. Throws a clear message when it is missing or the wrong size. */
export async function importSecretBoxKey(base64Key: string | undefined | null): Promise<CryptoKey> {
  const raw = String(base64Key || '').trim()
  if (!raw) throw new Error('HM_SECRET_BOX_KEY is not set on the Edge Functions')
  let bytes: Uint8Array
  try {
    bytes = b64decode(raw)
  } catch {
    throw new Error('HM_SECRET_BOX_KEY must be base64')
  }
  if (bytes.length !== 32) throw new Error('HM_SECRET_BOX_KEY must be 32 bytes (base64 of 32 random bytes)')
  return subtle().importKey('raw', bytes as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

function aad(tenantId: string, purpose: SecretPurpose): Uint8Array {
  return new TextEncoder().encode(`highmast:${purpose}:${tenantId}`)
}

export async function sealSecret(key: CryptoKey, plain: string, tenantId: string, purpose: SecretPurpose): Promise<string> {
  if (!plain) throw new Error('Nothing to encrypt')
  if (!tenantId) throw new Error('Tenant is required to encrypt a secret')
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad(tenantId, purpose) as BufferSource, tagLength: 128 },
    key,
    new TextEncoder().encode(plain) as BufferSource,
  )
  return `${SECRET_BOX_PREFIX}${b64encode(iv)}:${b64encode(new Uint8Array(ct))}`
}

export async function openSecret(key: CryptoKey, sealed: string, tenantId: string, purpose: SecretPurpose): Promise<string> {
  if (!isSealed(sealed)) throw new Error('Not a sealed secret')
  const [ivText, ctText] = sealed.slice(SECRET_BOX_PREFIX.length).split(':')
  try {
    const plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: b64decode(ivText) as BufferSource, additionalData: aad(tenantId, purpose) as BufferSource, tagLength: 128 },
      key,
      b64decode(ctText) as BufferSource,
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('Secret could not be decrypted (wrong key, tenant or purpose, or the value was changed)')
  }
}

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(SECRET_BOX_PREFIX) && value.split(':').length === 4
}

/** Last four characters for display; never more. */
export function last4(secret: string): string {
  const s = String(secret || '').trim()
  return s.length >= 8 ? s.slice(-4) : ''
}

/** Masked display, for example "sk-...a1b2". */
export function maskSecret(secret: string): string {
  const tail = last4(secret)
  return tail ? `\u2022\u2022\u2022\u2022 ${tail}` : '\u2022\u2022\u2022\u2022'
}

/** Constant-time string compare for webhook tokens and signatures. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(String(a))
  const y = new TextEncoder().encode(String(b))
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** HMAC-SHA256 as lowercase hex (Meta X-Hub-Signature-256, generic webhooks). */
export async function hmacSha256Hex(secret: string, body: string | Uint8Array): Promise<string> {
  const k = await subtle().importKey('raw', new TextEncoder().encode(secret) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const data = typeof body === 'string' ? new TextEncoder().encode(body) : body
  const sig = new Uint8Array(await subtle().sign('HMAC', k, data as BufferSource))
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Random URL-safe token (webhook verify tokens, Telegram secret tokens). */
export function randomToken(bytes = 32): string {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(bytes))
  return b64encode(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** SHA-256 as lowercase hex (one time nonces are stored hashed, never in plain). */
export async function sha256Hex(value: string): Promise<string> {
  const d = new Uint8Array(await subtle().digest('SHA-256', new TextEncoder().encode(String(value)) as BufferSource))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** n random decimal digits, without modulo bias (WhatsApp registration PINs). */
export function randomDigits(n = 6): string {
  let out = ''
  while (out.length < n) {
    for (const b of globalThis.crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 250 && out.length < n) out += String(b % 10)
    }
  }
  return out
}
