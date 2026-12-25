// sitemap.xml for the public shop, built at build time from SHOP_PAGES.
// GitHub Pages serves each page from <path>/index.html, so the address that
// answers 200 ends in a slash (without it Pages answers 301). Only indexable
// pages are listed; noindex pages (search, bag, wishlist, order) never are.
import type { StaticPage } from './staticPages.ts'

export const SITE_ORIGIN = 'https://highmast.redreach.ae'

/** The address that answers 200 on GitHub Pages: origin + path + trailing slash. */
export function pageUrl(path: string, origin = SITE_ORIGIN): string {
  const clean = path.replace(/^\/+|\/+$/g, '')
  return clean ? `${origin}/${clean}/` : `${origin}/`
}

const escapeXml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

export function buildSitemap(pages: readonly StaticPage[], origin = SITE_ORIGIN): string {
  const urls = pages
    .filter((p) => p.index)
    .map((p) => `  <url><loc>${escapeXml(pageUrl(p.path, origin))}</loc></url>`)
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
}
