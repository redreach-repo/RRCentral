import { describe, expect, it } from 'vitest'
import {
  applyBrandCssVars,
  brandAssetUrl,
  brandKitDraftProblem,
  brandKitToDraft,
  BRAND_PRESETS,
  coerceBrandKit,
  contrastRatio,
  densityScale,
  draftToBrandKitPatch,
  fontStack,
  isHexColor,
  normalizeBrandFonts,
  normalizeHexColor,
  REDREACH_DEFAULT_BRAND,
  resolveBrandKit,
} from './brandKit'

describe('brandKit', () => {
  it('seeds Red Reach brand colors and default fonts (System UI since the Apple-style overhaul)', () => {
    expect(REDREACH_DEFAULT_BRAND.primary_color).toBe('#CB292C')
    expect(REDREACH_DEFAULT_BRAND.logo_horizontal_path).toContain('redreach-middle-east-fze.png')
    expect(REDREACH_DEFAULT_BRAND.fonts).toEqual({
      heading: 'system',
      body: 'system',
      density: 'comfortable',
    })
  })

  it('resolves relative brand paths against base URL', () => {
    const url = brandAssetUrl('brand/redreach/mark/redreach-mark-square.jpg')
    expect(url).toContain('brand/redreach/mark/redreach-mark-square.jpg')
  })

  it('passes through absolute URLs', () => {
    expect(brandAssetUrl('https://cdn.example/logo.png')).toBe('https://cdn.example/logo.png')
  })
})

describe('hex helpers', () => {
  it('validates and normalizes', () => {
    expect(isHexColor('#abc')).toBe(true)
    expect(normalizeHexColor('#abc')).toBe('#AABBCC')
    expect(normalizeHexColor('nope')).toBeNull()
  })
})

describe('fonts + density', () => {
  it('normalizes empty / unknown fonts jsonb', () => {
    expect(normalizeBrandFonts({})).toEqual({
      heading: 'system',
      body: 'system',
      density: 'comfortable',
    })
    expect(normalizeBrandFonts({ heading: 'source_serif', body: 'nope', density: 'spacious' })).toEqual({
      heading: 'source_serif',
      body: 'system',
      density: 'spacious',
    })
  })

  it('maps font stacks and density scales', () => {
    expect(fontStack('source_serif')).toContain('Source Serif 4')
    expect(densityScale('compact')).toBe('0.88')
    expect(densityScale('spacious')).toBe('1.12')
  })

  it('applies CSS vars including fonts and density', () => {
    const props: Record<string, string> = {}
    const root = {
      style: {
        setProperty: (k: string, v: string) => {
          props[k] = v
        },
      },
      dataset: {} as Record<string, string>,
    }
    applyBrandCssVars(
      coerceBrandKit({
        ...REDREACH_DEFAULT_BRAND,
        fonts: { heading: 'source_serif', body: 'ibm_plex_sans', density: 'compact' },
      }),
      root as unknown as HTMLElement,
    )
    expect(props['--font-heading']).toContain('Source Serif 4')
    expect(props['--font-body']).toContain('IBM Plex Sans')
    expect(props['--rr-density']).toBe('0.88')
    expect(root.dataset.density).toBe('compact')
  })
})

describe('draft validation', () => {
  it('rejects bad colours', () => {
    const draft = brandKitToDraft(REDREACH_DEFAULT_BRAND)
    draft.primary_color = 'red'
    expect(brandKitDraftProblem(draft)).toMatch(/hex/)
  })

  it('builds a patch including fonts from a valid draft', () => {
    const draft = brandKitToDraft(REDREACH_DEFAULT_BRAND)
    draft.heading_font = 'source_serif'
    draft.density = 'spacious'
    const patch = draftToBrandKitPatch(draft)
    expect(patch.primary_color).toBe('#CB292C')
    expect(patch.fonts).toEqual({
      heading: 'source_serif',
      body: 'system',
      density: 'spacious',
    })
  })
})

describe('contrastRatio', () => {
  it('scores black on white highly', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeGreaterThan(20)
  })
})

describe('BRAND_PRESETS', () => {
  it('includes highmast_red with fonts', () => {
    const p = BRAND_PRESETS.find((x) => x.key === 'highmast_red')
    expect(p?.kit.fonts?.heading).toBe('dm_sans')
  })
})

describe('resolveBrandKit', () => {
  const companyId = 'company-1'
  const buId = 'bu-1'
  const companyKit = coerceBrandKit({
    ...REDREACH_DEFAULT_BRAND,
    company_id: companyId,
    business_unit_id: null,
    primary_color: '#111111',
  })
  const buKit = coerceBrandKit({
    ...REDREACH_DEFAULT_BRAND,
    company_id: companyId,
    business_unit_id: buId,
    primary_color: '#222222',
  })
  const tenantKit = coerceBrandKit({
    ...REDREACH_DEFAULT_BRAND,
    company_id: null,
    business_unit_id: null,
    primary_color: '#333333',
  })

  it('prefers BU kit, then company, then tenant', () => {
    expect(
      resolveBrandKit({ kits: [tenantKit, companyKit, buKit], companyId, businessUnitId: buId })
        .primary_color,
    ).toBe('#222222')
    expect(
      resolveBrandKit({ kits: [tenantKit, companyKit, buKit], companyId, businessUnitId: null })
        .primary_color,
    ).toBe('#111111')
    expect(
      resolveBrandKit({ kits: [tenantKit], companyId: 'missing', businessUnitId: null }).primary_color,
    ).toBe('#333333')
  })

  it('falls through when BU kit is missing', () => {
    expect(
      resolveBrandKit({ kits: [companyKit], companyId, businessUnitId: 'nope' }).primary_color,
    ).toBe('#111111')
  })
})
