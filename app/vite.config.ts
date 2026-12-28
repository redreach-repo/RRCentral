import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stripeCheckoutPlugin } from './vite-plugin-stripe-checkout.ts'
import { SHOP_PAGES, type StaticPage } from './src/shop/staticPages.ts'
import { buildSitemap, pageUrl } from './src/shop/sitemap.ts'
import { LEGAL_PAGES } from './src/legal/legalContent.ts'
import { renderLegalHtml } from './src/legal/renderLegalHtml.ts'

const ORIGIN = 'https://highmast.redreach.ae'

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The app shell with one public page's own title, description and share tags. */
function shopHtml(shell: string, page: StaticPage): string {
  const title = escapeHtml(page.title)
  const description = escapeHtml(page.description)
  const url = pageUrl(page.path, ORIGIN)
  const image = `${ORIGIN}/site/share-1200x630.jpg`
  const tags = [
    page.index ? '' : '<meta name="robots" content="noindex" />',
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Tee Tribe" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ]
    .filter(Boolean)
    .join('\n    ')
  return shell
    .replace(/\s*<meta name="robots" content="noindex" \/>/, '')
    .replace(/<title>.*?<\/title>/s, () => `<title>${title}</title>`)
    .replace(/<meta\s+name="description"[^>]*>/s, () => `<meta name="description" content="${description}" />`)
    .replace('</head>', () => `    ${tags}\n  </head>`)
}

/**
 * GitHub Pages SPA helpers:
 * - 404.html so deep links refresh into the app
 * - directory index.html copies so /app and /login return HTTP 200
 *   (required for reliable PWA install / start_url on Chrome)
 * - apple-touch / favicon copies under those dirs so iOS probes that resolve
 *   relative to /app/ or /login/ still get the R-mark (not a monogram fallback)
 */
function spaFallback404(): Plugin {
  // CRM deep links that must HTTP 200 on hard refresh / bookmark (GitHub Pages).
  const spaDirs = [
    'app',
    'login',
    'reset-password',
    'crm',
    'follow-ups',
    'quotations',
    'invoices',
    'delivery-notes',
    'customer-files',
    'catalog',
    'inventory',
    'payments',
    'templates',
    'reports',
    'expenses',
    'vendors',
    'domains',
    'settings',
    'audit-log',
    'app-errors',
    'system-check',
    // Private links sent to clients; they should open with a 200 too.
    'portal',
    'accept',
    'sign',
    'share',
    'dropoff',
    'receipt',
    'samples',
    'field',
    'workspace-setup',
  ]
  const iosAssets = [
    'apple-touch-icon.png',
    'apple-touch-icon-precomposed.png',
    'apple-touch-icon-120x120.png',
    'apple-touch-icon-152x152.png',
    'apple-touch-icon-167x167.png',
    'apple-touch-icon-180x180.png',
    'favicon-32.png',
    'favicon-48.png',
  ]

  let outDir = join(process.cwd(), 'dist')
  return {
    name: 'spa-fallback-404',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const index = join(outDir, 'index.html')
      if (!existsSync(index)) return
      copyFileSync(index, join(outDir, '404.html'))
      for (const dir of spaDirs) {
        const destDir = join(outDir, dir)
        mkdirSync(destDir, { recursive: true })
        copyFileSync(index, join(destDir, 'index.html'))
        for (const asset of iosAssets) {
          const src = join(outDir, asset)
          if (existsSync(src)) copyFileSync(src, join(destDir, asset))
        }
      }
      const shell = readFileSync(index, 'utf8')
      // The staging copy stays noindex everywhere.
      const staging = process.env.VITE_APP_ENV === 'staging'
      for (const page of SHOP_PAGES) {
        const destDir = join(outDir, page.path)
        mkdirSync(destDir, { recursive: true })
        writeFileSync(join(destDir, 'index.html'), shopHtml(shell, staging ? { ...page, index: false } : page))
      }
      // Public legal pages (privacy, terms, data deletion): full text, no
      // JavaScript, no sign-in. <path>.html answers /privacy with 200 and
      // <path>/index.html answers /privacy/ with 200 on GitHub Pages.
      for (const legal of LEGAL_PAGES) {
        const html = renderLegalHtml(legal, ORIGIN)
        writeFileSync(join(outDir, `${legal.path}.html`), html)
        mkdirSync(join(outDir, legal.path), { recursive: true })
        writeFileSync(join(outDir, legal.path, 'index.html'), html)
      }
      // sitemap.xml from the same list: indexable pages only, addresses that answer 200
      // (trailing slash). The staging copy lists nothing.
      writeFileSync(join(outDir, 'sitemap.xml'), buildSitemap(staging ? [] : SHOP_PAGES, ORIGIN))
    },
  }
}

