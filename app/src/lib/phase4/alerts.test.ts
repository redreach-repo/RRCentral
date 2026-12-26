import { describe, expect, it } from 'vitest'
import { briefingText, buildAlerts, buildBriefing, companyDocKind, expiryBucket, hrDocKind, termDays } from './alerts'

const today = '2026-12-25'

describe('expiry buckets', () => {
  it('puts each date in the 90/60/30/7 windows', () => {
    expect(expiryBucket(-1)).toBe('expired')
    expect(expiryBucket(0)).toBe(7)
    expect(expiryBucket(7)).toBe(7)
    expect(expiryBucket(8)).toBe(30)
    expect(expiryBucket(45)).toBe(60)
    expect(expiryBucket(90)).toBe(90)
    expect(expiryBucket(91)).toBeNull()
  })
  it('maps document types', () => {
    expect(hrDocKind('emirates_id')).toBe('emirates_id')
    expect(hrDocKind('health_insurance')).toBe('insurance')
    expect(companyDocKind('trade_license')).toBe('trade_licence')
  })
})

describe('alerts', () => {
  const alerts = buildAlerts(
    {
      expiries: [
        { kind: 'visa', label: 'Sara visa', expiresOn: '2027-01-01', href: '/hr/people' },
        { kind: 'trade_licence', label: 'DMCC licence', expiresOn: '2027-02-20', href: '/vault' },
        { kind: 'insurance', label: 'Fleet', expiresOn: '2027-06-01', href: '/vault' },
        { kind: 'contract', label: 'AMC Acme', expiresOn: '2026-12-20', href: '/service-contracts' },
      ],
      invoices: [
        { id: '1', reference: 'RR-01-1', client: 'Acme', date: '2026-10-01', paymentTerms: 'Net 30', amount: 1050, paid: 50 },
        { id: '2', reference: 'RR-01-2', client: 'Beta', date: '2026-12-20', paymentTerms: 'Net 30', amount: 500 },
        { id: '3', reference: 'RR-01-3', client: 'Paid Co', date: '2026-01-01', amount: 500, paymentStatus: 'Paid' },
        { id: '4', reference: 'RR-01-4', client: 'Gamma', date: '2026-12-10', amount: 200 },
      ],
      quotes: [
        { id: 'q1', reference: 'Q-1', client: 'Delta', sentOn: '2026-12-18', amount: 10000 },
        { id: 'q2', reference: 'Q-2', client: 'Eps', sentOn: '2026-12-22', amount: 5000 },
      ],
    },
    today,
  )

  it('raises the right alerts and skips the rest', () => {
    const titles = alerts.map((a) => a.title)
    expect(titles).toContain('Visa: Sara visa')
    expect(titles).toContain('Contract: AMC Acme')
    expect(titles).toContain('Trade licence: DMCC licence')
    expect(titles.some((t) => t.includes('Fleet'))).toBe(false)
    expect(titles).toContain('Overdue: RR-01-1 (Acme)')
    expect(titles).toContain('Overdue: RR-01-4 (Gamma)')
    expect(titles.some((t) => t.includes('RR-01-2') || t.includes('Paid Co'))).toBe(false)
    expect(titles).toContain('Quote waiting: Q-1 (Delta)')
    expect(titles.some((t) => t.includes('Q-2'))).toBe(false)
  })

  it('orders critical first and uses the balance, not the total', () => {
    expect(alerts[0].severity).toBe('critical')
    const acme = alerts.find((a) => a.title.includes('RR-01-1'))!
    expect(acme.amount).toBe(1000)
    expect(acme.days).toBe(55)
    expect(termDays('Net 30')).toBe(30)
    expect(termDays('Cash')).toBe(0)
  })

  it('builds a structured and a plain-text briefing', () => {
    const b = buildBriefing(alerts, today)
    expect(b.counts.overdueInvoices).toBe(2)
    expect(b.counts.overdueAmountAed).toBe(1200)
    expect(b.counts.quotesWaiting).toBe(1)
    expect(b.headline).toMatch(/2 overdue invoices/)
    const text = briefingText(b, 'https://app.example')
    expect(text).toContain('https://app.example/invoices?ref=RR-01-1')
    expect(text).not.toContain('\u2014')
    expect(buildBriefing([], today).headline).toBe('Nothing needs you this morning.')
  })
})
