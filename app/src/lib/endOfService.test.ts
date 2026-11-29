import { describe, expect, it } from 'vitest'
import { calendarDays, countryRule, uaeGratuity, unpaidDays } from './endOfService'
import { toDecimalString } from './money/index'

const aed = (m: Parameters<typeof toDecimalString>[0]) => toDecimalString(m)

describe('days', () => {
  it('counts both ends', () => {
    expect(calendarDays('2026-01-01', '2026-01-01')).toBe(1)
    expect(calendarDays('2025-01-01', '2025-12-31')).toBe(365)
    expect(calendarDays('2026-01-02', '2026-01-01')).toBe(0)
  })

  it('takes off approved unpaid leave and absent days, each date once, inside the period', () => {
    const n = unpaidDays(
      '2026-01-01',
      '2026-12-31',
      [
        { starts_on: '2026-03-01', ends_on: '2026-03-05', leave_type: 'unpaid', status: 'approved' }, // 5
        { starts_on: '2026-04-01', ends_on: '2026-04-10', leave_type: 'annual', status: 'approved' }, // paid
        { starts_on: '2026-05-01', ends_on: '2026-05-03', leave_type: 'unpaid', status: 'pending' }, // not approved
        { starts_on: '2025-12-30', ends_on: '2026-01-02', leave_type: 'unpaid', status: 'approved' }, // 2 inside
      ],
      [
        { work_date: '2026-03-03', status: 'absent' }, // already counted
        { work_date: '2026-06-01', status: 'absent' }, // 1
        { work_date: '2026-06-02', status: 'present' },
      ],
    )
    expect(n).toBe(8)
  })
})

describe('registered country', () => {
  it('treats blank and AE as the UAE', () => {
    expect(countryRule('').supported).toBe(true)
    expect(countryRule('ae').code).toBe('AE')
    expect(countryRule('United Arab Emirates').supported).toBe(true)
    expect(countryRule('IN')).toEqual({ code: 'IN', name: 'IN', supported: false })
  })
})

describe('UAE gratuity', () => {
  it('pays nothing under one year of service', () => {
    const r = uaeGratuity({ startDate: '2026-01-01', endDate: '2026-12-30', basicMonthly: 9000, unpaidDays: 0 })
    expect(r.serviceDays).toBe(364)
    expect(r.eligible).toBe(false)
    expect(aed(r.amount)).toBe('0.00')
  })

  it('unpaid days can push service under one year', () => {
    const r = uaeGratuity({ startDate: '2025-01-01', endDate: '2025-12-31', basicMonthly: 9000, unpaidDays: 1 })
    expect(r.calendarDays).toBe(365)
    expect(r.serviceDays).toBe(364)
    expect(r.eligible).toBe(false)
  })

  it('exactly one year: 21 days of basic', () => {
    const r = uaeGratuity({ startDate: '2025-01-01', endDate: '2025-12-31', basicMonthly: 9000, unpaidDays: 0 })
    expect(r.wageDays).toBe('21.00')
    expect(aed(r.dailyWage)).toBe('300.00')
    expect(aed(r.amount)).toBe('6300.00')
  })

  it('part years are pro rata', () => {
    // 2 years 6 months: 730 + 181 = 911 days -> 21 x 911/365 = 52.41 days
    const r = uaeGratuity({ startDate: '2024-01-01', endDate: '2026-06-30', basicMonthly: 6000, unpaidDays: 0 })
    expect(r.serviceDays).toBe(912) // 2024 is a leap year
    expect(r.wageDays).toBe('52.47')
    // 6000 x 21 x 912 / (365 x 30) = 10494.25
    expect(aed(r.amount)).toBe('10494.25')
  })

  it('30 days a year after five years', () => {
    // 7 x 365 service days: 5 x 21 + 2 x 30 = 165 days
    const r = uaeGratuity({ startDate: '2019-01-01', endDate: '2019-01-01', basicMonthly: 3000, unpaidDays: 0 })
    expect(r.eligible).toBe(false)
    const s = uaeGratuity({ startDate: '2019-01-01', endDate: '2025-12-31', basicMonthly: 3000, unpaidDays: 2 })
    expect(s.serviceDays).toBe(7 * 365)
    expect(s.wageDays).toBe('165.00')
    expect(aed(s.amount)).toBe('16500.00')
    expect(s.capped).toBe(false)
  })

  it('never more than two years of basic wage', () => {
    // 30 years: 105 + 25 x 30 = 855 days = 28.5 months, cap 24 months
    const r = uaeGratuity({ startDate: '1990-01-01', endDate: '2019-12-31', basicMonthly: 10000, unpaidDays: 0 })
    expect(r.capped).toBe(true)
    expect(aed(r.amount)).toBe('240000.00')
  })

  it('resignation pays the same as termination, and flags the old rule', () => {
    const base = { startDate: '2023-01-01', endDate: '2025-12-31', basicMonthly: 5000, unpaidDays: 0 }
    const a = uaeGratuity({ ...base, reason: 'resignation' })
    const b = uaeGratuity({ ...base, reason: 'termination' })
    expect(aed(a.amount)).toBe(aed(b.amount))
    expect(a.checks.join(' ')).toMatch(/same as termination/)
  })

  it('flags dismissal without notice and unlimited contracts for confirmation', () => {
    const r = uaeGratuity({
      startDate: '2020-01-01',
      endDate: '2025-12-31',
      basicMonthly: 5000,
      unpaidDays: 0,
      reason: 'gross_misconduct',
      contractType: 'unlimited',
    })
    expect(r.checks.some((c) => /Article 44/.test(c))).toBe(true)
    expect(r.checks.some((c) => /Unlimited contract/.test(c))).toBe(true)
    expect(toDecimalString(r.amount)).not.toBe('0.00')
  })

  it('no salary on file gives 0 and says so', () => {
    const r = uaeGratuity({ startDate: '2020-01-01', endDate: '2025-12-31', basicMonthly: null, unpaidDays: 0 })
    expect(aed(r.amount)).toBe('0.00')
    expect(r.checks[0]).toMatch(/No basic salary/)
  })
})
