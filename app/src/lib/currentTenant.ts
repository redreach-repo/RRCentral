/**
 * The signed in member's workspace (tenant), for plain library code that has no
 * React context (PDF paths, logo fallback). AuthContext keeps it up to date.
 * Signed out and local mode count as the platform workspace (Red Reach), which
 * keeps the existing Red Reach screens unchanged.
 */
import { REDREACH_TENANT_ID } from '../modules/registry'

let current: string | null = null

export function setCurrentTenantId(id: string | null | undefined): void {
  current = id ? String(id) : null
}

export function getCurrentTenantId(): string | null {
  return current
}

/** True for the platform (Red Reach) workspace, and when nobody is signed in. */
export function isPlatformTenant(id: string | null | undefined = current): boolean {
  return !id || id === REDREACH_TENANT_ID
}