/**
 * Content Security Policy for the production build. GitHub Pages cannot send
 * HTTP headers, so it goes in a <meta> tag (frame-ancestors is not supported
 * there). Scripts may only come from our own origin — this blocks injected
 * <script> tags and inline event handlers. Dev mode is skipped because Vite's
 * HMR relies on inline scripts.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // Meta Embedded Signup SDK; Cloudflare Turnstile on the public contact form (lead-intake).
  "script-src 'self' https://connect.facebook.net https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  // Supabase (REST + realtime), Zoho, Stripe — runtime-configurable hosts, so https/wss only.
  "connect-src 'self' https: wss:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: data: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ')

/**
 * The CSP with a sha256 hash for each inline <script> in index.html (the
 * pre-paint colour mode script), so the browser runs it instead of blocking it.
 * Nothing else inline is allowed.
 */
export function cspWithInlineHashes(html: string, csp = CONTENT_SECURITY_POLICY): string {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((body) => body.trim())
    .map((body) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
  if (!hashes.length) return csp
  return csp.replace("script-src 'self'", `script-src 'self' ${hashes.join(' ')}`)
}

/**
 * HTTP security headers, for a host or CDN that reads a Netlify / Cloudflare
 * style `_headers` file. GitHub Pages (today's host) cannot send headers, so
 * there the CSP comes from the <meta> tag, X-Frame-Options is stood in for by
 * the frame guard script in index.html, and HSTS by "Enforce HTTPS". The file
 * is generated at build time so its CSP always matches the meta tag.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy':
    'accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()',
  // Popups we open (Stripe, Meta signup) keep working; nobody else gets a window handle.
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'X-Permitted-Cross-Domain-Policies': 'none',
}

/** The full `_headers` text for one built index.html (CSP with its inline hashes). */
export function headersFile(html: string): string {
  const csp = `${cspWithInlineHashes(html)}; frame-ancestors 'none'`
  const lines = Object.entries({ ...SECURITY_HEADERS, 'Content-Security-Policy': csp }).map(
    ([name, value]) => `  ${name}: ${value}`,
  )
  return [
    '# Generated by vite.config.ts (securityHeadersFile). Do not edit by hand.',
    '# Read by Netlify / Cloudflare Pages style hosts; GitHub Pages ignores it.',
    '/*',
    ...lines,
    '',
  ].join('\n')
}

function securityHeadersFile(): Plugin {
  let outDir = join(process.cwd(), 'dist')
  return {
    name: 'security-headers-file',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const index = join(outDir, 'index.html')
      if (!existsSync(index)) return
      writeFileSync(join(outDir, '_headers'), headersFile(readFileSync(index, 'utf8')))
    },
  }
}

function securityMetaTags(): Plugin {
  return {
    name: 'security-meta-tags',
    apply: 'build',
    transformIndexHtml(html) {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: cspWithInlineHashes(html) },
          injectTo: 'head-prepend',
        },
        {
          tag: 'meta',
          attrs: { name: 'referrer', content: 'strict-origin-when-cross-origin' },
          injectTo: 'head-prepend',
        },
        // Keep the staging copy out of search results.
        ...(process.env.VITE_APP_ENV === 'staging'
          ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head-prepend' as const }]
          : []),
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), securityMetaTags(), spaFallback404(), securityHeadersFile(), stripeCheckoutPlugin()],
  // VITE_BASE=/staging/ builds the staging copy (see docs/STAGING.md).
  base: process.env.VITE_BASE || '/',
  // Broader phone/Chrome support than Vite's default (keeps modern syntax out of very old engines).
  // React 19 still needs a relatively recent browser; this is not IE / Chrome 60 support.
  build: {
    target: ['es2020', 'chrome87', 'safari14', 'firefox78', 'edge88'],
  },
})
