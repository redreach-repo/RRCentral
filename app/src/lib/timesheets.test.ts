import { describe, expect, it } from 'vitest'
import { toDecimalString } from './money/index'
import { buildGrid, dayHoursProblem, timeCost, weekDates, weekLocked, weekStart, type GridEntry } from './timesheets'

const e = (id: string, date: string, hours: string, account = 'a1', category = 'build'): GridEntry => ({
  id,
  account_id: account,
  date,
  hours,
  category,
  note: '',
  deal_kind: null,
  deal_id: null,
  accounts: { name: account === 'a1' ? 'Alpha' : 'Beta' },
})

describe('timesheets', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart('2027-01-06')).toBe('2027-01-04') // Wednesday
    expect(weekStart('2027-01-10')).toBe('2027-01-04') // Sunday
    expect(weekStart('2027-01-04')).toBe('2027-01-04')
    expect(weekDates('2027-01-04')).toHaveLength(7)
  })

  it('adds hours in hundredths so 0.1 + 0.2 is 0.3', () => {
    const dates = weekDates('2027-01-04')
    const g = buildGrid([e('1', '2027-01-04', '0.1'), e('2', '2027-01-04', '0.2'), e('3', '2027-01-05', '7.5', 'b1')], dates)
    expect(g.rows.map((r) => r.account_name)).toEqual(['Alpha', 'Beta'])
    expect(g.rows[0].hours['2027-01-04']).toBe(0.3)
    expect(g.dayTotals['2027-01-04']).toBe(0.3)
    expect(g.total).toBe(7.8)
  })

  it('locks submitted and approved weeks', () => {
    expect(weekLocked('submitted')).toBe(true)
    expect(weekLocked('approved')).toBe(true)
    expect(weekLocked('rejected')).toBe(false)
    expect(weekLocked(null)).toBe(false)
  })

  it('checks hours typed into the grid', () => {
    expect(dayHoursProblem('7.5')).toBeNull()
    expect(dayHoursProblem('')).toBeNull()
    expect(dayHoursProblem('25')).toMatch(/between 0 and 24/)
    expect(dayHoursProblem('abc')).toMatch(/number/)
  })

  it('costs time exactly', () => {
    expect(toDecimalString(timeCost('7.5', '112.50'))).toBe('843.75')
    expect(toDecimalString(timeCost('3', null))).toBe('0.00')
  })
})
