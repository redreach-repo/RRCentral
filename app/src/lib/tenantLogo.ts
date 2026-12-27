/**
 * Company logos for every workspace live in the private "tenant-branding"
 * Storage bucket at <tenant id>/logo-<time>.<ext> (only that workspace's
 * members can read them). The path is saved as the logoStoragePath setting;
 * on load it becomes a short signed link in settings.logoUrl.
 */
import { db, isSupabaseConfigured } from './db'
import { getCurrentTenantId } from './currentTenant'

export const TENANT_BRANDING_BUCKET = 'tenant-branding'
export const LOGO_STORAGE_KEY = 'logoStoragePath'
const LOGO_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
}
export const MAX_LOGO_BYTES = 2 * 1024 * 1024

/** Problem with a picked logo file, or '' when it is fine. */
export function logoFileProblem(file: { type: string; size: number }): string {
  if (!LOGO_TYPES[file.type]) return 'Use a PNG, JPG, WebP or SVG logo'
  if (file.size > MAX_LOGO_BYTES) return 'The logo must be 2 MB or smaller'
  return ''
}

/** Where a workspace's logo is stored. */
export function logoStoragePath(tenantId: string, type: string, now = Date.now()): string {
  return `${tenantId}/logo-${now}.${LOGO_TYPES[type] || 'png'}`
}

/** Upload a logo for the signed in member's workspace; returns the storage path. */
export async function uploadTenantLogo(file: File, tenantId = getCurrentTenantId()): Promise<string> {
  const problem = logoFileProblem(file)
  if (problem) throw new Error(problem)
  if (!tenantId) throw new Error('Sign in first')
  if (!isSupabaseConfigured() || !db.storage) throw new Error('Logo upload needs the cloud database')
  const path = logoStoragePath(tenantId, file.type)
  const { error } = await db.storage.from(TENANT_BRANDING_BUCKET).upload(path, file, {
    upsert: true,
    contentType: file.type,
    cacheControl: '3600',
  })
  if (error) throw error
  return path
}

/** Settings with logoUrl filled from the private logo (signed link, 12 hours). */
export async function withTenantLogo(map: Record<string, string>): Promise<Record<string, string>> {
  const path = String(map[LOGO_STORAGE_KEY] || '').trim()
  if (!path || String(map.logoUrl || '').trim() || !isSupabaseConfigured() || !db.storage) return map
  try {
    const { data } = await db.storage.from(TENANT_BRANDING_BUCKET).createSignedUrl(path, 12 * 3600)
    return data?.signedUrl ? { ...map, logoUrl: data.signedUrl } : map
  } catch {
    return map
  }
}
