import { describe, expect, it } from 'vitest'
import { amountText, decimalText, diffAmount, fromMinorUnits, roundDecimal, toMinorUnits } from './index'

describe('legacy number edges', () => {
  it('amountText is exact where toFixed is not', () => {
    expect((1.005).toFixed(2)).toBe('1.00')
    expect(amountText(1.005)).toBe('1.01')
    expect(amountText(12.5)).toBe('12.50')
    expect(amountText(1.2345, 'KWD')).toBe('1.235')
    expect(amountText(1500.4, 'JPY')).toBe('1500')
    expect(amountText(null)).toBe('0.00')
    expect(amountText(Number.NaN)).toBe('0.00')
    expect(amountText(-2.675)).toBe('-2.68')
  })

  it('amountText does not throw on an odd currency code', () => {
    expect(amountText(3, '')).toBe('3.00')
    expect(amountText(3, 'aed ')).toBe('3.00')
  })

  it('decimalText and roundDecimal round half away from zero at any places', () => {
    expect(decimalText(0.00125, 4)).toBe('0.0013')
    expect(roundDecimal(0.0000125, 6)).toBe(0.000013)
    expect(roundDecimal(1.25, 1)).toBe(1.3)
    expect(roundDecimal('x', 2)).toBe(0)
  })

  it('diffAmount subtracts exactly', () => {
    expect(0.3 - 0.1).not.toBe(0.2)
    expect(diffAmount(0.3, 0.1)).toBe(0.2)
    expect(diffAmount(1050, 1049.99)).toBe(0.01)
    expect(diffAmount('100', null)).toBe(100)
    expect(diffAmount(1.0005, 0, 'KWD')).toBe(1.001)
  })

  it('toMinorUnits and fromMinorUnits round trip', () => {
    expect(Math.round(1.005 * 100)).toBe(100)
    expect(toMinorUnits(1.005)).toBe(101)
    expect(toMinorUnits(19.99)).toBe(1999)
    expect(toMinorUnits(1500, 'JPY')).toBe(1500)
    expect(toMinorUnits(1.2345, 'KWD')).toBe(1235)
    expect(fromMinorUnits(12345)).toBe(123.45)
    expect(fromMinorUnits(1500, 'JPY')).toBe(1500)
    expect(fromMinorUnits(12.6, 'USD')).toBe(0.13)
  })
})
