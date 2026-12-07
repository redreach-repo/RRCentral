import { describe, expect, it } from 'vitest'
import { effectiveMoq, shouldPrintMoq } from './moqDisplay'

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
