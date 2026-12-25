import { SITE } from './verticals'

/**
 * Shop pages are prerendered folders on GitHub Pages (shop/c/all/index.html),
 * so their address that answers 200 ends in a slash. Same rule as sitemap.xml.
 */
export function canonicalUrl(path = '/') {
  const url = publicUrl(path)
  return /^\/?shop(\/|$)/.test(path) && !url.endsWith('/') ? `${url}/` : url
}

export function publicUrl(path = '/') {
  const origin = SITE.publicOrigin.replace(/\/$/, '')
  if (!path || path === '/') return `${origin}/`
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}

export type SeoInput = {
  title: string
  description: string
  path?: string
  image?: string
  jsonLd?: Record<string, unknown> | Record<string, unknown>[]
}

export const DEFAULT_OG_IMAGE = 'share-1200x630.jpg'
