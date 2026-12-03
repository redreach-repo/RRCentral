import { describe, expect, it } from 'vitest'
import {
  deletionLogCsvRows,
  deletionReasonProblem,
  normalizeDeletionReason,
  type DeletionLogEntry,
} from './deletionLog'

describe('deletionReasonProblem', () => {
  it('rejects blank and tiny reasons', () => {
    expect(deletionReasonProblem('')).toMatch(/reason/i)
    expect(deletionReasonProblem('  ab  ')).toMatch(/reason/i)
  })

  it('accepts a short plain reason', () => {
    expect(deletionReasonProblem('Duplicate draft')).toBeNull()
    expect(normalizeDeletionReason('  wrong  client  ')).toBe('wrong client')
  })

  it('rejects very long reasons', () => {
    expect(deletionReasonProblem('x'.repeat(501))).toMatch(/500/)
  })
})

describe('deletionLogCsvRows', () => {
  it('exports a header and one data row', () => {
    const row: DeletionLogEntry = {
      id: '1',
      entity: 'invoice',
      record_id: 'i1',
      reference: 'RR-01',
      client_name: 'Acme',
      reason: 'Entered twice',
      deleted_by: 'admin@redreach.ae',
      snapshot: {},
      created_at: '2026-12-03T09:00:00Z',
    }
    const csv = deletionLogCsvRows([row])
    expect(csv[0][0]).toBe('when')
    expect(csv[1]).toEqual([
      '2026-12-03T09:00:00Z',
      'invoice',
      'RR-01',
      'Acme',
      'Entered twice',
      'admin@redreach.ae',
      '',
      '',
    ])
  })
})
