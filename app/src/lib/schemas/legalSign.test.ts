import { describe, expect, it } from 'vitest'
import { parseLegalSignForm } from './legalSign'

const now = new Date('2026-11-14T10:00:00Z')
const okSig = `data:image/png;base64,${'A'.repeat(100)}`

describe('parseLegalSignForm', () => {
  it('rejects missing agreement tick', () => {
    const r = parseLegalSignForm(
      { name: 'Sara Ali', date: '2026-11-14', agreed: false, signaturePng: okSig },
      now,
    )
    expect(r.ok).toBe(false)
  })

  it('accepts a valid signature form', () => {
    const r = parseLegalSignForm(
      { name: '  Sara Ali  ', date: '2026-11-14', agreed: true, signaturePng: okSig },
      now,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.name).toBe('Sara Ali')
    expect(r.data.signature_png.startsWith('data:image/png')).toBe(true)
  })
})

describe('parseLegalSignForm with signer details', () => {
  it('needs an email', () => {
    const r = parseLegalSignForm(
      { name: 'Sara Ali', date: '2026-11-14', agreed: true, signaturePng: okSig, email: 'nope', method: 'drawn' },
      now,
    )
    expect(r.ok).toBe(false)
  })

  it('needs a known style when typed', () => {
    const r = parseLegalSignForm(
      { name: 'Sara Ali', date: '2026-11-14', agreed: true, signaturePng: okSig, email: 'sara@example.com', method: 'typed', typedFont: 'comic' },
      now,
    )
    expect(r.ok).toBe(false)
  })

  it('passes method, style and email through', () => {
    const r = parseLegalSignForm(
      { name: 'Sara Ali', date: '2026-11-14', agreed: true, signaturePng: okSig, email: ' sara@example.com ', method: 'typed', typedFont: 'script' },
      now,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data).toMatchObject({ email: 'sara@example.com', method: 'typed', typed_font: 'script' })
  })

  it('never accepts a saved signature from the public form', () => {
    const r = parseLegalSignForm(
      { name: 'Sara Ali', date: '2026-11-14', agreed: true, signaturePng: okSig, email: 'sara@example.com', method: 'saved' },
      now,
    )
    expect(r.ok).toBe(false)
  })
})
