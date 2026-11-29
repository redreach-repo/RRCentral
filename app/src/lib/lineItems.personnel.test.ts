import { describe, expect, it } from 'vitest'
import { newDraftLine, toDraftItems, toPersistedLineItemRows } from './lineItems'
import type { LineItem } from './types'

describe('person link on invoice lines', () => {
  it('saves personnel_id only on lines that have one', () => {
    const rows = toPersistedLineItemRows('Invoice', 'RR-03-1', [
      newDraftLine({ description: 'Jane, Analyst: Nov', unit_price: 100, personnel_id: 'p1' }),
      newDraftLine({ description: 'Fixed fee', unit_price: 50 }),
    ])
    expect(rows[0]).toMatchObject({ personnel_id: 'p1' })
    expect('personnel_id' in rows[1]).toBe(false)
  })
  it('keeps the link when a saved line is loaded for editing', () => {
    const [d] = toDraftItems([{ id: 'l1', description: 'x', qty: 1, unit_price: 1, personnel_id: 'p1' } as LineItem])
    expect(d.personnel_id).toBe('p1')
  })
})
