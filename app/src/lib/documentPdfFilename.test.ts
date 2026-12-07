import { describe, expect, it } from 'vitest'
import { documentPdfFilename, sanitizePdfFilename } from './documentPdfFilename'

describe('documentPdfFilename', () => {
  it('builds Quotation / Receipt / Delivery Note / Invoice names', () => {
    expect(
      documentPdfFilename({
        kind: 'quotation',
        reference: 'RR-01-26003',
        company: 'Acme Trading',
      }),
    ).toBe('Quotation - RR-01-26003 | Acme Trading')
    expect(
      documentPdfFilename({
        kind: 'receipt',
        reference: 'RR-01-26003',
        company: 'Acme Trading',
      }),
    ).toBe('Receipt - RR-01-26003 | Acme Trading')
    expect(
      documentPdfFilename({
        kind: 'delivery-note',
        reference: 'DN-01-26003',
        company: 'Acme Trading',
      }),
    ).toBe('Delivery Note - DN-01-26003 | Acme Trading')
    expect(
      documentPdfFilename({
        kind: 'invoice',
        reference: 'RR-01-26003',
        company: 'Acme Trading',
      }),
    ).toBe('Invoice - RR-01-26003 | Acme Trading')
  })

  it('falls back when ref or company is missing', () => {
    expect(documentPdfFilename({ kind: 'invoice', reference: '', company: '' })).toBe(
      'Invoice - DRAFT | Client',
    )
  })
})

describe('sanitizePdfFilename', () => {
  it('keeps spaces and pipe, adds .pdf, strips path characters', () => {
    expect(sanitizePdfFilename('Quotation - RR-01-26003 | Acme Trading')).toBe(
      'Quotation - RR-01-26003 | Acme Trading.pdf',
    )
    expect(sanitizePdfFilename('Invoice - RR/01 | A<b>c')).toBe('Invoice - RR-01 | A-b-c.pdf')
    expect(sanitizePdfFilename('doc.pdf')).toBe('doc.pdf')
  })
})
