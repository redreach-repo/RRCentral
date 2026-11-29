import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = []
  let inserted: Row | null = null
  const rows = () => (tables[table] ??= [])
  const q = {
    select: () => q,
    ilike: (c: string, v: string) => (filters.push((r) => String(r[c]).toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase()), q),
    insert: (r: Row) => {
      inserted = { id: `new-${rows().length + 1}`, ...r }
      rows().push(inserted)
      return q
    },
    single: async () => ({ data: inserted, error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: rows().filter((r) => filters.every((f) => f(r))), error: null }),
  }
  return q
}

vi.mock('./db', () => ({ db: { from: (t: string) => query(t) }, isSupabaseConfigured: () => true }))

const { listOtherCompanies, ensureClientRecord } = await import('./client360Store')

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  tables.clients = [{ id: 'c1', company_name: 'Green Cement', account_id: null }]
  tables.accounts = [
    { id: 'a1', name: 'CTRM Next Ltd' },
    { id: 'a2', name: 'GREEN  CEMENT' },
    { id: 'a3', name: 'Old Co', deleted_at: '2026-01-01' },
  ]
  tables.crm = [{ company_name: 'Blue Ocean Marketing' }, { company_name: 'ctrm next ltd' }]
})

describe('listOtherCompanies', () => {
  it('lists accounts and CRM companies of every division that are not clients yet, once each', async () => {
    const list = await listOtherCompanies([{ company_name: 'Green Cement', account_id: null }])
    expect(list).toEqual([
      { name: 'Blue Ocean Marketing', account_id: null, source: 'crm' },
      { name: 'CTRM Next Ltd', account_id: 'a1', source: 'account' },
    ])
  })
})

describe('ensureClientRecord', () => {
  it('reuses a client with the same name', async () => {
    expect(await ensureClientRecord({ name: 'green cement', account_id: null, source: 'crm' })).toBe('c1')
    expect(tables.clients).toHaveLength(1)
  })
  it('adds a client linked to its account', async () => {
    const id = await ensureClientRecord({ name: 'CTRM Next Ltd', account_id: 'a1', source: 'account' })
    expect(tables.clients.find((c) => c.id === id)).toMatchObject({ company_name: 'CTRM Next Ltd', account_id: 'a1' })
  })
})
