import type { UserRole } from './types'
import { TWO_STEP_ROLES } from './twoStep'

/**
 * When the browser may read the app_settings table.
 *
 * app_settings is only granted to signed in members (the anon role has no
 * grant at all), so a read before sign in fails with 401 "permission denied for
 * table app_settings" (42501). A read between the password and the 6 digit code
 * is also pointless: the session is not fully signed in yet. So the settings
 * provider waits until this says yes.
 */
export type SettingsAccessInput = {
  /** False in local (IndexedDB) mode: there is no database lock there. */
  cloud: boolean
  /** Auth is still finding out who is signed in. */
  authLoading: boolean
  /** Supabase user id of the signed in person, or null when nobody is. */
  userId: string | null
  /** Active row in app_users. */
  member: boolean
  role: UserRole
  /** Session assurance level from Supabase Auth ('aal1' or 'aal2'). */
  assuranceLevel: string | null
  /** Admin View as session: the admin passed two step on their own account. */
  viewAs: boolean
  /** The AI connector's PDF renderer, signed in with a short read-only render login. */
  renderLogin: boolean
}

export type SettingsAccess = 'wait' | 'skip' | 'read'

/**
 * 'read': fetch app_settings now.
 * 'wait': not yet (auth still loading, or two step code not entered yet).
 * 'skip': nobody is signed in (or not a member): use no settings, do not ask.
 */
export function settingsAccess(input: SettingsAccessInput): SettingsAccess {
  if (!input.cloud) return 'read'
  if (input.authLoading) return 'wait'
  if (!input.userId) return 'skip'
  if (input.renderLogin) return 'read'
  if (!input.member) return 'skip'
  if (input.viewAs) return 'read'
  if (TWO_STEP_ROLES.includes(input.role) && input.assuranceLevel !== 'aal2') return 'wait'
  return 'read'
}
