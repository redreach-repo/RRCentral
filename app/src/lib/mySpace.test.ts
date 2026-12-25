import { describe, expect, it } from 'vitest'
import { toDecimalString } from './money/index'
import {
  buildOrgTree,
  expiryTone,
  formatDays,
  leaveTypeLabel,
  monthDates,
  payslipBreakdown,
  policiesToAcknowledge,
  whoIsAway,
  workingDaysBetween,
  type CompanyPolicy,
  type DirectoryPerson,
  type Payslip,
} from './mySpace'

const person = (id: string, reportsTo: string | null, name = id): DirectoryPerson => ({
  employee_id: id,
  full_name: name,
  job_title: '',
  department: '',
  email: '',
  reports_to_id: reportsTo,
  away_today: false,
  away_until: null,
  birthday_day_month: '',
  is_me: false,
})

const policy = (id: string, version: number, extra: Partial<CompanyPolicy> = {}): CompanyPolicy => ({
  id,
  code: id.toUpperCase(),
  title: id,
  category: 'hr',
  summary: '',
  body: '',
  file_url: '',
  version,
  effective_on: null,
  requires_ack: true,
  active: true,
  updated_at: '',
  deleted_at: null,
  ...extra,
})

describe('My Space helpers', () => {
  it('labels leave types, including away for people outside HR', () => {
    expect(leaveTypeLabel('lieu')).toBe('Leave in lieu')
    expect(leaveTypeLabel('away')).toBe('Away')
    expect(leaveTypeLabel('mystery')).toBe('mystery')
  })

  it('formats days without float noise', () => {
    expect(formatDays(2.5)).toBe('2.5')
    expect(formatDays('0.1')).toBe('0.1')
    expect(formatDays(30)).toBe('30')
  })

  it('grades document expiry', () => {
    expect(expiryTone(null)).toBe('none')
    expect(expiryTone(-1)).toBe('danger')
    expect(expiryTone(10)).toBe('warn')
    expect(expiryTone(60)).toBe('notice')
    expect(expiryTone(200)).toBe('ok')
  })

  it('counts weekdays between dates', () => {
    // Mon 4 Jan 2027 to Sun 10 Jan 2027: five working days
    expect(workingDaysBetween('2027-01-04', '2027-01-10')).toBe(5)
  })

  it('asks for acknowledgement again when a policy version goes up', () => {
    const acks = [{ policy_id: 'a', policy_version: 1, user_id: 'u1', acknowledged_at: '' }]
    const list = [policy('a', 2), policy('b', 1, { requires_ack: false }), policy('c', 1, { active: false })]
    expect(policiesToAcknowledge(list, acks, 'u1').map((p) => p.id)).toEqual(['a'])
    expect(policiesToAcknowledge([policy('a', 1)], acks, 'u1')).toEqual([])
    expect(policiesToAcknowledge([policy('a', 1)], acks, 'u2').map((p) => p.id)).toEqual(['a'])
  })

  it('builds the org chart and survives a reporting loop', () => {
    const tree = buildOrgTree([person('ceo', null), person('a', 'ceo'), person('b', 'a'), person('x', 'y'), person('y', 'x')])
    const ceo = tree.find((n) => n.employee_id === 'ceo')!
    expect(ceo.reports.map((n) => n.employee_id)).toEqual(['a'])
    expect(ceo.reports[0].reports.map((n) => n.employee_id)).toEqual(['b'])
    // x and y point at each other: one of them becomes a root, nobody is lost
    const count = (nodes: typeof tree): number => nodes.reduce((n, x) => n + 1 + count(x.reports), 0)
    expect(count(tree)).toBe(5)
  })

  it('splits who is away today from who is away soon', () => {
    const rows = [
      { employee_id: '1', full_name: 'A', leave_type: 'annual', starts_on: '2027-01-01', ends_on: '2027-01-05' },
      { employee_id: '2', full_name: 'B', leave_type: 'away', starts_on: '2027-01-09', ends_on: '2027-01-10' },
    ]
    const r = whoIsAway(rows as never, '2027-01-03')
    expect(r.today.map((x) => x.full_name)).toEqual(['A'])
    expect(r.soon.map((x) => x.full_name)).toEqual(['B'])
  })

  it('lists every day of a month', () => {
    expect(monthDates(2028, 1)).toHaveLength(29)
    expect(monthDates(2027, 0)[0]).toBe('2027-01-01')
  })

  it('builds a payslip with exact money and splits overtime out of allowances', () => {
    const p: Payslip = {
      run_id: 'r',
      period_yyyy_mm: '2027-01',
      run_status: 'approved',
      currency: 'AED',
      basic: '10000.10',
      allowances: '1500.20',
      deductions: '0.30',
      net: '11500.00',
      overtime_hours: '4',
      overtime_amount: '500.10',
      employee_code: 'E1',
      full_name: 'Test',
      job_title: '',
      department: '',
    }
    const b = payslipBreakdown(p)
    expect(b.earnings.map((e) => [e.label, toDecimalString(e.amount)])).toEqual([
      ['Basic salary', '10000.10'],
      ['Allowances', '1000.10'],
      ['Overtime (4 hours)', '500.10'],
    ])
    expect(toDecimalString(b.gross)).toBe('11500.30')
    expect(toDecimalString(b.checkNet)).toBe('11500.00')
    expect(toDecimalString(b.net)).toBe('11500.00')
  })
})
