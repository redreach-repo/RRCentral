import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

describe('installable PWA (Phase 4A)', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'))

  it('is a standalone HighMast app in brand red', () => {
    expect(manifest.name).toBe('HighMast')
    expect(manifest.theme_color).toBe('#CB292C')
    expect(manifest.display).toBe('standalone')
    expect(manifest.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true)
  })

  it('offers phone shortcuts that stay inside the app', () => {
    expect(manifest.shortcuts.length).toBeGreaterThanOrEqual(3)
    for (const s of manifest.shortcuts) expect(s.url.startsWith('/')).toBe(true)
  })

  it('has the iOS install tags and safe-area viewport', () => {
    const html = read('index.html')
    expect(html).toContain('viewport-fit=cover')
    expect(html).toContain('apple-mobile-web-app-capable')
    expect(html).toContain('rel="apple-touch-icon"')
    expect(html).toContain('rel="manifest"')
  })

  it('is ready to wrap in a native shell (Capacitor) later', () => {
    expect(manifest.id).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.start_url.startsWith('/')).toBe(true)
    expect(manifest.prefer_related_applications).toBe(false)
    expect(manifest.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === '192x192' && i.purpose === 'maskable')).toBe(true)
    const html = read('index.html')
    // No zoom lock: people can still pinch to zoom (accessibility).
    expect(html).not.toMatch(/maximum-scale|user-scalable=no/)
  })

  it('never caches API or Supabase responses in the service worker', () => {
    const sw = read('public/sw.js')
    expect(sw).toContain("if (url.origin !== self.location.origin) return")
    expect(sw).toContain("if (request.method !== 'GET') return")
    expect(sw).not.toMatch(/supabase|\/functions\/v1|\/rest\/v1/)
  })
})
