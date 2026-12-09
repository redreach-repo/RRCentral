import { describe, expect, it, vi } from 'vitest'

type Call = { table: string; patch: Record<string, unknown>; filters: [string, string, unknown][] }
const calls: Call[] = []
let result: { data: unknown; error: unknown } = { data: [{ id: 'k1' }], error: null }

vi.mock('./db', () => ({
  db: {
    from: (table: string) => {
      const call: Call = { table, patch: {}, filters: [] }
      const q = {
        update: (p: Record<string, unknown>) => ((call.patch = p), calls.push(call), q),
        eq: (c: string, v: unknown) => (call.filters.push(['eq', c, v]), q),
        is: (c: string, v: unknown) => (call.filters.push(['is', c, v]), q),
        select: async () => result,
      }
      return q
    },
  },
  isSupabaseConfigured: () => true,
}))

const { setMcpKeyTestMode } = await import('./mcpKeys')

describe('Shortcuts test mode on AI connector keys', () => {
  it('updates only test_mode on an active key', async () => {
    calls.length = 0
    await setMcpKeyTestMode('k1', true)
    expect(calls).toEqual([
      { table: 'mcp_keys', patch: { test_mode: true }, filters: [['eq', 'id', 'k1'], ['is', 'revoked_at', null]] },
    ])
  })

  it('says so when the key is revoked or hidden', async () => {
    result = { data: [], error: null }
    await expect(setMcpKeyTestMode('k1', false)).rejects.toThrow(/revoked/)
  })

  it('asks for the SQL when the column is missing', async () => {
    result = { data: null, error: { code: '42703', message: 'column mcp_keys.test_mode does not exist' } }
    await expect(setMcpKeyTestMode('k1', true)).rejects.toThrow(/Shortcuts quote API SQL/)
  })
})
