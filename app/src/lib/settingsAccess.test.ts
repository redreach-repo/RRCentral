import { describe, expect, it } from 'vitest'
import { settingsAccess, type SettingsAccessInput } from './settingsAccess'

const signedIn: SettingsAccessInput = {
  cloud: true,
  authLoading: false,
  userId: 'u1',
  member: true,
  role: 'admin',
  assuranceLevel: 'aal2',
  viewAs: false,
  renderLogin: false,
}

describe('settingsAccess (app_settings is never read before sign in or two step)', () => {
  it('waits while auth is still loading (the login page first paint)', () => {
    expect(settingsAccess({ ...signedIn, authLoading: true, userId: null })).toBe('wait')
  })

  it('skips when nobody is signed in, so the anon key never asks for app_settings', () => {
    expect(settingsAccess({ ...signedIn, userId: null, member: false, assuranceLevel: null })).toBe('skip')
  })

  it('waits after the password until the 6 digit code is entered (aal1) for two step roles', () => {
    for (const role of ['admin', 'manager', 'sales'] as const) {
      expect(settingsAccess({ ...signedIn, role, assuranceLevel: 'aal1' })).toBe('wait')
      expect(settingsAccess({ ...signedIn, role, assuranceLevel: null })).toBe('wait')
    }
  })

  it('reads once two step is done', () => {
    expect(settingsAccess(signedIn)).toBe('read')
  })

  it('reads at aal1 for roles that do not need two step', () => {
    expect(settingsAccess({ ...signedIn, role: 'staff', assuranceLevel: 'aal1' })).toBe('read')
    expect(settingsAccess({ ...signedIn, role: 'viewer', assuranceLevel: 'aal1' })).toBe('read')
  })

  it('skips for a signed in account that is not an active member', () => {
    expect(settingsAccess({ ...signedIn, member: false })).toBe('skip')
  })

  it('reads in an admin View as session (the admin already passed two step)', () => {
    expect(settingsAccess({ ...signedIn, role: 'sales', assuranceLevel: 'aal1', viewAs: true })).toBe('read')
  })

  it('reads for the PDF render login, which needs the letterhead settings', () => {
    expect(settingsAccess({ ...signedIn, member: false, assuranceLevel: 'aal1', renderLogin: true })).toBe('read')
  })

  it('always reads in local mode (no database lock there)', () => {
    expect(settingsAccess({ ...signedIn, cloud: false, userId: null, authLoading: true })).toBe('read')
  })
})
