import { describe, expect, it } from 'vitest'
import { nextDeliveryLines, poDeliveryLabel, poDeliverySummary, shouldStampQuoteInvoice } from './clientPoDeliveries'
import type { PoDrawdown } from './clientPoBalance'

const lines = [
  { id: 'L1', description: 'T-shirt, red', quantity: 412, unit: 'pcs', unit_price: 25, amount: 10300 },
  { id: 'L2', description: 'Cap', quantity: 100, unit: 'pcs', unit_price: 10, amount: 1000 },
]

const notes = [
  { id: 'n1', reference_number: 'DN-01-26001', status: 'Delivered', date: '2026-12-01', invoice_ref: 'RR-01-26010' },
  { id: 'n2', reference_number: 'DN-01-26002', status: 'Issued', date: '2026-12-10', invoice_ref: '' },
  { id: 'n3', reference_number: 'DN-01-26003', status: 'Draft', date: '2026-12-15', invoice_ref: '' },
  { id: 'n4', reference_number: 'DN-01-26004', status: 'Issued', date: '2026-12-16', invoice_ref: '', deleted_at: '2026-12-17' },
]

const items = [
  { reference: 'DN-01-26001', qty: 100, po_line_id: 'L1' },
  { reference: 'DN-01-26001', qty: 40, po_line_id: 'L2' },
  { reference: 'DN-01-26002', qty: 50, po_line_id: 'L1' },
  { reference: 'DN-01-26003', qty: 30, po_line_id: 'L1' },
  { reference: 'DN-01-26004', qty: 99, po_line_id: 'L1' },
  { reference: 'DN-01-26002', qty: 5, po_line_id: 'other-po-line' },
]

const drawdowns: PoDrawdown[] = [
  { po_id: 'po', po_line_id: 'L1', invoice_id: 'i1', quantity: 100, invoices: { reference_number: 'RR-01-26010', status: 'Sent', date: '2026-12-02' } },
  { po_id: 'po', po_line_id: 'L2', invoice_id: 'i1', quantity: 40, invoices: { reference_number: 'RR-01-26010', status: 'Sent', date: '2026-12-02' } },
  { po_id: 'po', po_line_id: 'L1', invoice_id: 'i9', quantity: 500, invoices: { reference_number: 'RR-01-26011', status: 'Cancelled', date: '2026-12-03' } },
]

describe('poDeliverySummary', () => {
  const s = poDeliverySummary({ lines, notes, items, drawdowns })

  it('adds up every delivery note on the PO, leaving out drafts and archived notes', () => {
    expect(s.lines[0]).toMatchObject({ ordered: 412, delivered: 150, toDeliver: 262 })
    expect(s.lines[1]).toMatchObject({ ordered: 100, delivered: 40, toDeliver: 60 })
  })

  it('adds up every invoice on the PO, leaving out cancelled ones', () => {
    expect(s.lines[0]).toMatchObject({ invoiced: 100, toInvoice: 50 })
    expect(s.lines[1]).toMatchObject({ invoiced: 40, toInvoice: 0 })
    expect(s.invoices.map((i) => [i.reference, i.qty])).toEqual([
      ['RR-01-26010', 140],
      ['RR-01-26011', 500],
    ])
  })

  it('lists live notes in date order with what they carry and whether they are billed', () => {
    expect(s.notes.map((n) => [n.reference, n.qty, n.invoiceRef, n.counts])).toEqual([
      ['DN-01-26001', 140, 'RR-01-26010', true],
      ['DN-01-26002', 50, '', true],
      ['DN-01-26003', 30, '', false],
    ])
  })

  it('totals and whether more can be delivered', () => {
    expect([s.ordered, s.delivered, s.invoiced, s.canDeliverMore]).toEqual([512, 190, 140, true])
    expect(poDeliveryLabel(s)).toBe('Delivered 190 of 512 (2 deliveries) · invoiced 140')
  })

  it('a note billed by a cancelled invoice shows as not billed', () => {
    const t = poDeliverySummary({ lines, notes, items, drawdowns, cancelledInvoiceRefs: ['RR-01-26010'] })
    expect(t.notes[0].invoiceRef).toBe('')
  })

  it('over delivery shows as a negative balance and nothing more to deliver', () => {
    const t = poDeliverySummary({
      lines: [lines[1]],
      notes: [notes[0]],
      items: [{ reference: 'DN-01-26001', qty: 120, po_line_id: 'L2' }],
      drawdowns: [],
    })
    expect(t.lines[0].toDeliver).toBe(-20)
    expect(t.canDeliverMore).toBe(false)
  })

  it('lines without an id are not tracked', () => {
    const t = poDeliverySummary({ lines: [{ description: 'x', quantity: 5, unit: '', unit_price: 1, amount: 5 }], notes, items, drawdowns })
    expect(t.lines).toEqual([])
    expect(poDeliveryLabel(t)).toBe('')
  })
})

describe('nextDeliveryLines', () => {
  it('starts the next delivery at what is left on each line', () => {
    const s = poDeliverySummary({ lines, notes, items, drawdowns })
    expect(nextDeliveryLines(s.lines)).toEqual([
      { description: 'T-shirt, red', qty: 262, po_line_id: 'L1' },
      { description: 'Cap', qty: 60, po_line_id: 'L2' },
    ])
  })

  it('leaves out lines fully delivered', () => {
    const s = poDeliverySummary({ lines, notes: [notes[0]], items: [{ reference: 'DN-01-26001', qty: 100, po_line_id: 'L2' }], drawdowns: [] })
    expect(nextDeliveryLines(s.lines).map((l) => l.po_line_id)).toEqual(['L1'])
  })

  it('a PO without quantities gives every line at zero', () => {
    const s = poDeliverySummary({ lines: [{ id: 'A', description: 'Service', quantity: null, unit: '', unit_price: null, amount: 500 }], notes: [], items: [], drawdowns: [] })
    expect(nextDeliveryLines(s.lines)).toEqual([{ description: 'Service', qty: 0, po_line_id: 'A' }])
  })
})

describe('shouldStampQuoteInvoice', () => {
  it('the first delivery note of a quote takes the quote invoice', () => {
    expect(shouldStampQuoteInvoice('RR-01-26003', [])).toBe(true)
    expect(shouldStampQuoteInvoice('RR-01-26003', ['', null])).toBe(true)
  })
  it('a later delivery is not marked as billed by the same invoice', () => {
    expect(shouldStampQuoteInvoice('RR-01-26003', ['RR-01-26003'])).toBe(false)
  })
  it('no invoice, nothing to stamp', () => {
    expect(shouldStampQuoteInvoice(' ', [])).toBe(false)
  })
})
