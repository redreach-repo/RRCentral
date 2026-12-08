import { describe, expect, it } from 'vitest'
import { effectiveMoq, resolveMoqAwareScopeNotes, shouldPrintMoq } from './moqDisplay'

const MOQ_SCOPE =
  'Unit prices are based on stated MOQ per style per colour. Size runs as specified. Subject to stock at time of order.'

describe('shouldPrintMoq', () => {
  it('hides an explicit zero MOQ', () => {
    expect(shouldPrintMoq(0)).toBe(false)
    expect(shouldPrintMoq('0')).toBe(false)
    expect(shouldPrintMoq(' 0 ')).toBe(false)
    expect(shouldPrintMoq('0.0')).toBe(false)
    expect(shouldPrintMoq('0,0')).toBe(false)
  })

  it('hides when blank and the default MOQ is zero', () => {
    expect(shouldPrintMoq('', '0')).toBe(false)
    expect(shouldPrintMoq(null, 0)).toBe(false)
    expect(shouldPrintMoq(undefined, '0.0')).toBe(false)
  })

  it('shows positive MOQ and uses a positive default when blank', () => {
    expect(shouldPrintMoq(50)).toBe(true)
    expect(shouldPrintMoq('50')).toBe(true)
    expect(shouldPrintMoq('1')).toBe(true)
    expect(shouldPrintMoq('', '50')).toBe(true)
    expect(shouldPrintMoq(null, '12')).toBe(true)
  })

  it('hides when there is nothing to print', () => {
    expect(shouldPrintMoq('')).toBe(false)
    expect(shouldPrintMoq(null)).toBe(false)
    expect(shouldPrintMoq(undefined, '')).toBe(false)
  })
})

describe('effectiveMoq', () => {
  it('prefers the document value, else the fallback', () => {
    expect(effectiveMoq('0', '50')).toBe('0')
    expect(effectiveMoq('', '50')).toBe('50')
    expect(effectiveMoq(null, '50')).toBe('50')
  })
})

describe('resolveMoqAwareScopeNotes', () => {
  it('keeps MOQ unit-price terms when MOQ is present', () => {
    expect(
      resolveMoqAwareScopeNotes({
        showMoq: true,
        moq: 50,
        defaultScopeNotes: MOQ_SCOPE,
      }),
    ).toBe(MOQ_SCOPE)
  })

  it('hides MOQ unit-price terms when MOQ is removed (0)', () => {
    expect(
      resolveMoqAwareScopeNotes({
        showMoq: true,
        moq: 0,
        moqFallback: '50',
        defaultScopeNotes: MOQ_SCOPE,
        quoteTerms: 'Other terms',
      }),
    ).toBe('')
  })

  it('hides MOQ terms when blank and there is no positive default', () => {
    expect(
      resolveMoqAwareScopeNotes({
        showMoq: true,
        moq: '',
        moqFallback: '',
        defaultScopeNotes: MOQ_SCOPE,
      }),
    ).toBe('')
  })

  it('leaves non-MOQ division scope notes alone', () => {
    const marketing =
      'Deliverables, channels and KPIs are agreed per client and remain editable. This proposal does not include ad media spend unless listed.'
    expect(
      resolveMoqAwareScopeNotes({
        showMoq: false,
        moq: '',
        defaultScopeNotes: marketing,
      }),
    ).toBe(marketing)
  })
})
