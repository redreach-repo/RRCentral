import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clientLabel, grantableClients, type ClientGrant, type ClientOption } from './salesClientAccessStore'

const clients: ClientOption[] = [
  { id: 'a', company_name: 'Green Cement LLC', short_name: 'GC' },
  { id: 'b', company_name: 'Mass Allied', short_name: '' },
  { id: 'c', company_name: 'Al Noor Trading', short_name: 'Noor' },
]
const grant = (client_id: string): ClientGrant => ({ id: `g-${client_id}`, client_id, granted_by: '', granted_at: '' })

describe('client grants', () => {
  it('offers only clients not granted yet', () => {
    expect(grantableClients(clients, [grant('a')], '').map((c) => c.id)).toEqual(['b', 'c'])
  })

  it('searches by name and short name', () => {
    expect(grantableClients(clients, [], 'noor').map((c) => c.id)).toEqual(['c'])
    expect(grantableClients(clients, [], 'gc').map((c) => c.id)).toEqual(['a'])
  })

  it('labels a client with its short name, or says it was merged away', () => {
    expect(clientLabel(clients, 'a')).toBe('Green Cement LLC (GC)')
    expect(clientLabel(clients, 'b')).toBe('Mass Allied')
    expect(clientLabel(clients, 'zz')).toBe('Merged or removed client')
  })

  it('the table has RLS and admin-only writes in the migration', () => {
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20261342090000_sales_client_access.sql'),
      'utf8',
    )
    expect(sql).toContain('alter table public.sales_client_access enable row level security')
    expect(sql).toMatch(/"Admins grant client access"[\s\S]*rr_is_admin\(\)/)
  })
})
