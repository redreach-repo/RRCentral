/**
 * Phase 4E: industry presets for Settings > Modules. A preset only pre-ticks the
 * module switches; nothing is saved until the admin presses Save, and every
 * module can be switched back on at any time (nothing is removed).
 */
import { SETTINGS_MODULE_FLAGS } from '../../modules/registry'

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
