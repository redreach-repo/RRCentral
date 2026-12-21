import { describe, expect, it } from 'vitest'
import {
  descriptionForPickedPoLine,
  fillDescriptionsFromPo,
  autoLinkPoLines,
  countsAsDelivered,
  deliveredBeforeNote,
  printedPoSummary,
  dnLineFromPoLine,
  dnOverDeliveryWarnings,
  dnPoLineBalances,
  dropForeignPoLines,
} from './deliveryNotePoLines'
import { newDraftLine, toDraftItems, toPersistedLineItemRows } from './lineItems'
import type { LineItem } from './types'

const tee = { id: 'tee', description: 'T-shirt, printed', quantity: 412, unit: 'pcs', unit_price: 10, amount: 4120 }
const cap = { id: 'cap', description: 'Caps', quantity: 100, unit: 'pcs', unit_price: 5, amount: 500 }

describe('dnPoLineBalances', () => {
  it('quote for 1, PO for 412, first delivery of 20', () => {
    const [b] = dnPoLineBalances([tee], [], [{ po_line_id: 'tee', qty: 20 }])
    expect(b).toMatchObject({ ordered: 412, deliveredBefore: 0, thisDelivery: 20, leftBefore: 412, leftAfter: 392, over: false })
  })

  it('counts earlier deliveries and adds this one', () => {
    const [b] = dnPoLineBalances(
      [tee],
      [
        { po_line_id: 'tee', qty: 20, reference: 'DN-1' },
        { po_line_id: 'tee', qty: 150, reference: 'DN-2' },
        { po_line_id: 'cap', qty: 9, reference: 'DN-2' },
      ],
      [{ po_line_id: 'tee', qty: 100 }],
    )
    expect(b).toMatchObject({ deliveredBefore: 170, thisDelivery: 100, leftBefore: 242, leftAfter: 142, over: false })
  })

  it('flags (does not block) a delivery past the balance', () => {
    const balances = dnPoLineBalances([tee, cap], [{ po_line_id: 'tee', qty: 400, reference: 'DN-1' }], [
      { po_line_id: 'tee', qty: 20 },
      { po_line_id: 'cap', qty: 100 },
    ])
    expect(balances[0]).toMatchObject({ leftAfter: -8, over: true })
    expect(balances[1].over).toBe(false)
    expect(dnOverDeliveryWarnings(balances)).toEqual([
      'T-shirt, printed: 20 on this delivery, but only 12 of 412 left on the PO',
    ])
  })

  it('a PO line with no quantity never warns; lines without ids are left out', () => {
    const balances = dnPoLineBalances(
      [{ ...cap, quantity: null }, { description: 'no id', quantity: 1, unit: '', unit_price: null, amount: null }],
      [],
      [{ po_line_id: 'cap', qty: 5 }],
    )
    expect(balances).toHaveLength(1)
    expect(balances[0].over).toBe(false)
  })
})

describe('countsAsDelivered', () => {
  it('issued and delivered count, drafts and archived do not', () => {
    expect(countsAsDelivered({ status: 'Issued' })).toBe(true)
    expect(countsAsDelivered({ status: 'Delivered' })).toBe(true)
    expect(countsAsDelivered({ status: 'Draft' })).toBe(false)
    expect(countsAsDelivered({ status: 'Issued', deleted_at: '2026-12-01' })).toBe(false)
  })
})

describe('autoLinkPoLines', () => {
  it('one line on the note and one on the PO: links them even with different words', () => {
    const items = [newDraftLine({ description: 'Polo shirt (sample)', qty: 1 })]
    expect(autoLinkPoLines(items, [tee])[0].po_line_id).toBe('tee')
  })

  it('matches by description and leaves unclear lines alone', () => {
    const items = [
      newDraftLine({ description: 'Cap' }),
      newDraftLine({ description: 'T-shirt printed' }),
      newDraftLine({ description: 'Delivery charge' }),
    ]
    const out = autoLinkPoLines(items, [tee, cap])
    expect(out.map((i) => i.po_line_id ?? null)).toEqual(['cap', 'tee', null])
  })

  it('keeps lines already linked and returns the same array when nothing changes', () => {
    const items = [newDraftLine({ description: 'Caps', po_line_id: 'cap' })]
    expect(autoLinkPoLines(items, [tee, cap])).toBe(items)
  })
})

