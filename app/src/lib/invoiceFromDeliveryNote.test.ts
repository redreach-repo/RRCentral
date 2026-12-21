import { describe, expect, it } from 'vitest'
import {
  deliveryNotesForInvoice,
  invoiceLinesFromDeliveryNote,
  missingPriceNote,
  poTakeFromDeliveryNote,
} from './invoiceFromDeliveryNote'

const tee = { id: 'tee', description: 'T-shirt, printed', quantity: 412, unit: 'pcs', unit_price: 12, amount: 4944 }
const cap = { id: 'cap', description: 'Cap', quantity: 100, unit: 'pcs', unit_price: null, amount: null }

describe('invoiceLinesFromDeliveryNote', () => {
  it('bills the 100 delivered at the PO price, not the quote quantity', () => {
    const [l] = invoiceLinesFromDeliveryNote([{ description: 'T-shirt, printed', qty: 100, po_line_id: 'tee' }], {
      dnReference: 'DN-01-26901',
      poLines: [tee],
      quoteLines: [{ description: 'Polo sample', unit_price: 15, unit_cost: 6 }],
      currentLines: [{ description: 'T-shirt, printed', unit_price: 15 }],
    })
    expect(l).toMatchObject({ qty: 100, unit_price: 12, priceFrom: 'po', unit_cost: 6, remarks: 'Delivery note DN-01-26901' })
  })

  it('falls back to the quote price, then the invoice line, then asks for one', () => {
    const lines = invoiceLinesFromDeliveryNote(
      [
        { description: 'Cap', qty: 20, po_line_id: 'cap' },
        { description: 'Tote bag', qty: 5 },
        { description: 'Sticker', qty: 50 },
        { description: 'Empty', qty: 0 },
      ],
      {
        dnReference: 'DN-2',
        poLines: [cap],
        quoteLines: [{ description: 'Caps', unit_price: 8 }],
        currentLines: [{ description: 'Tote bag', unit_price: 4 }],
      },
    )
    expect(lines.map((l) => [l.description, l.unit_price, l.priceFrom])).toEqual([
      ['Cap', 8, 'quote'],
      ['Tote bag', 4, 'invoice'],
      ['Sticker', 0, 'none'],
    ])
    expect(missingPriceNote(lines)).toBe('No price found for Sticker: type the unit price on the line.')
  })

  it('one delivery line and one quote line: takes that price even with other words', () => {
    const [l] = invoiceLinesFromDeliveryNote([{ description: 'Printed tees, batch 1', qty: 20 }], {
      dnReference: 'DN-3',
      quoteLines: [{ description: 'T-shirt sample', unit_price: 15 }],
    })
    expect(l).toMatchObject({ unit_price: 15, priceFrom: 'quote' })
  })
})

describe('poTakeFromDeliveryNote', () => {
  it('adds up delivered quantities per PO line on this PO only', () => {
    expect(
      poTakeFromDeliveryNote(
        [
          { po_line_id: 'tee', qty: 60 },
          { po_line_id: 'tee', qty: 40 },
          { po_line_id: 'gone', qty: 9 },
          { qty: 3 },
        ],
        [tee, cap],
      ),
    ).toEqual({ tee: 100 })
  })
})

describe('deliveryNotesForInvoice', () => {
  const notes = [
    { id: '1', client: 'Tee Client LLC', invoice_ref: '' },
    { id: '2', client: 'tee client llc', invoice_ref: 'INV-DRAFT-1' },
    { id: '3', client: 'Tee Client LLC', invoice_ref: 'RR-01-26010' },
    { id: '4', client: 'Tee Client LLC', invoice_ref: '', deleted_at: '2026-12-01' },
    { id: '5', client: 'Other', invoice_ref: '' },
  ]
  it("offers the client's notes not invoiced elsewhere", () => {
    expect(deliveryNotesForInvoice(notes, 'Tee Client LLC', 'INV-DRAFT-1').map((n) => n.id)).toEqual(['1', '2'])
    expect(deliveryNotesForInvoice(notes, '', '').map((n) => n.id)).toEqual(['1', '5'])
  })
})

describe('delivery note line without a description (2026-12-21)', () => {
  it('bills it under the PO line text', () => {
    const lines = invoiceLinesFromDeliveryNote([{ description: '', qty: 68, po_line_id: 'A' }], {
      dnReference: 'DN-01-26009',
      poLines: [{ id: 'A', description: 'RMS 105 0020', quantity: 232, unit: 'pcs', unit_price: 12, amount: null }],
    })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ description: 'RMS 105 0020', qty: 68, unit_price: 12, priceFrom: 'po' })
  })
})
