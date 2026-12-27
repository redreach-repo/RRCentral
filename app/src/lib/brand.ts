import { isPlatformTenant } from './currentTenant'

/** The platform (Red Reach) logo, for GitHub Pages / local preview. */
export const DEFAULT_LOGO_URL = `${import.meta.env.BASE_URL}logo.png`

/** Initials of a company name, at most two letters. */
export function companyInitials(name: string): string {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
  const letters = words.slice(0, 2).map((w) => w[0]).join('')
  return (letters || 'C').toUpperCase()
}

/** A neutral initials tile (SVG data URL) for a workspace with no logo yet. */
export function monogramDataUrl(name: string, color = '#1F3A5F'): string {
  const text = companyInitials(name)
  const safeColor = /^#[0-9a-f]{6}$/i.test(color) ? color : '#1F3A5F'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="24" fill="${safeColor}"/><text x="80" y="98" font-family="Inter,Arial,sans-serif" font-size="64" font-weight="700" fill="#FFFFFF" text-anchor="middle">${text}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * The logo to show: the workspace's own logo from Settings; else the Red Reach
 * logo in the platform workspace; else an initials tile with the company name,
 * so a new company never shows another company's logo.
 */
export function resolveLogoUrl(settingsLogoUrl?: string | null, companyName = ''): string {
  const custom = String(settingsLogoUrl || '').trim()
  if (custom) return custom
  if (isPlatformTenant()) return DEFAULT_LOGO_URL
  return monogramDataUrl(companyName)
}
