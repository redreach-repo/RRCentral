import type { UserRole } from './types'

/**
 * Saved signature (My Space, countersigning): what to show, and plain words for
 * the database errors. The signature is encrypted with the field encryption key
 * (Supabase Vault secret hm_fle_key_v1); without that key saving is refused.
 */
export const FLE_VAULT_SECRET = 'hm_fle_key_v1'

export type SavedSignatureView =
  /** Hide the section (SQL not on yet, or this person may not countersign). */
  | 'hidden'
  /** Could not ask the database; say so instead of silently hiding. */
  | 'check_failed'
  /** Allowed, but the Vault key is missing: explain, no Save button. */
  | 'vault_missing'
  /** Ready: Add / Replace / Remove. */
  | 'ready'

export function savedSignatureView(input: {
  status: { ready: boolean; allowed: boolean } | null
  statusError: boolean
  encryptionReady: boolean | null
}): SavedSignatureView {
  if (input.statusError) return 'check_failed'
  const s = input.status
  if (!s || !s.ready || !s.allowed) return 'hidden'
  if (input.encryptionReady === false) return 'vault_missing'
  return 'ready'
}

/** Message for when the Vault key is missing. Admins get the fix; others are told who to ask. */
export function vaultMissingMessage(role: UserRole): string {
  if (role === 'admin') {
    return (
      `Saved signatures are stored encrypted, but the encryption key is not set up yet. ` +
      `In Supabase, open Project Settings, Vault, and add a secret named ${FLE_VAULT_SECRET} ` +
      `(a long random value, see docs/modules/field-level-encryption.md). Then reload this page. ` +
      `Drawn and typed signatures still work meanwhile.`
    )
  }
  return (
    'Saved signatures are switched off until an admin sets up the encryption key. ' +
    'Ask an admin to add it. Drawn and typed signatures still work meanwhile.'
  )
}

/** True when a database error means the Vault encryption key is not set up. */
export function isVaultKeyMissingError(message: string): boolean {
  return /not set up in Vault|Vault key .* is not set up|hm_fle_key_v\d+ is not set up/i.test(message)
}

/** Plain words for a failed save. */
export function savedSignatureErrorMessage(message: string, role: UserRole): string {
  if (isVaultKeyMissingError(message)) return vaultMissingMessage(role)
  if (/finished two step/i.test(message)) {
    return 'Finish two step sign in (the 6 digit code) before saving a signature, then try again.'
  }
  return message || 'Could not save the signature'
}
