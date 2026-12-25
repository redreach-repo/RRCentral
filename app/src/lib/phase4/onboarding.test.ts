import { describe, expect, it } from 'vitest'
import { SETTINGS_MODULE_FLAGS } from '../../modules/registry'
import { INDUSTRY_PRESETS, presetFlags } from './presets'
import { INTEGRATION_CARDS, setupProgress, setupSteps, statusOf } from './onboarding'

describe('industry presets', () => {
  it('cover the five briefed industries and only name real module switches', () => {
    expect(INDUSTRY_PRESETS.map((p) => p.id)).toEqual(['trading', 'agency', 'apparel', 'services', 'group'])
    const known = new Set(SETTINGS_MODULE_FLAGS.map((r) => r.flag))
    for (const p of INDUSTRY_PRESETS) for (const f of p.off) expect(known.has(f), `${p.id}:${f}`).toBe(true)
  })

  it('never switch off the core (home, sales, documents, finance, clients)', () => {
    for (const p of INDUSTRY_PRESETS) {
      const flags = presetFlags(p.id)
      for (const core of ['overview', 'sales', 'documents', 'finance', 'clients']) expect(flags[core], `${p.id}:${core}`).toBe(true)
    }
  })

  it('give a full switch map, multi-division group has everything on', () => {
    const g = presetFlags('group')
    expect(Object.keys(g).sort()).toEqual(SETTINGS_MODULE_FLAGS.map((r) => r.flag).sort())
    expect(Object.values(g).every(Boolean)).toBe(true)
    expect(presetFlags('trading').marketing).toBe(false)
  })
})

describe('integrations hub and setup checklist', () => {
  it('has the six briefed integration areas and maps statuses safely', () => {
    const ids = INTEGRATION_CARDS.map((c) => c.id)
    for (const id of ['ai', 'whatsapp', 'telegram', 'tax', 'payments', 'webhooks']) expect(ids).toContain(id)
    const ai = INTEGRATION_CARDS[0]
    expect(statusOf(ai, { ai: 'connected' })).toBe('connected')
    expect(statusOf(ai, { ai: 'needs_attention' })).toBe('needs_attention')
    expect(statusOf(ai, { ai: 'weird' })).toBe('not_configured')
    expect(statusOf(ai, {})).toBe('not_configured')
  })

  it('counts required steps only and completes when they are done', () => {
    const fresh = setupSteps({ companyNamed: false, modulesChosen: false, teamMembers: 1, clients: 0, quotes: 0, aiConnected: false, chatConnected: false })
    expect(setupProgress(fresh)).toEqual({ done: 0, total: 5, complete: false })
    const done = setupSteps({ companyNamed: true, modulesChosen: true, teamMembers: 3, clients: 4, quotes: 1, aiConnected: false, chatConnected: false })
    expect(setupProgress(done).complete).toBe(true)
  })
})
