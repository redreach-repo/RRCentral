import { describe, expect, it } from 'vitest'
import {
  FLE_VAULT_SECRET,
  isVaultKeyMissingError,
  savedSignatureErrorMessage,
  savedSignatureView,
  vaultMissingMessage,
} from './savedSignature'

const allowed = { ready: true, allowed: true }

describe('savedSignatureView', () => {
  it('is ready once the Vault key is present', () => {
    expect(savedSignatureView({ status: allowed, statusError: false, encryptionReady: true })).toBe('ready')
  })
  it('explains instead of offering Save when the Vault key is missing', () => {
    expect(savedSignatureView({ status: allowed, statusError: false, encryptionReady: false })).toBe('vault_missing')
  })
  it('stays ready while the key check has not answered (the server still refuses safely)', () => {
    expect(savedSignatureView({ status: allowed, statusError: false, encryptionReady: null })).toBe('ready')
  })
  it('hides for people who may not countersign or before the SQL is on', () => {
    expect(savedSignatureView({ status: { ready: true, allowed: false }, statusError: false, encryptionReady: true })).toBe('hidden')
    expect(savedSignatureView({ status: { ready: false, allowed: false }, statusError: false, encryptionReady: false })).toBe('hidden')
    expect(savedSignatureView({ status: null, statusError: false, encryptionReady: null })).toBe('hidden')
  })
  it('says the check failed instead of silently hiding', () => {
    expect(savedSignatureView({ status: null, statusError: true, encryptionReady: null })).toBe('check_failed')
  })
})

describe('Vault key messages', () => {
  it('recognises the database errors for a missing key', () => {
    expect(isVaultKeyMissingError('Field encryption key hm_fle_key_v1 is not set up in Vault')).toBe(true)
    expect(isVaultKeyMissingError('Vault key hm_fle_key_v2 is not set up')).toBe(true)
    expect(isVaultKeyMissingError('Draw your signature first.')).toBe(false)
  })
  it('tells an admin exactly which Vault secret to add', () => {
    expect(vaultMissingMessage('admin')).toContain(FLE_VAULT_SECRET)
    expect(vaultMissingMessage('manager')).toContain('Ask an admin')
    expect(vaultMissingMessage('manager')).not.toContain(FLE_VAULT_SECRET)
  })
  it('turns save errors into plain words', () => {
    expect(savedSignatureErrorMessage('Field encryption key hm_fle_key_v1 is not set up in Vault', 'admin')).toContain('Vault')
    expect(savedSignatureErrorMessage('Only managers and admins who finished two step sign in can save a signature.', 'manager')).toContain('6 digit code')
    expect(savedSignatureErrorMessage('Draw your signature first.', 'admin')).toBe('Draw your signature first.')
  })
})
