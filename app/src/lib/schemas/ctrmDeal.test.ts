import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOST_REASONS } from '../dealRules'
import { OUTREACH_NOTES_MAX, OUTREACH_TRIGGER_MAX, parseCtrmDealForm, type CtrmDealFormInput } from './ctrmDeal'

const base: CtrmDealFormInput = {
  accountId: 'acc-1',
  newCompany: '',
  stage: 'identified',
  region: 'middle_east',
  company_type: 'trading_house',
  primary_contact_id: null,
  source: 'LinkedIn',
  owner_user_id: null,
  next_action: 'Book intro call',
  next_action_date: '2026-11-20',
  lost_reason: '',
  lost_reason_code: '',
  notes: '',
  commission: null,
}

describe('parseCtrmDealForm', () => {
  it('requires a company', () => {
    const r = parseCtrmDealForm({ ...base, accountId: '', newCompany: '  ' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/company/i)
  })

  it('requires next action on open deals', () => {
    const r = parseCtrmDealForm({ ...base, next_action: '  ' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/next action/i)
  })

  it('requires next action date on open deals', () => {
    const r = parseCtrmDealForm({ ...base, next_action_date: null })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/date/i)
  })

  it('requires lost reason + note', () => {
    const r = parseCtrmDealForm({
      ...base,
      stage: 'lost',
      next_action: '',
      next_action_date: null,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/lost/i)
  })

  it('accepts a valid open deal', () => {
    const r = parseCtrmDealForm(base)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data.next_action).toBe('Book intro call')
  })

  it('accepts lost with reason from the list', () => {
    const r = parseCtrmDealForm({
      ...base,
      stage: 'lost',
      next_action: '',
      next_action_date: null,
      lost_reason_code: LOST_REASONS[0],
      lost_reason: 'No budget this year',
    })
    expect(r.ok).toBe(true)
  })

  it('accepts signed without next action', () => {
    const r = parseCtrmDealForm({
      ...base,
      stage: 'signed',
      next_action: '',
      next_action_date: null,
      commission: { expected: 1000, received: 0 },
    })
    expect(r.ok).toBe(true)
  })

  describe('outreach fields', () => {
    it('leaves them out when the form did not show them', () => {
      const r = parseCtrmDealForm(base)
      expect(r.ok).toBe(true)
      if (r.ok) {
        expect('outreach_trigger' in r.data).toBe(false)
        expect('outreach_notes' in r.data).toBe(false)
      }
    })

    it('trims them when given', () => {
      const r = parseCtrmDealForm({ ...base, outreach_trigger: '  New Dubai desk  ', outreach_notes: ' Ask about reconciliation \n' })
      expect(r.ok).toBe(true)
      if (r.ok) {
        expect(r.data.outreach_trigger).toBe('New Dubai desk')
        expect(r.data.outreach_notes).toBe('Ask about reconciliation')
      }
    })

    it('keeps the database length limits', () => {
      expect(parseCtrmDealForm({ ...base, outreach_trigger: 'x'.repeat(OUTREACH_TRIGGER_MAX) }).ok).toBe(true)
      const t = parseCtrmDealForm({ ...base, outreach_trigger: 'x'.repeat(OUTREACH_TRIGGER_MAX + 1) })
      expect(t.ok).toBe(false)
      if (!t.ok) expect(t.error).toMatch(/outreach trigger/i)
      const n = parseCtrmDealForm({ ...base, outreach_notes: 'x'.repeat(OUTREACH_NOTES_MAX + 1) })
      expect(n.ok).toBe(false)
      if (!n.ok) expect(n.error).toMatch(/outreach notes/i)
    })

    it('matches the limits in the migration', () => {
      const sql = readFileSync(join(__dirname, '..', '..', '..', '..', 'supabase', 'migrations', '20261376090100_outreach_deal_fields.sql'), 'utf8')
      expect(sql).toContain(`char_length(outreach_trigger) <= ${OUTREACH_TRIGGER_MAX}`)
      expect(sql).toContain(`char_length(outreach_notes) <= ${OUTREACH_NOTES_MAX}`)
    })
  })
})
