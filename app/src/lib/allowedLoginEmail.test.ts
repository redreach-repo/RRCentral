import { describe, expect, it } from 'vitest'
import {
  isAllowedLoginEmail,
  isPlatformDomainEmail,
  loginEmailDomainError,
  normalizeEmail,
} from './allowedLoginEmail'

describe('allowedLoginEmail', () => {
  it('accepts any well formed work email (membership decides access)', () => {
    expect(isAllowedLoginEmail('alfred@redreach.ae')).toBe(true)
    expect(isAllowedLoginEmail(' Alfred@RedReach.AE ')).toBe(true)
    expect(isAllowedLoginEmail('sara@gulfpipes.ae')).toBe(true)
    expect(isAllowedLoginEmail('not-an-email')).toBe(false)
    expect(isAllowedLoginEmail('a@b')).toBe(false)
  })

  it('knows the platform domain', () => {
    expect(isPlatformDomainEmail('jacob@redreach.ae')).toBe(true)
    expect(isPlatformDomainEmail('sara@gulfpipes.ae')).toBe(false)
  })

  it('normalizes and explains rejection', () => {
    expect(normalizeEmail(' Jacob@RedReach.AE ')).toBe('jacob@redreach.ae')
    expect(loginEmailDomainError('nope')).toMatch(/not a valid email/)
  })
})
