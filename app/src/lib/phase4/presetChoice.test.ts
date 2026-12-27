import { describe, expect, it, vi } from 'vitest'
import { MODULE_FLAGS_KEY, SETTINGS_MODULE_FLAGS, isModuleFlagEnabled, parseModuleFlags, serializeModuleFlags, withModuleFlag } from '../../modules/registry'
import {
  INDUSTRY_PRESET_KEY,
  MANUAL_PRESET,
  modulesChosen,
  persistModuleChoice,
  presetFlags,
  presetValueToSave,
  savedPresetChoice,
  savedPresetId,
} from './presets'
import { setupSteps } from './onboarding'

/** Mirrors ModuleFlagsCard.save(): switches -> moduleFlags string. */
function flagsValueFor(enabled: Record<string, boolean>, settings: Record<string, string> = {}): string {
  let next = parseModuleFlags(settings)
  for (const row of SETTINGS_MODULE_FLAGS) next = withModuleFlag(next, row.flag, enabled[row.flag] !== false)
  return serializeModuleFlags(next)
}

function fakeStore(initial: Record<string, string> = {}, failKey?: string) {
  const settings: Record<string, string> = { ...initial }
  const updateSetting = vi.fn(async (key: string, value: string) => {
    if (key === failKey) throw new Error(`write ${key} denied`)
    settings[key] = value
  })
  return { settings, updateSetting }
}

describe('saving the Multi-division group preset', () => {
  it('stores empty moduleFlags, records the preset, completes the setup step and keeps every module on', async () => {
    const store = fakeStore()
    const flags = flagsValueFor(presetFlags('group'))
    expect(flags).toBe('')
    await persistModuleChoice(store.updateSetting, flags, presetValueToSave('group', store.settings))
    expect(store.settings[MODULE_FLAGS_KEY]).toBe('')
    expect(store.settings[INDUSTRY_PRESET_KEY]).toBe('group')
    expect(modulesChosen(store.settings)).toBe(true)
    expect(savedPresetId(store.settings)).toBe('group')
    const parsed = parseModuleFlags(store.settings)
    for (const row of SETTINGS_MODULE_FLAGS) expect(isModuleFlagEnabled(parsed, row.flag), row.flag).toBe(true)
    const steps = setupSteps({ companyNamed: true, modulesChosen: modulesChosen(store.settings), teamMembers: 1, clients: 0, quotes: 0, aiConnected: false, chatConnected: false })
    expect(steps.find((s) => s.id === 'modules')?.done).toBe(true)
  })

  it('lets a workspace that saved group before the fix complete the step by saving again', async () => {
    const store = fakeStore({ [MODULE_FLAGS_KEY]: '' })
    expect(modulesChosen(store.settings)).toBe(false)
    await persistModuleChoice(store.updateSetting, flagsValueFor(presetFlags('group'), store.settings), presetValueToSave('group', store.settings))
    expect(modulesChosen(store.settings)).toBe(true)
  })
})

describe('legacy moduleFlags values', () => {
  it('count as chosen when hidden modules are saved, without an industryPreset row', () => {
    expect(modulesChosen({ [MODULE_FLAGS_KEY]: '{"hr":false,"marketing":false}' })).toBe(true)
    expect(savedPresetChoice({ [MODULE_FLAGS_KEY]: '{"hr":false}' })).toBeNull()
  })

  it('do not count as chosen when empty or blank', () => {
    expect(modulesChosen({ [MODULE_FLAGS_KEY]: '' })).toBe(false)
    expect(modulesChosen({ [MODULE_FLAGS_KEY]: '   ' })).toBe(false)
  })
})

describe('fresh workspace with no saved choice', () => {
  it('leaves the step open and highlights no preset', () => {
    expect(modulesChosen({})).toBe(false)
    expect(savedPresetId({})).toBeNull()
    expect(savedPresetChoice({ [INDUSTRY_PRESET_KEY]: 'not-a-preset' })).toBeNull()
    expect(modulesChosen({ [INDUSTRY_PRESET_KEY]: 'not-a-preset' })).toBe(false)
  })
})

describe('manual choices and CSV import', () => {
  it('save manual when no preset was picked or saved', () => {
    expect(presetValueToSave(null, {})).toBe(MANUAL_PRESET)
    expect(presetValueToSave(null, { [INDUSTRY_PRESET_KEY]: MANUAL_PRESET })).toBe(MANUAL_PRESET)
    expect(modulesChosen({ [INDUSTRY_PRESET_KEY]: MANUAL_PRESET })).toBe(true)
    expect(savedPresetId({ [INDUSTRY_PRESET_KEY]: MANUAL_PRESET })).toBeNull()
  })

  it('keep an existing saved preset, and a newly picked preset wins', () => {
    expect(presetValueToSave(null, { [INDUSTRY_PRESET_KEY]: 'trading' })).toBe('trading')
    expect(presetValueToSave('agency', { [INDUSTRY_PRESET_KEY]: 'trading' })).toBe('agency')
  })
})

describe('persistModuleChoice failures', () => {
  it('throws when the moduleFlags write fails and skips the preset write', async () => {
    const store = fakeStore({}, MODULE_FLAGS_KEY)
    await expect(persistModuleChoice(store.updateSetting, '', 'group')).rejects.toThrow(/moduleFlags/)
    expect(store.settings[INDUSTRY_PRESET_KEY]).toBeUndefined()
  })

  it('throws when the industryPreset write fails', async () => {
    const store = fakeStore({}, INDUSTRY_PRESET_KEY)
    await expect(persistModuleChoice(store.updateSetting, '', 'group')).rejects.toThrow(/industryPreset/)
    expect(modulesChosen(store.settings)).toBe(false)
  })
})
