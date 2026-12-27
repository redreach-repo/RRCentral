/**
 * The workspace's own name and contact details, from its settings
 * (app_settings rows of the signed in member's tenant). Never falls back to
 * another company's details: a new workspace shows blanks until it fills
 * them in under Settings, Company.
 */
export type CompanySettings = Record<string, string | undefined>

export function companyNameOf(settings: CompanySettings | null | undefined, fallback = ''): string {
  const s = settings || {}
  return String(s.companyName || s.accountName || s.brand || fallback || '').trim()
}

export function companyAddressOf(settings: CompanySettings | null | undefined): string {
  return String(settings?.address || '').trim()
}

export function companyEmailOf(settings: CompanySettings | null | undefined): string {
  return String(settings?.emailReplyTo || settings?.email || '').trim()
}

/** Short brand line for logos and alt text. */
export function companyBrandOf(settings: CompanySettings | null | undefined): string {
  const s = settings || {}
  return String(s.brand || s.companyName || '').trim()
}
