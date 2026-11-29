import { describe, expect, it } from 'vitest'
import {
  activeInPeriod,
  emptyPersonForm,
  emptyTermsForm,
  engagementText,
  latestTerms,
  parsePersonForm,
  parseTermsForm,
  personLinesFor,
  personStatus,
  termsOf,
  termsOn,
  type PersonTerms,
} from './contractPersonnel'

function terms(p: Partial<PersonTerms>): PersonTerms {
  return {
    id: 't',
    personnel_id: 'p1',
    effective_from: '2026-11-02',
    effective_to: null,
    role_title: 'Growth Specialist',
    engagement_basis: 'full_time',
    hours_per_week: null,
    monthly_rate: 15000,
    currency: 'AED',
    nomination_date: null,
    nomination_ref: '',
    created_by: '',
    created_at: '',
    ...p,
  }
}

const history = [
  terms({ id: 'b', effective_from: '2027-01-01', role_title: 'Senior Growth Specialist', monthly_rate: 18000 }),
  terms({ id: 'a', effective_to: '2026-12-31' }),
  terms({ id: 'x', personnel_id: 'p2' }),
]

describe('dated terms', () => {
  it('lists a person’s terms oldest first and finds the ones in force on a day', () => {
    const mine = termsOf('p1', history)
    expect(mine.map((t) => t.id)).toEqual(['a', 'b'])
    expect(termsOn(mine, '2026-12-31')?.role_title).toBe('Growth Specialist')
    expect(termsOn(mine, '2027-01-01')?.monthly_rate).toBe(18000)
    expect(termsOn(mine, '2026-11-01')).toBeNull()
    expect(latestTerms(mine)?.id).toBe('b')
    expect(latestTerms([])).toBeNull()
  })

  it('describes the engagement basis', () => {
    expect(engagementText(terms({}))).toBe('Full-time')
    expect(engagementText(terms({ engagement_basis: 'part_time', hours_per_week: 20 }))).toBe('Part-time, 20 h/week')
  })
})

describe('assignment', () => {
  const p = { assignment_start: '2026-11-02', assignment_end: '2027-03-15', deleted_at: null }
  it('is active in a period it overlaps', () => {
    expect(activeInPeriod(p, '2026-11-01', '2026-11-30')).toBe(true)
    expect(activeInPeriod(p, '2027-03-01', '2027-03-31')).toBe(true)
    expect(activeInPeriod(p, '2026-10-01', '2026-10-31')).toBe(false)
    expect(activeInPeriod(p, '2027-04-01', '2027-04-30')).toBe(false)
    expect(activeInPeriod({ ...p, assignment_end: null }, '2030-01-01', '2030-01-31')).toBe(true)
    expect(activeInPeriod({ ...p, deleted_at: '2026-12-01' }, '2026-11-01', '2026-11-30')).toBe(false)
  })

  it('shows active, ended or archived', () => {
    expect(personStatus(p, '2026-12-01')).toBe('Active')
    expect(personStatus(p, '2027-04-01')).toBe('Ended')
    expect(personStatus({ ...p, deleted_at: 'x' }, '2026-12-01')).toBe('Archived')
  })
})

describe('person form', () => {
  it('keeps the spelling, tidies spaces and the passport number', () => {
    const r = parsePersonForm('c1', { ...emptyPersonForm('2026-11-02'), full_legal_name: '  Jane   Q. DOE ', passport_no: ' ab 12 34 ' })
    expect(r.ok && r.row).toMatchObject({ full_legal_name: 'Jane Q. DOE', passport_no: 'AB1234', assignment_end: null })
  })

  it('says what is wrong', () => {
    const err = (f: Partial<ReturnType<typeof emptyPersonForm>>) => {
      const r = parsePersonForm('c1', { ...emptyPersonForm('2026-11-02'), full_legal_name: 'A', ...f })
      return r.ok ? '' : r.error
    }
    expect(err({ full_legal_name: ' ' })).toMatch(/passport/)
    expect(err({ assignment_start: '' })).toMatch(/start/)
    expect(err({ assignment_end: '2026-10-01' })).toMatch(/before it starts/)
  })
})

