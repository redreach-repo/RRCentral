/**
 * Phase 4E: industry presets for Settings > Modules. A preset only pre-ticks the
 * module switches; nothing is saved until the admin presses Save, and every
 * module can be switched back on at any time (nothing is removed).
 */
import { MODULE_FLAGS_KEY, SETTINGS_MODULE_FLAGS } from '../../modules/registry'

export type PresetId = 'trading' | 'agency' | 'apparel' | 'services' | 'group'

export type IndustryPreset = { id: PresetId; label: string; description: string; off: string[] }

/** Modules each preset switches OFF. Everything not listed stays on. */
export const INDUSTRY_PRESETS: IndustryPreset[] = [
  {
    id: 'trading',
    label: 'Trading and supply',
    description: 'Quotes, POs, delivery notes, stock and buying, invoices and payments.',
    off: ['delivery', 'marketing', 'saasBilling', 'industryPacks'],
  },
  {
    id: 'agency',
    label: 'Agency or consulting',
    description: 'Pipeline, proposals, agreements, projects and retainers.',
    off: ['ops', 'saasBilling', 'industryPacks'],
  },
  {
    id: 'apparel',
    label: 'Apparel and uniforms',
    description: 'Catalogue, sizes per client, stock, client POs and deliveries.',
    off: ['marketing', 'saasBilling', 'industryPacks'],
  },
  {
    id: 'services',
    label: 'Services and AMC',
    description: 'Service contracts, obligations, support tickets, month-end invoices.',
    off: ['marketing', 'saasBilling', 'industryPacks'],
  },
  {
    id: 'group',
    label: 'Multi-division group',
    description: 'Everything on, for groups with several divisions or companies.',
    off: [],
  },
]

/** The switch states a preset suggests, for every module on the Settings > Modules card. */
export function presetFlags(id: PresetId): Record<string, boolean> {
  const preset = INDUSTRY_PRESETS.find((p) => p.id === id)
  const off = new Set(preset?.off || [])
  return Object.fromEntries(SETTINGS_MODULE_FLAGS.map((row) => [row.flag, !off.has(row.flag)]))
}

/**
 * app_settings key that records which industry preset the admin saved, or
 * MANUAL_PRESET when they saved their own module switches. Kept apart from
 * moduleFlags because a preset that hides nothing (Multi-division group) saves
 * an empty moduleFlags string, which looks the same as "never chosen".
 */
export const INDUSTRY_PRESET_KEY = 'industryPreset'
export const MANUAL_PRESET = 'manual'

export type SavedPresetChoice = PresetId | typeof MANUAL_PRESET

export function isPresetId(value: unknown): value is PresetId {
  return typeof value === 'string' && INDUSTRY_PRESETS.some((p) => p.id === value)
}

/** The saved choice: a preset id, 'manual', or null when nothing usable is saved. */
export function savedPresetChoice(settings: Record<string, string | undefined> = {}): SavedPresetChoice | null {
  const raw = String(settings[INDUSTRY_PRESET_KEY] || '').trim()
  if (isPresetId(raw)) return raw
  if (raw === MANUAL_PRESET) return MANUAL_PRESET
  return null
}

/** The saved preset id, for highlighting its button (null for manual or none). */
export function savedPresetId(settings: Record<string, string | undefined> = {}): PresetId | null {
  const choice = savedPresetChoice(settings)
  return choice && choice !== MANUAL_PRESET ? choice : null
}

/**
 * What to write to industryPreset on Save or CSV import. A preset picked in this
 * session wins; otherwise keep a preset that is already saved; otherwise 'manual'.
 */
export function presetValueToSave(selected: PresetId | null, settings: Record<string, string | undefined> = {}): SavedPresetChoice {
  if (selected) return selected
  return savedPresetId(settings) ?? MANUAL_PRESET
}

/**
 * Setup checklist: the modules step is done once a preset (or manual choice) is
 * saved, or when older workspaces already saved hidden modules in moduleFlags.
 */
export function modulesChosen(settings: Record<string, string | undefined> = {}): boolean {
  return savedPresetChoice(settings) !== null || Boolean(String(settings[MODULE_FLAGS_KEY] || '').trim())
}

/**
 * Write the module switches and the preset choice. Throws if either write fails,
 * so the caller shows an error instead of a success toast.
 */
export async function persistModuleChoice(
  updateSetting: (key: string, value: string) => Promise<void>,
  moduleFlagsValue: string,
  presetValue: SavedPresetChoice,
): Promise<void> {
  await updateSetting(MODULE_FLAGS_KEY, moduleFlagsValue)
  await updateSetting(INDUSTRY_PRESET_KEY, presetValue)
}
