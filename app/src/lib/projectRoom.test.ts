import { describe, expect, it } from 'vitest'
import { photosByDay, portalLinkState, portalUrl, roomStoragePath, roomUploadProblem, safeFileName } from './projectRoom'
import { shareProblemTitle, tokenFromLocation } from './clientShare'

const T = 'a0000000-0000-4000-8000-000000000001'
const P = 'b0000000-0000-4000-8000-000000000002'
const F = 'c0000000-0000-4000-8000-000000000003'

describe('project room', () => {
  it('builds storage paths the database accepts', () => {
    const path = roomStoragePath(T, P, F, 'Ground floor / plan (rev C).pdf')
    expect(path).toMatch(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/)
    expect(path.startsWith(`${T}/${P}/${F}-`)).toBe(true)
    expect(safeFileName('../../etc/passwd')).not.toContain('/')
    expect(safeFileName('')).toBe('file')
  })

  it('checks uploads before sending', () => {
    expect(roomUploadProblem('photo', { size: 10 }, '')).toMatch(/date/)
    expect(roomUploadProblem('photo', { size: 10 }, '2026-12-01')).toBeNull()
    expect(roomUploadProblem('drawing', { size: 26 * 1024 * 1024 }, '')).toMatch(/25 MB/)
    expect(roomUploadProblem('boq', { size: 0 }, '')).toMatch(/empty/)
  })

  it('groups photos by day, newest first', () => {
    const base = { project_id: P, title: '', revision: '', caption: '', storage_path: '', file_name: '', mime_type: '', size_bytes: 1, shared_with_client: false }
    const days = photosByDay([
      { ...base, id: '1', kind: 'photo', taken_on: '2026-12-01', created_at: '2026-12-02T00:00:00Z' },
      { ...base, id: '2', kind: 'photo', taken_on: '2026-12-05', created_at: '2026-12-05T00:00:00Z' },
      { ...base, id: '3', kind: 'drawing', taken_on: null, created_at: '2026-12-06T00:00:00Z' },
      { ...base, id: '4', kind: 'photo', taken_on: '2026-12-01', created_at: '2026-12-03T00:00:00Z' },
    ])
    expect(days.map((d) => d.day)).toEqual(['2026-12-05', '2026-12-01'])
    expect(days[1].photos).toHaveLength(2)
  })

  it('puts the token in the hash, not the query', () => {
    expect(portalUrl('hm1.abc.def', 'https://highmast.redreach.ae', '/')).toBe('https://highmast.redreach.ae/share#t=hm1.abc.def')
    expect(portalUrl('x', 'https://a.b', '/app')).toBe('https://a.b/app/share#t=x')
  })

  it('reads link states', () => {
    const now = new Date('2026-12-27T00:00:00Z')
    expect(portalLinkState({ expires_at: '2027-01-01T00:00:00Z', revoked_at: null }, now)).toBe('active')
    expect(portalLinkState({ expires_at: '2026-12-01T00:00:00Z', revoked_at: null }, now)).toBe('expired')
    expect(portalLinkState({ expires_at: '2027-01-01T00:00:00Z', revoked_at: '2026-12-20T00:00:00Z' }, now)).toBe('revoked')
  })
})

describe('client share page', () => {
  const good = 'hm1.eyJsIjoiYWJjZGVmZ2hpaiJ9.' + 'A'.repeat(43)
  it('accepts only well formed tokens', () => {
    expect(tokenFromLocation(`#t=${good}`, '')).toBe(good)
    expect(tokenFromLocation('', `?t=${good}`)).toBe(good)
    expect(tokenFromLocation('#t=hm1.<script>.x', '')).toBe('')
    expect(tokenFromLocation('', '')).toBe('')
  })
  it('names 403 and 410 plainly', () => {
    expect(shareProblemTitle(410)).toMatch(/ended/)
    expect(shareProblemTitle(403)).toMatch(/does not open/)
  })
})
