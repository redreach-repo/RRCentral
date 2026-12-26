import { describe, expect, it } from 'vitest'
import { PHONE_TABS, QUICK_ACTIONS, inputModeFor, phoneTabsFor, quickActionsFor, viewportFor } from './mobileShell'

describe('phone shell', () => {
  it('has Home, Sales Desk, Approvals and My Space before More', () => {
    expect(PHONE_TABS.map((t) => t.label)).toEqual(['Home', 'Sales Desk', 'Approvals', 'My Space'])
  })

  it('drops tabs the person cannot open but always keeps Home', () => {
    const tabs = phoneTabsFor((to) => to === '/my-space')
    expect(tabs.map((t) => t.id)).toEqual(['home', 'my-space'])
  })

  it('maps widths to the brief breakpoints', () => {
    expect(viewportFor(375)).toBe('phone')
    expect(viewportFor(430)).toBe('phone')
    expect(viewportFor(768)).toBe('tablet')
    expect(viewportFor(1023)).toBe('tablet')
    expect(viewportFor(1024)).toBe('desktop')
  })
})

describe('quick actions', () => {
  const all = () => true
  it('gives staff their own actions only', () => {
    const ids = quickActionsFor('staff', all).map((a) => a.id)
    expect(ids).toEqual(['expense', 'timesheet', 'leave', 'ask-ai'])
  })
  it('gives sales every action', () => {
    expect(quickActionsFor('sales', all)).toHaveLength(QUICK_ACTIONS.length)
  })
  it('gives viewers only Ask AI', () => {
    expect(quickActionsFor('viewer', all).map((a) => a.id)).toEqual(['ask-ai'])
  })
  it('hides actions whose page is blocked', () => {
    const ids = quickActionsFor('sales', (to) => to !== '/quotations').map((a) => a.id)
    expect(ids).not.toContain('quote')
  })
})

describe('input modes', () => {
  it('picks the right phone keyboard', () => {
    expect(inputModeFor('number', 'qty')).toBe('decimal')
    expect(inputModeFor('text', 'unit_price')).toBe('decimal')
    expect(inputModeFor('tel')).toBe('tel')
    expect(inputModeFor('text', 'contact_phone')).toBe('tel')
    expect(inputModeFor('email')).toBe('email')
    expect(inputModeFor('text', 'notes')).toBeNull()
  })
})
