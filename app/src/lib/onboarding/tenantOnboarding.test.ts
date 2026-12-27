import { describe, expect, it } from 'vitest'
import { currencyForCountry, EMPTY_SIGNUP, INDUSTRY_OPTIONS, isSetupToken, passwordProblem, REQUEST_RECEIVED, signupFormProblem } from './tenantOnboarding'

describe('company signup form', () => {
  const ok = { ...EMPTY_SIGNUP, company_name: 'Blue Dune', contact_name: 'Sara Khan', work_email: 'sara@bluedune.ae' }

  it('defaults to UAE and AED, and lists every preset plus Other', () => {
    expect(EMPTY_SIGNUP.country).toBe('United Arab Emirates')
    expect(EMPTY_SIGNUP.currency).toBe('AED')
    expect(INDUSTRY_OPTIONS.map((o) => o.value)).toEqual(['trading', 'agency', 'apparel', 'services', 'group', 'other'])
    expect(currencyForCountry('Saudi Arabia')).toBe('SAR')
    expect(currencyForCountry('Other', 'USD')).toBe('USD')
  })

  it('checks the same things as the server', () => {
    expect(signupFormProblem(ok)).toBe('')
    expect(signupFormProblem({ ...ok, work_email: 'x' })).toBe('Enter a valid work email')
    expect(signupFormProblem({ ...ok, team_size: '9' })).toBe('Pick your team size')
    expect(signupFormProblem({ ...ok, phone: 'call me' })).toBe('Enter a valid phone or WhatsApp number')
  })

  it('confirmation text matches the brief and has no em dash', () => {
    expect(REQUEST_RECEIVED).toBe('Request received. Our team will review and email your workspace invite shortly.')
  })

  it('setup tokens and passwords', () => {
    expect(isSetupToken('f'.repeat(64))).toBe(true)
    expect(isSetupToken('xyz')).toBe(false)
    expect(passwordProblem('short1')).toMatch(/at least 10/)
    expect(passwordProblem('longpassword1', 'longpassword2')).toMatch(/do not match/)
    expect(passwordProblem('longpassword1', 'longpassword1')).toBe('')
  })
})
