import { describe, expect, it } from 'vitest'
import { hmacSha256Hex, importSecretBoxKey, isSealed, last4, maskSecret, openSecret, randomDigits, randomToken, safeEqual, sealSecret, sha256Hex } from './secretBox'

const KEY = Buffer.alloc(32, 7).toString('base64')
const OTHER = Buffer.alloc(32, 9).toString('base64')

describe('secret box (AES-256-GCM)', () => {
  it('round-trips and never stores the plain value', async () => {
    const k = await importSecretBoxKey(KEY)
    const sealed = await sealSecret(k, 'sk-test-1234567890abcd', 'tenant-a', 'ai_key')
    expect(isSealed(sealed)).toBe(true)
    expect(sealed).not.toContain('sk-test')
    expect(await openSecret(k, sealed, 'tenant-a', 'ai_key')).toBe('sk-test-1234567890abcd')
  })

  it('uses a fresh IV every time', async () => {
    const k = await importSecretBoxKey(KEY)
    const a = await sealSecret(k, 'same', 't', 'ai_key')
    const b = await sealSecret(k, 'same', 't', 'ai_key')
    expect(a).not.toBe(b)
  })

  it('refuses another tenant, another purpose, another key or a changed value', async () => {
    const k = await importSecretBoxKey(KEY)
    const sealed = await sealSecret(k, 'token-value', 'tenant-a', 'whatsapp')
    await expect(openSecret(k, sealed, 'tenant-b', 'whatsapp')).rejects.toThrow(/could not be decrypted/)
    await expect(openSecret(k, sealed, 'tenant-a', 'telegram')).rejects.toThrow()
    await expect(openSecret(await importSecretBoxKey(OTHER), sealed, 'tenant-a', 'whatsapp')).rejects.toThrow()
    const tampered = sealed.slice(0, -4) + (sealed.endsWith('AAAA') ? 'BBBB' : 'AAAA')
    await expect(openSecret(k, tampered, 'tenant-a', 'whatsapp')).rejects.toThrow()
  })

  it('fails closed without a proper key', async () => {
    await expect(importSecretBoxKey('')).rejects.toThrow(/HM_SECRET_BOX_KEY is not set/)
    await expect(importSecretBoxKey(Buffer.alloc(16).toString('base64'))).rejects.toThrow(/32 bytes/)
  })

  it('masks to the last four characters only', () => {
    expect(last4('sk-ant-abcdefgh1234')).toBe('1234')
    expect(last4('short')).toBe('')
    expect(maskSecret('sk-ant-abcdefgh1234')).toMatch(/1234$/)
    expect(maskSecret('sk-ant-abcdefgh1234')).not.toContain('sk-ant')
  })

  it('compares in constant time and signs like Meta', async () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
    // Known vector: HMAC-SHA256("key", "The quick brown fox jumps over the lazy dog")
    expect(await hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog')).toBe('f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8')
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{40,}$/)
  })
})

describe('nonce helpers', () => {
  it('hashes with SHA-256 and makes digit PINs', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const pin = randomDigits(6)
    expect(pin).toMatch(/^[0-9]{6}$/)
  })
})
