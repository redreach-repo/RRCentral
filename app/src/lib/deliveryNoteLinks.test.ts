import { describe, expect, it } from 'vitest'
import { goneInvoiceRefs, invoiceOptionsForNote, noteChainLabel, noteInvoiceRef, poForQuote, poOptionsForNote } from './deliveryNoteLinks'

const pos = [
  { id: 'p1', po_number: '4200050362', quotation_id: 'q1', client_name: 'Sharjah Ready Mix' },
  { id: 'p2', po_number: '4200050400', quotation_id: null, client_name: 'sharjah ready mix' },
  { id: 'p3', po_number: 'X-1', quotation_id: null, client_name: 'Other Co' },
  { id: 'p4', po_number: 'OLD', quotation_id: null, client_name: 'Sharjah Ready Mix', status: 'canceled' },
]

describe('delivery note links', () => {
  it("takes the quote's only PO for a new delivery note", () => {
    expect(poForQuote(pos, 'q1')).toBe('p1')
    expect(poForQuote(pos, 'q9')).toBeNull()
    expect(poForQuote([...pos, { id: 'p5', po_number: 'Y', quotation_id: 'q1', client_name: 'S' }], 'q1')).toBeNull()
    expect(poForQuote(pos, null)).toBeNull()
  })

  it("offers the quote's PO first, then the client's open POs", () => {
    expect(poOptionsForNote(pos, 'Sharjah Ready Mix', 'q1').map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(poOptionsForNote(pos, 'Other Co').map((p) => p.id)).toEqual(['p3'])
  })

  it('offers the invoice with the quote number first, never cancelled ones', () => {
    const inv = [
      { reference_number: 'RR-01-26010', client: 'Sharjah Ready Mix' },
      { reference_number: 'RR-01-26003', client: 'Sharjah Ready Mix' },
      { reference_number: 'RR-01-26011', client: 'Sharjah Ready Mix', status: 'Cancelled' },
      { reference_number: 'RR-01-26012', client: 'Other Co' },
    ]
    expect(invoiceOptionsForNote(inv, 'Sharjah Ready Mix', 'RR-01-26003').map((i) => i.reference_number)).toEqual([
      'RR-01-26003',
      'RR-01-26010',
    ])
  })

  it('finds the invoice: its own link, else the invoice made from its quote', () => {
    const refs = new Set(['RR-01-26003'])
    expect(noteInvoiceRef({ invoice_ref: 'RR-01-26010', quote_ref: 'RR-01-26003' }, refs)).toBe('RR-01-26010')
    expect(noteInvoiceRef({ invoice_ref: '', quote_ref: 'RR-01-26003' }, refs)).toBe('RR-01-26003')
    expect(noteInvoiceRef({ quote_ref: 'RR-01-26004' }, refs)).toBe('')
  })

  it('labels the chain for the list', () => {
    expect(noteChainLabel('4200050362', 'RR-01-26003')).toBe('PO 4200050362 · Invoice RR-01-26003')
    expect(noteChainLabel(null, '')).toBe('Not invoiced')
  })
})

describe('noteInvoiceRef with partial deliveries (2026-12-22)', () => {
  const refs = new Set(['RR-01-26003'])
  it('a later note of the quote is not billed by the quote invoice another note already carries', () => {
    const first = { id: 'a', invoice_ref: 'RR-01-26003', quote_ref: 'RR-01-26003' }
    const second = { id: 'b', invoice_ref: '', quote_ref: 'RR-01-26003' }
    expect(noteInvoiceRef(second, refs, [first, second])).toBe('')
    expect(noteInvoiceRef(first, refs, [first, second])).toBe('RR-01-26003')
  })
  it('the only note of a quote still shows the quote invoice', () => {
    const only = { id: 'a', invoice_ref: '', quote_ref: 'RR-01-26003' }
    expect(noteInvoiceRef(only, refs, [only])).toBe('RR-01-26003')
  })
})

describe('archived or cancelled invoices (2026-12-22)', () => {
  it('a note billed by an archived invoice can be invoiced again', () => {
    const opts = [
      { reference_number: 'RR-01-26012', client: 'SRM', status: 'Sent', deleted_at: '2026-12-22T04:00:00Z' },
      { reference_number: 'RR-01-26013', client: 'SRM', status: 'Cancelled' },
      { reference_number: 'RR-01-26011', client: 'SRM', status: 'Sent' },
    ]
    const gone = goneInvoiceRefs(opts)
    expect([...gone].sort()).toEqual(['RR-01-26012', 'RR-01-26013'])
    const live = new Set(['RR-01-26011'])
    expect(noteInvoiceRef({ id: 'a', invoice_ref: 'RR-01-26012', quote_ref: 'RR-01-26010' }, live, [], gone)).toBe('')
    expect(noteInvoiceRef({ id: 'b', invoice_ref: 'RR-01-26011' }, live, [], gone)).toBe('RR-01-26011')
    expect(invoiceOptionsForNote(opts, 'SRM', '').map((i) => i.reference_number)).toEqual(['RR-01-26011'])
  })
})
