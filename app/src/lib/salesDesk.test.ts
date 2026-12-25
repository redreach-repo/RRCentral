import { describe, expect, it } from 'vitest'
import { buildFunnel, dealOutcome, followUpsDue, outreachFollowUps, outreachToday, salesDeskSummary, staleDeals, type DeskDeal, type DeskOutreach } from './salesDesk'

const TODAY = '2027-03-01'
const deal = (id: string, extra: Partial<DeskDeal> = {}): DeskDeal => ({
  kind: 'ai_crm',
  id,
  name: id,
  stage: 'lead',
  owner: 'u1',
  next_action: 'Call',
  next_action_date: '2027-03-05',
  last_activity: '2027-02-20T10:00:00Z',
  ...extra,
})
const msg = (id: string, email: string, status: string, sentAt: string | null, extra: Partial<DeskOutreach> = {}): DeskOutreach => ({
  id,
  company: `Co ${email}`,
  to_email: email,
  to_name: '',
  subject: 'Hello',
  status,
  sent_at: sentAt,
  created_at: sentAt || '2027-02-01T00:00:00Z',
  updated_at: sentAt || '2027-02-01T00:00:00Z',
  sender_id: 's1',
  ...extra,
})

describe('Sales Desk', () => {
  it('knows won and lost per pipeline', () => {
    expect(dealOutcome('company', 'Won')).toBe('won')
    expect(dealOutcome('company', 'Lost')).toBe('lost')
    expect(dealOutcome('ai_crm', 'signed')).toBe('won')
    expect(dealOutcome('ctrm_next', 'demo_done')).toBe('open')
  })

  it('counts the funnel in stage order and keeps unknown stages', () => {
    const f = buildFunnel([deal('1'), deal('2', { stage: 'quote_sent' }), deal('3', { stage: 'weird' }), deal('4', { kind: 'company', stage: 'Quoted' })])
    expect(f.ai_crm.map((r) => [r.stage, r.count])).toEqual([
      ['lead', 1],
      ['discovery_call', 0],
      ['quote_sent', 1],
      ['signed', 0],
      ['lost', 0],
      ['weird', 1],
    ])
    expect(f.company.find((r) => r.stage === 'Quoted')?.count).toBe(1)
  })

  it('flags open deals quiet for more than 90 days, never closed ones', () => {
    const list = staleDeals(
      [
        deal('fresh'),
        deal('old', { last_activity: '2026-11-01' }),
        deal('edge', { last_activity: '2026-12-01' }), // exactly 90 days: not stale yet
        deal('none', { last_activity: null }),
        deal('won', { stage: 'signed', last_activity: '2025-01-01' }),
      ],
      TODAY,
    )
    expect(list.map((d) => d.id)).toEqual(['none', 'old'])
  })

  it('lists follow-ups due today or earlier, most overdue first', () => {
    const list = followUpsDue([deal('later'), deal('today', { next_action_date: TODAY }), deal('late', { next_action_date: '2027-02-20' }), deal('lost', { stage: 'lost', next_action_date: '2027-01-01' })], TODAY)
    expect(list.map((d) => [d.id, d.days_late])).toEqual([
      ['late', 9],
      ['today', 0],
    ])
  })

  it('builds the Day 4 and Day 10 outreach queues', () => {
    const q = outreachFollowUps(
      [
        msg('a1', 'a@x.com', 'sent', '2027-02-25T09:00:00Z'), // 4 days: Day 4
        msg('b1', 'b@x.com', 'sent', '2027-02-27T09:00:00Z'), // 2 days: not yet
        msg('c1', 'c@x.com', 'sent', '2027-02-15T09:00:00Z'), // first sent 14 days ago
        msg('c2', 'C@x.com', 'sent', '2027-02-20T09:00:00Z'), // follow-up done: Day 10
        msg('d1', 'd@x.com', 'replied', '2027-02-10T09:00:00Z'), // replied: never chase
        msg('e1', 'e@x.com', 'sent', '2027-02-10T09:00:00Z'),
        msg('e2', 'e@x.com', 'awaiting_approval', null, { created_at: '2027-02-28T00:00:00Z' }), // follow-up already drafted
      ],
      TODAY,
    )
    expect(q.day4.map((m) => m.id)).toEqual(['a1'])
    expect(q.day10.map((m) => [m.id, m.days_since_sent])).toEqual([['c2', 14]])
  })

  it('counts today against the outreach quota', () => {
    const r = outreachToday(
      [msg('1', 'a', 'sent', `${TODAY}T08:00:00Z`), msg('2', 'b', 'replied', `${TODAY}T07:00:00Z`, { updated_at: `${TODAY}T12:00:00Z` }), msg('3', 'c', 'approved', null), msg('4', 'd', 'sent', '2027-02-27T08:00:00Z')],
      TODAY,
      10,
    )
    expect(r).toEqual({ sent: 2, queued: 1, replies: 1, quota: 10, left: 8, percent: 20 })
    expect(outreachToday([], TODAY, 0).percent).toBe(0)
  })

  it('summarises for the AI connector without owners or money', () => {
    const s = salesDeskSummary({ deals: [deal('late', { next_action_date: '2027-02-20' })], outreach: [], todayIso: TODAY, quota: 5 })
    expect(s.follow_ups_due.count).toBe(1)
    expect(JSON.stringify(s)).not.toContain('u1')
  })
})
