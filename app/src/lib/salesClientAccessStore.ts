import { db } from './db'

/**
 * Existing clients an admin opened to a Sales user (table sales_client_access,
 * migration 20261342090000_sales_client_access.sql). A granted client counts as
 * theirs under the Sales lock.
 */
export type ClientGrant = { id: string; client_id: string; granted_by: string; granted_at: string }
export type ClientOption = { id: string; company_name: string; short_name: string }

function isMissing(message: string | undefined): boolean {
  return /sales_client_access|does not exist|schema cache/i.test(message || '')
}

export async function listClientGrants(userId: string): Promise<{ grants: ClientGrant[]; missingTable: boolean }> {
  const { data, error } = await db
    .from('sales_client_access')
    .select('id, client_id, granted_by, granted_at')
    .eq('user_id', userId)
    .order('granted_at')
  if (error) {
    if (isMissing(error.message)) return { grants: [], missingTable: true }
    throw new Error(error.message)
  }
  return { grants: (data || []) as ClientGrant[], missingTable: false }
}

export async function grantClient(userId: string, clientId: string): Promise<void> {
  const { error } = await db.from('sales_client_access').insert({ user_id: userId, client_id: clientId })
  if (error && !/duplicate|unique/i.test(error.message || '')) throw new Error(error.message)
}

export async function removeClientGrant(grantId: string): Promise<void> {
  const { error } = await db.from('sales_client_access').delete().eq('id', grantId)
  if (error) throw new Error(error.message)
}

/** Live client records (not merged away), for the picker. */
export async function listClientOptions(): Promise<ClientOption[]> {
  let { data, error } = await db
    .from('clients')
    .select('id, company_name, short_name, merged_into')
    .is('merged_into', null)
    .order('company_name')
  if (error) {
    // Before the client merge SQL there is no merged_into / short_name.
    const retry = await db.from('clients').select('id, company_name').order('company_name')
    data = ((retry.data || []) as { id: string; company_name: string }[]).map((r) => ({ ...r, short_name: '', merged_into: null }))
    error = retry.error
  }
  if (error) throw new Error(error.message)
  return ((data || []) as (ClientOption & { merged_into: string | null })[]).map((c) => ({
    id: String(c.id),
    company_name: c.company_name || '',
    short_name: c.short_name || '',
  }))
}

/** Clients that can still be granted, matching the search (name or short name). */
export function grantableClients(all: ClientOption[], grants: ClientGrant[], search: string, limit = 50): ClientOption[] {
  const taken = new Set(grants.map((g) => g.client_id))
  const q = search.trim().toLowerCase()
  return all
    .filter((c) => !taken.has(c.id))
    .filter((c) => !q || c.company_name.toLowerCase().includes(q) || c.short_name.toLowerCase().includes(q))
    .slice(0, limit)
}

export function clientLabel(all: ClientOption[], clientId: string): string {
  const c = all.find((x) => x.id === clientId)
  if (!c) return 'Merged or removed client'
  return c.short_name && c.short_name !== c.company_name ? `${c.company_name} (${c.short_name})` : c.company_name
}
