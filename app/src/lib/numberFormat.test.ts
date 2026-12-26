import { describe, expect, it } from 'vitest'
import { cssNumber, fixed, percent, percentDown, roundTo } from './numberFormat'

describe('numberFormat (non-money)', () => {
  it('roundTo', () => {
    expect(roundTo(2.4)).toBe(2)
    expect(roundTo(7.456, 2)).toBe(7.46)
  })
  it('percent is 0 when the whole is 0', () => {
    expect(percent(1, 0)).toBe(0)
    expect(percent(1, 3)).toBe(33)
    expect(percent(2, 3, 1)).toBe(66.7)
  })
  it('percentDown rounds down', () => {
    expect(percentDown(2, 3)).toBe(66)
    expect(percentDown(5, 0)).toBe(0)
  })
  it('fixed and cssNumber', () => {
    expect(fixed(7.5, 1)).toBe('7.5')
    expect(cssNumber('12.5px')).toBe(12.5)
    expect(cssNumber('')).toBe(0)
    expect(cssNumber(undefined)).toBe(0)
  })
})
