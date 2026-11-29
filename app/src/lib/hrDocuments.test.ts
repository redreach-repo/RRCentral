import { describe, expect, it } from 'vitest'
import {
  currentDocs,
  daysUntil,
  digestDue,
  docLabel,
  expiringDocs,
  expiryState,
  expiryText,
  maskNumber,
  missingDocs,
  sortDocs,
  type HrDocType,
} from './hrDocuments'

const today = new Date(2026, 10, 29) // 29 Nov 2026

function doc(doc_type: HrDocType, expires_on: string | null, extra: Partial<{ title: string; employee_id: string }> = {}) {
  return { doc_type, expires_on, title: extra.title ?? '', employee_id: extra.employee_id ?? 'e1' }
}

describe('expiry', () => {
  it('counts calendar days from today', () => {
    expect(daysUntil('2026-11-29', today)).toBe(0)
    expect(daysUntil('2026-12-01', today)).toBe(2)
    expect(daysUntil('2026-11-28', today)).toBe(-1)
    expect(daysUntil('2027-11-29', today)).toBe(365)
  })

  it('is amber within 60 days, red within 30 and once expired', () => {
    expect(expiryState(null, today)).toBe('none')
    expect(expiryState('2027-06-01', today)).toBe('ok')
    expect(expiryState('2027-01-28', today)).toBe('soon') // 60 days
    expect(expiryState('2026-12-29', today)).toBe('urgent') // 30 days
    expect(expiryState('2026-11-29', today)).toBe('urgent') // today
    expect(expiryState('2026-11-28', today)).toBe('expired')
  })

  it('says it in words', () => {
    expect(expiryText(null, today)).toBe('No expiry')
    expect(expiryText('2026-11-29', today)).toBe('Expires today')
    expect(expiryText('2026-11-30', today)).toBe('Expires tomorrow')
    expect(expiryText('2026-12-09', today)).toBe('Expires in 10 days')
    expect(expiryText('2026-11-28', today)).toBe('Expired yesterday')
    expect(expiryText('2026-11-19', today)).toBe('Expired 10 days ago')
  })
})

describe('labels and numbers', () => {
  it('names the document', () => {
    expect(docLabel({ doc_type: 'passport', title: '' })).toBe('Passport')
    expect(docLabel({ doc_type: 'passport', title: 'passport' })).toBe('Passport')
    expect(docLabel({ doc_type: 'certificate', title: 'Forklift licence' })).toBe('Forklift licence')
    expect(docLabel({ doc_type: 'visa', title: 'Dubai' })).toBe('Residence visa: Dubai')
  })

  it('shows only the last 4 characters of a number', () => {
    expect(maskNumber('')).toBe('')
    expect(maskNumber('784-1990-1234567-1')).toBe('•••• 67-1')
    expect(maskNumber('N1234567')).toBe('•••• 4567')
    expect(maskNumber('123')).toBe('••••')
  })

  it('lists the expected documents not on file', () => {
    expect(missingDocs([])).toEqual(['emirates_id', 'passport', 'visa', 'labour_card'])
    expect(missingDocs([doc('passport', null), doc('visa', null)])).toEqual(['emirates_id', 'labour_card'])
  })

  it('sorts ID first, then soonest expiry', () => {
    const sorted = sortDocs([doc('certificate', '2027-01-01'), doc('passport', null), doc('emirates_id', '2028-01-01'), doc('certificate', '2026-12-01')])
    expect(sorted.map((d) => `${d.doc_type} ${d.expires_on}`)).toEqual([
      'emirates_id 2028-01-01',
      'passport null',
      'certificate 2026-12-01',
      'certificate 2027-01-01',
    ])
  })
})

describe('current documents and reminders', () => {
  it('ignores an old passport once a renewed one is on file', () => {
    const old = doc('passport', '2026-12-10')
    const renewed = doc('passport', '2036-12-01')
    expect(currentDocs([old, renewed])).toEqual([renewed])
  })

  it('keeps certificates with different names apart', () => {
    const a = doc('certificate', '2026-12-10', { title: 'Forklift' })
    const b = doc('certificate', '2027-12-10', { title: 'First aid' })
    expect(currentDocs([a, b])).toHaveLength(2)
  })

  it('lists documents expiring within 60 days for people still employed, soonest first', () => {
    const employees = [
      { id: 'e1', full_name: 'Ali', employment_status: 'active' },
      { id: 'e2', full_name: 'Bea', employment_status: 'exited' },
      { id: 'e3', full_name: 'Cy', employment_status: 'active', deleted_at: '2026-01-01' },
      { id: 'e4', full_name: 'Di', employment_status: 'leave' },
    ]
    const list = expiringDocs(
      [
        doc('passport', '2026-12-20', { employee_id: 'e1' }),
        doc('emirates_id', '2026-11-20', { employee_id: 'e4' }),
        doc('visa', '2027-06-01', { employee_id: 'e1' }),
        doc('visa', '2026-12-01', { employee_id: 'e2' }),
        doc('visa', '2026-12-01', { employee_id: 'e3' }),
        doc('labour_card', '2026-01-01', { employee_id: 'e1' }), // over 90 days ago
      ],
      employees,
      today,
    )
    expect(list.map((x) => `${x.employeeName} ${x.label} ${x.days} ${x.state}`)).toEqual([
      'Di Emirates ID -9 expired',
      'Ali Passport 21 urgent',
    ])
  })

  it('reminds on the 60, 30, 14 day marks, the last week, and weekly once expired', () => {
    const due = Array.from({ length: 160 }, (_, i) => 65 - i).filter(digestDue)
    expect(due.filter((d) => d > 7)).toEqual([60, 30, 14])
    expect(due.filter((d) => d >= 0 && d <= 7)).toEqual([7, 6, 5, 4, 3, 2, 1, 0])
    expect(due.filter((d) => d < 0)).toEqual([-1, -7, -14, -21, -28, -35, -42, -49, -56, -63, -70, -77, -84])
  })
})

describe('daily digest', () => {
  it('names the person, document and date, never the number', async () => {
    const { buildDigest, digestSections } = await import('./dailyDigest')
    const d = buildDigest({
      now: today,
      accounts: [],
      contracts: [],
      packages: [],
      entries: [],
      tickets: [],
      deals: [],
      hrDocs: [
        { employee_id: 'e1', doc_type: 'passport', title: '', expires_on: '2026-12-29' }, // 30 days: reminder
        { employee_id: 'e1', doc_type: 'visa', title: '', expires_on: '2026-12-28' }, // 29 days: no reminder today
        { employee_id: 'e1', doc_type: 'emirates_id', title: '', expires_on: '2026-12-02' }, // 3 days: urgent
      ],
      hrEmployees: [{ id: 'e1', full_name: 'Ali Hassan', employment_status: 'active' }],
    })
    expect(d.hrDocuments).toEqual([
      { name: 'Ali Hassan', detail: 'Emirates ID, expires in 3 days', path: '/hr/people', urgent: true },
      { name: 'Ali Hassan', detail: 'Passport, expires in 30 days', path: '/hr/people', urgent: false },
    ])
    expect(digestSections(d).some((s) => s.key === 'hrDocuments')).toBe(true)
  })
})
