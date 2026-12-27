/**
 * Who may sign in to HighMast.
 *
 * Multi-tenant (2026-12-27): any work email may sign in; what they can open is
 * decided by their active membership row (app_users) in ONE workspace, and row
 * level security keeps every workspace apart. The platform workspace (Red
 * Reach) keeps its company domain rule for new team logins: manage-auth-user
 * refuses passwords for other domains there.
 */
export const PLATFORM_LOGIN_DOMAIN = 'redreach.ae'
/** @deprecated kept for older imports; the platform workspace's domain. */
export const ALLOWED_LOGIN_DOMAIN = PLATFORM_LOGIN_DOMAIN

export function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase()
}

export function emailDomain(email: string): string {
  const normalized = normalizeEmail(email)
  const at = normalized.lastIndexOf('@')
  if (at < 0) return ''
  return normalized.slice(at + 1)
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function isAllowedLoginEmail(email: string): boolean {
  return EMAIL_SHAPE.test(normalizeEmail(email))
}

/** True when the email is on the platform (Red Reach) company domain. */
export function isPlatformDomainEmail(email: string): boolean {
  return emailDomain(email) === PLATFORM_LOGIN_DOMAIN
}

export function loginEmailDomainError(email?: string): string {
  return email ? `${email} is not a valid email address.` : 'Enter a valid work email address.'
}
