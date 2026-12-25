import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Contrast guard for the HighMast design tokens (WCAG 2.1 AA).
 *
 * Reads the real values from src/styles/tokens.css, so changing a token in
 * that file to something that drops below its required ratio fails CI.
 * Text needs 4.5:1. Icons, input borders, focus rings and button fills need 3:1.
 */

const TOKENS_CSS = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8')

type Theme = 'light' | 'dark'

/** Returns the hex tokens declared in the block whose selector contains `selector`. */
function readBlock(selector: string): Record<string, string> {
  const blocks = TOKENS_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)
  for (const [, sel, body] of blocks) {
    if (!sel.includes(selector) || sel.includes('@media')) continue
    const out: Record<string, string> = {}
    for (const [, name, value] of body.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-f]{3,6})\s*;/gi)) {
      out[name] = value.toLowerCase()
    }
    return out
  }
  throw new Error(`No token block for ${selector} in tokens.css`)
}

const TOKENS: Record<Theme, Record<string, string>> = {
  light: readBlock("[data-theme='light']"),
  dark: readBlock("[data-theme='dark']"),
}

function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const rgb = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrast(a: string, b: string): number {
  const L1 = luminance(a)
  const L2 = luminance(b)
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
}

const TEXT = 4.5
const NON_TEXT = 3

/** [foreground token, background token, minimum ratio, what it is for] */
type Pair = [string, string, number, string]

const BOTH: Pair[] = [
  ['text', 'bg', TEXT, 'body text'],
  ['text', 'surface', TEXT, 'text on panels'],
  ['text-muted', 'bg', TEXT, 'secondary text'],
  ['text-muted', 'surface', TEXT, 'secondary text on panels'],
  ['primary-text', 'bg', TEXT, 'links and small coloured text'],
  ['primary-text', 'surface', TEXT, 'links on panels'],
  ['accent-text', 'bg', TEXT, 'small orange text and icons'],
  ['accent-text', 'surface', TEXT, 'small orange text on panels'],
  ['on-primary', 'primary', TEXT, 'button label on a primary fill'],
  ['on-accent', 'accent', TEXT, 'text on an orange fill'],
  ['success', 'bg', TEXT, 'success message'],
  ['danger', 'bg', TEXT, 'error message'],
  ['warn', 'bg', TEXT, 'warning message'],
  ['info', 'bg', TEXT, 'info message'],
  ['success', 'surface', TEXT, 'success message on panels'],
  ['danger', 'surface', TEXT, 'error message on panels'],
  ['warn', 'surface', TEXT, 'warning message on panels'],
  ['info', 'surface', TEXT, 'info message on panels'],
  ['focus-ring', 'bg', NON_TEXT, 'keyboard focus ring'],
  ['focus-ring', 'surface', NON_TEXT, 'focus ring on panels'],
  ['primary', 'bg', NON_TEXT, 'primary button edge against the page'],
  // Visual Pass 1 surface ladder and text levels.
  ['text', 'surface-raised', TEXT, 'text on cards'],
  ['text', 'surface-sunken', TEXT, 'text in wells and search field'],
  ['text', 'surface-overlay', TEXT, 'text in menus, sheets and modals'],
  ['text-muted', 'surface-raised', TEXT, 'secondary text on cards'],
  ['text-muted', 'surface-sunken', TEXT, 'secondary text in wells'],
  ['text-muted', 'surface-overlay', TEXT, 'secondary text in sheets'],
  ['text-tertiary', 'bg', TEXT, 'tertiary text'],
  ['text-tertiary', 'surface', TEXT, 'tertiary text on panels'],
  ['text-tertiary', 'surface-raised', TEXT, 'tertiary text on cards'],
  ['text-tertiary', 'surface-sunken', TEXT, 'placeholders in wells'],
  ['text-tertiary', 'surface-overlay', TEXT, 'tertiary text in sheets'],
  ['primary-text', 'surface-raised', TEXT, 'links on cards'],
  ['primary-text', 'surface-overlay', TEXT, 'active phone tab and links in sheets'],
  ['success', 'surface-raised', TEXT, 'success figure on cards'],
  ['danger', 'surface-raised', TEXT, 'error figure on cards'],
  ['warn', 'surface-raised', TEXT, 'warning figure on cards'],
  ['info', 'surface-raised', TEXT, 'info figure on cards'],
  // Status pills: each family's text on its own fill.
  ['status-neutral-fg', 'status-neutral-bg', TEXT, 'neutral status pill'],
  ['status-info-fg', 'status-info-bg', TEXT, 'info status pill'],
  ['status-success-fg', 'status-success-bg', TEXT, 'success status pill'],
  ['status-warning-fg', 'status-warning-bg', TEXT, 'warning status pill'],
  ['status-danger-fg', 'status-danger-bg', TEXT, 'danger status pill'],
]