describe('dropForeignPoLines', () => {
  it('clears links to lines not on the chosen PO', () => {
    const items = [newDraftLine({ po_line_id: 'tee' }), newDraftLine({ po_line_id: 'old' })]
    expect(dropForeignPoLines(items, [tee]).map((i) => i.po_line_id)).toEqual(['tee', null])
    expect(dropForeignPoLines([items[0]], [tee])[0]).toBe(items[0])
  })
})

describe('dnLineFromPoLine', () => {
  it('defaults to what is left, or takes the given quantity', () => {
    const [b] = dnPoLineBalances([tee], [{ po_line_id: 'tee', qty: 20, reference: 'DN-1' }], [])
    expect(dnLineFromPoLine(b)).toEqual({ description: 'T-shirt, printed', qty: 392, po_line_id: 'tee' })
    expect(dnLineFromPoLine(b, 20).qty).toBe(20)
  })
})

describe('line items carry the PO line', () => {
  it('saves po_line_id only on lines that have one, and reads it back', () => {
    const rows = toPersistedLineItemRows('DeliveryNote', 'DN-1', [
      newDraftLine({ description: 'T-shirt', qty: 20, po_line_id: 'tee' }),
      newDraftLine({ description: 'Extra', qty: 1 }),
    ], 0)
    expect(rows[0]).toMatchObject({ po_line_id: 'tee', qty: 20 })
    expect('po_line_id' in rows[1]).toBe(false)
    const [d] = toDraftItems([{ id: 'l1', description: 'x', qty: 20, unit_price: 0, po_line_id: 'tee' } as LineItem])
    expect(d.po_line_id).toBe('tee')
  })
})

describe('printed delivery note against the PO', () => {
  const delivered = [
    { po_line_id: 'tee', qty: 20, reference: 'DN-1', created_at: '2026-12-01T10:00:00Z' },
    { po_line_id: 'tee', qty: 50, reference: 'DN-3', created_at: '2026-12-20T10:00:00Z' },
  ]

  it('counts only deliveries made before this note', () => {
    const before = deliveredBeforeNote(delivered, '2026-12-10T10:00:00Z')
    expect(before.map((d) => d.reference)).toEqual(['DN-1'])
    expect(deliveredBeforeNote(delivered, null)).toHaveLength(2)
  })

  it('shows PO qty, delivered before, this delivery (100) and the balance', () => {
    const rows = printedPoSummary(
      dnPoLineBalances([tee, cap], deliveredBeforeNote(delivered, '2026-12-10T10:00:00Z'), [{ po_line_id: 'tee', qty: 100 }]),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ ordered: 412, deliveredBefore: 20, thisDelivery: 100, leftAfter: 292 })
  })
})

describe('description from the PO line (2026-12-21)', () => {
  const po = [
    { id: 'A', description: 'RMS 105 0020', quantity: 232, unit: 'pcs', unit_price: 10, amount: 2320 },
    { id: 'B', description: 'RMS 105 0030', quantity: 10, unit: 'pcs', unit_price: 5, amount: 50 },
  ]
  it('fills empty descriptions of linked lines, keeps typed text and unlinked lines', () => {
    const items = [
      { description: '', po_line_id: 'A' },
      { description: 'Coverall navy', po_line_id: 'B' },
      { description: '', po_line_id: null },
    ]
    expect(fillDescriptionsFromPo(items, po).map((i) => i.description)).toEqual(['RMS 105 0020', 'Coverall navy', ''])
  })
  it('returns the same array when nothing changes', () => {
    const items = [{ description: 'x', po_line_id: 'A' }]
    expect(fillDescriptionsFromPo(items, po)).toBe(items)
  })
  it('picking a PO line fills an empty or untouched description, keeps typed text', () => {
    expect(descriptionForPickedPoLine('', undefined, po[0])).toBe('RMS 105 0020')
    expect(descriptionForPickedPoLine('RMS 105 0020', po[0], po[1])).toBe('RMS 105 0030')
    expect(descriptionForPickedPoLine('Coverall navy', po[0], po[1])).toBe('Coverall navy')
    expect(descriptionForPickedPoLine('Coverall navy', po[0], undefined)).toBe('Coverall navy')
  })
})
