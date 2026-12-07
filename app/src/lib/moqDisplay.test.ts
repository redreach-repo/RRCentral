import { describe, expect, it } from 'vitest'
import { shouldPrintMoq } from './moqDisplay'

describe('shouldPrintMoq', () => {
  it('hides an explicit zero MOQ', () => {
    expect(shouldPrintMoq(0)).toBe(false)
    expect(shouldPrintMoq('0')).toBe(false)
    expect(shouldPrintMoq(' 0 ')).toBe(false)
    expect(shouldPrintMoq('0.0')).toBe(false)
  })

  it('shows positive MOQ and leaves blank for the default fallback', () => {
    expect(shouldPrintMoq(50)).toBe(true)
    expect(shouldPrintMoq('50')).toBe(true)
    expect(shouldPrintMoq('1')).toBe(true)
    expect(shouldPrintMoq('')).toBe(true)
    expect(shouldPrintMoq(null)).toBe(true)
    expect(shouldPrintMoq(undefined)).toBe(true)
  })
})