describe('HighMast tokens are read from tokens.css', () => {
  const needed = ['bg', 'surface', 'text', 'text-muted', 'primary', 'on-primary', 'primary-text', 'accent', 'accent-text', 'on-accent', 'focus-ring']
  for (const theme of ['light', 'dark'] as const) {
    it(`${theme} declares every brand token as a hex colour`, () => {
      for (const name of needed) expect(TOKENS[theme][name], `--${name} in ${theme}`).toMatch(/^#[0-9a-f]{3,6}$/)
    })
  }

  it('keeps the exact brand values from the brief', () => {
    expect(TOKENS.light).toMatchObject({
      bg: '#ffffff', surface: '#f7f4f1', text: '#1a1a1a', 'text-muted': '#6e6e6e', primary: '#cb292c',
      'on-primary': '#ffffff', 'primary-text': '#cb292c', accent: '#e8872a', 'accent-text': '#a9540a',
      'on-accent': '#1a1a1a', 'focus-ring': '#cb292c',
    })
    expect(TOKENS.dark).toMatchObject({
      bg: '#141414', surface: '#1a1a1a', text: '#f7f4f1', 'text-muted': '#b8b2ac', primary: '#cb292c',
      'on-primary': '#ffffff', 'primary-text': '#f0654a', accent: '#e8872a', 'accent-text': '#e8872a',
      'on-accent': '#1a1a1a', 'focus-ring': '#e8872a',
    })
  })
})

describe('HighMast token contrast (WCAG 2.1 AA)', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const [fg, bg, min, use] of BOTH) {
      it(`${theme}: --${fg} on --${bg} is at least ${min}:1 (${use})`, () => {
        const a = TOKENS[theme][fg]
        const b = TOKENS[theme][bg]
        expect(a, `--${fg} missing in ${theme}`).toBeTruthy()
        expect(b, `--${bg} missing in ${theme}`).toBeTruthy()
        expect(contrast(a, b)).toBeGreaterThanOrEqual(min)
      })
    }
  }

  it('brand red is never the small text token on dark', () => {
    // #CB292C on #141414 is about 3.4:1, so dark mode must lift --primary-text.
    expect(TOKENS.dark['primary-text']).not.toBe('#cb292c')
    expect(contrast(TOKENS.dark['primary-text'], TOKENS.dark.bg)).toBeGreaterThanOrEqual(TEXT)
  })

  it('brand orange is never the text, icon or focus token on light', () => {
    expect(TOKENS.light['accent-text']).not.toBe('#e8872a')
    expect(TOKENS.light['focus-ring']).not.toBe('#e8872a')
  })

  it('status colours are separate from the brand colours', () => {
    for (const theme of ['light', 'dark'] as const) {
      const brand = new Set([TOKENS[theme].primary, TOKENS[theme]['primary-text'], TOKENS[theme].accent, TOKENS[theme]['accent-text']])
      for (const s of ['success', 'danger', 'warn', 'info']) expect(brand.has(TOKENS[theme][s]), `${theme} --${s}`).toBe(false)
    }
  })

  it('every status family exists in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const family of ['neutral', 'info', 'success', 'warning', 'danger']) {
        expect(TOKENS[theme][`status-${family}-fg`], `${theme} --status-${family}-fg`).toMatch(/^#[0-9a-f]{6}$/)
        expect(TOKENS[theme][`status-${family}-bg`], `${theme} --status-${family}-bg`).toMatch(/^#[0-9a-f]{6}$/)
      }
    }
  })
})
