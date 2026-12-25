import { describe, expect, it } from 'vitest'
import { buildSitemap, pageUrl } from './sitemap'
import { SHOP_PAGES } from './staticPages'
import { canonicalUrl } from '../site/data/seo'

describe('shop sitemap.xml', () => {
  const xml = buildSitemap(SHOP_PAGES)
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])

  it('lists every indexable shop page with a trailing slash (the address that answers 200)', () => {
    const expected = SHOP_PAGES.filter((p) => p.index).map((p) => `https://highmast.redreach.ae/${p.path}/`)
    expect(locs).toEqual(expected)
    expect(locs.length).toBeGreaterThan(5)
    expect(locs.every((l) => l.endsWith('/'))).toBe(true)
  })

  it('never lists noindex pages', () => {
    for (const p of SHOP_PAGES.filter((x) => !x.index)) expect(locs).not.toContain(pageUrl(p.path))
    expect(xml).not.toMatch(/shop\/(cart|search|wishlist|order)/)
  })

  it('lists nothing for the staging build', () => {
    expect(buildSitemap([])).not.toContain('<url>')
  })

  it('matches the canonical link the shop pages set at run time', () => {
    expect(canonicalUrl('/shop/c/all')).toBe('https://highmast.redreach.ae/shop/c/all/')
    expect(canonicalUrl('/shop')).toBe('https://highmast.redreach.ae/shop/')
    expect(canonicalUrl('/marketing')).toBe('https://highmast.redreach.ae/marketing')
  })
})
