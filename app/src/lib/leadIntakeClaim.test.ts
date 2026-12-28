import { describe, expect, it } from 'vitest'
import { CLAIM_LEASE_MS, claimCutoff, claimMatchesEmail, claimVerdict, leadFromClaim, parseClientRef } from './leadIntake'

describe('parseClientRef', () => {
  it('accepts a WordPress uuid and treats a missing one as none', () => {
    expect(parseClientRef('6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f')).toBe('6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f')
    expect(parseClientRef('  6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f ')).toBe('6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f')
    expect(parseClientRef(undefined)).toBe('')
    expect(parseClientRef(null)).toBe('')
    expect(parseClientRef('')).toBe('')
  })
  it('refuses short, long, odd or non-text ids', () => {
    for (const bad of ['short', 'x'.repeat(81), 'has spaces in the middle', '<script>1</script>xxxxxxx', 'a,b.c(d)eeeeeeeeeeeeeee', 12345, {}, []]) {
      expect(parseClientRef(bad)).toBeNull()
    }
  })
})

describe('claimVerdict', () => {
  const now = new Date('2026-12-28T10:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  it('none when nothing was claimed (the browser never got through)', () => {
    expect(claimVerdict(null, now)).toBe('none')
    expect(claimVerdict(undefined, now)).toBe('none')
  })
  it('done once converted, or handled by staff in any other way', () => {
    expect(claimVerdict({ status: 'converted', claimed_at: ago(1000) }, now)).toBe('done')
    expect(claimVerdict({ status: 'closed', claimed_at: null }, now)).toBe('done')
  })
  it('busy inside the lease, stale after it or without a time', () => {
    expect(claimVerdict({ status: 'pending', claimed_at: ago(1000) }, now)).toBe('busy')
    expect(claimVerdict({ status: 'pending', claimed_at: ago(CLAIM_LEASE_MS - 1) }, now)).toBe('busy')
    expect(claimVerdict({ status: 'pending', claimed_at: ago(CLAIM_LEASE_MS) }, now)).toBe('stale')
    expect(claimVerdict({ status: 'pending', claimed_at: null }, now)).toBe('stale')
    expect(claimVerdict({ status: 'pending', claimed_at: 'not a date' }, now)).toBe('stale')
  })
  it('the takeover cutoff is the lease before now', () => {
    expect(claimCutoff(now)).toBe(ago(CLAIM_LEASE_MS))
  })
})

describe('claimMatchesEmail', () => {
  it('matches the same email in any case and nothing else', () => {
    expect(claimMatchesEmail({ email: 'visitor@example.com' }, ' Visitor@Example.com ')).toBe(true)
    expect(claimMatchesEmail({ email: 'visitor@example.com' }, 'other@example.com')).toBe(false)
    expect(claimMatchesEmail({ email: '' }, '')).toBe(false)
    expect(claimMatchesEmail(null, 'visitor@example.com')).toBe(false)
    expect(claimMatchesEmail({ email: 'visitor@example.com' }, undefined)).toBe(false)
  })
})

describe('leadFromClaim', () => {
  it('rebuilds the lead from the stored row, within the limits', () => {
    const lead = leadFromClaim({
      name: 'Visitor',
      company: 'Acme',
      email: 'Visitor@Example.com',
      phone: '+971501234567',
      message: 'm'.repeat(6000),
      vertical: 'RR Threads',
      channel: 'website_form',
      pipeline: 'crm',
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'x',
      utm_term: '',
      utm_content: '',
      page_url: 'https://redreach.ae/contact/',
    })
    expect(lead.email).toBe('visitor@example.com')
    expect(lead.message).toHaveLength(5000)
    expect(lead.utm).toEqual({ source: 'google', medium: 'cpc', campaign: 'x', term: '', content: '' })
    expect(lead.pipeline).toBe('crm')
  })
  it('falls back to safe values for odd stored fields', () => {
    const lead = leadFromClaim({ name: 5, channel: 'fax', pipeline: 'other' })
    expect(lead.name).toBe('')
    expect(lead.channel).toBe('website_form')
    expect(lead.pipeline).toBe('crm')
  })
})