describe('terms form', () => {
  const person = { assignment_start: '2026-11-02', assignment_end: null }
  const base = { ...emptyTermsForm('2026-11-02'), role_title: 'Growth Specialist', monthly_rate: '15,000.5' }

  it('saves good terms', () => {
    const r = parseTermsForm('p1', base, person, null)
    expect(r.ok && r.row).toMatchObject({ monthly_rate: 15000.5, currency: 'AED', hours_per_week: null })
  })

  it('new terms copy the current ones as a starting point', () => {
    const f = emptyTermsForm('2027-01-01', 'USD', terms({ engagement_basis: 'part_time', hours_per_week: 20 }))
    expect(f).toMatchObject({ role_title: 'Growth Specialist', monthly_rate: '15000', hours_per_week: '20', currency: 'AED' })
  })

  it('only adds to the history', () => {
    const latest = terms({ effective_from: '2027-01-01' })
    const err = (f: Partial<typeof base>, l: PersonTerms | null = latest) => {
      const r = parseTermsForm('p1', { ...base, ...f }, person, l)
      return r.ok ? '' : r.error
    }
    expect(err({ effective_from: '2027-01-01' })).toMatch(/must start after/)
    expect(err({ effective_from: '2026-12-01' })).toMatch(/must start after/)
    expect(err({ effective_from: '2027-02-01' })).toBe('')
    expect(err({ effective_from: '2026-10-01' }, null)).toMatch(/before the assignment/)
    expect(err({ engagement_basis: 'part_time' }, null)).toMatch(/hours per week/)
    expect(err({ role_title: '' }, null)).toMatch(/title/)
    expect(err({ monthly_rate: 'x' }, null)).toMatch(/rate/)
    expect(err({ currency: 'dirham' }, null)).toMatch(/3 letter/)
  })
})

describe('invoice lines per person', () => {
  const label = (s: string, e: string) => `${s}..${e}`
  const person = (p: Partial<import('./contractPersonnel').ContractPerson>) => ({
    id: 'p1',
    contract_id: 'c1',
    full_legal_name: 'Jane Q Doe',
    nationality: '',
    assignment_start: '2026-11-01',
    assignment_end: null,
    notes: '',
    created_by: '',
    created_at: '',
    updated_at: '',
    deleted_at: null,
    ...p,
  })

  it('a whole month bills the monthly rate', () => {
    const [l] = personLinesFor('Growth services to CTRM Next', [person({})], [terms({ effective_from: '2026-11-01' })], '2026-11-01', '2026-11-30', label)
    expect(l).toMatchObject({ qty: 1, unit_price: 15000, days: 30 })
    expect(l.description).toBe('Jane Q Doe, Growth Specialist: Growth services to CTRM Next, 2026-11-01..2026-11-30')
  })

  it('a part month is prorated by calendar days', () => {
    const [l] = personLinesFor('', [person({ assignment_start: '2026-11-02' })], [terms({})], '2026-11-01', '2026-11-30', label)
    expect(l.unit_price).toBe(14500)
    expect(l.description).toBe('Jane Q Doe, Growth Specialist: Growth Specialist services, 2026-11-02..2026-11-30 (29 of 30 days at AED 15,000.00 a month)')
  })

  it('a change of terms mid-month gives two lines', () => {
    const t = [
      terms({ id: 'a', effective_from: '2026-11-01', effective_to: '2026-11-15' }),
      terms({ id: 'b', effective_from: '2026-11-16', role_title: 'Senior', monthly_rate: 18000, engagement_basis: 'part_time', hours_per_week: 20 }),
    ]
    const lines = personLinesFor('', [person({})], t, '2026-11-01', '2026-11-30', label)
    expect(lines.map((l) => l.unit_price)).toEqual([7500, 9000])
    expect(lines[1].description).toContain('Senior, part-time, 20 h/week:')
  })

  it('quarters of whole months bill qty months; leavers, archived and other contracts drop out', () => {
    const [q] = personLinesFor('', [person({})], [terms({ effective_from: '2026-11-01' })], '2026-11-01', '2027-01-31', label)
    expect(q).toMatchObject({ qty: 3, unit_price: 15000 })
    expect(personLinesFor('', [person({ assignment_end: '2026-10-31' })], [terms({ effective_from: '2026-10-01' })], '2026-11-01', '2026-11-30', label)).toEqual([])
    expect(personLinesFor('', [person({ deleted_at: 'x' })], [terms({})], '2026-11-01', '2026-11-30', label)).toEqual([])
    const [left] = personLinesFor('', [person({ assignment_end: '2026-11-10' })], [terms({ effective_from: '2026-11-01' })], '2026-11-01', '2026-11-30', label)
    expect(left.unit_price).toBe(5000)
  })

  it('February has 28 days', () => {
    const [l] = personLinesFor('', [person({ assignment_start: '2027-02-15' })], [terms({ effective_from: '2027-02-15' })], '2027-02-01', '2027-02-28', label)
    expect(l.unit_price).toBe(7500)
  })
})
