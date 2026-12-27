// Standalone HTML for a public legal page, written at build time to
// dist/<path>.html and dist/<path>/index.html so GitHub Pages answers
// /privacy and /privacy/ with HTTP 200 and the full text, with no JavaScript
// and no sign-in. Pure module so vite.config.ts can import it.
import {
  LEGAL_COMPANY,
  LEGAL_PAGES,
  LEGAL_UPDATED,
  type LegalBlock,
  type LegalInline,
  type LegalPage,
} from './legalContent.ts'

export const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Only our own paths, https and mailto links are written as links. */
export function safeHref(href: string): string | null {
  if (href.startsWith('/') && !href.startsWith('//')) return href
  if (/^https:\/\//i.test(href) || /^mailto:/i.test(href)) return href
  return null
}

function inline(parts: LegalInline[]): string {
  return parts
    .map((part) => {
      if (typeof part === 'string') return escapeHtml(part)
      const href = safeHref(part.href)
      if (!href) return escapeHtml(part.text)
      const external = /^https:\/\//i.test(href) && !href.startsWith(LEGAL_COMPANY.site)
      const rel = external ? ' rel="noopener noreferrer"' : ''
      return `<a href="${escapeHtml(href)}"${rel}>${escapeHtml(part.text)}</a>`
    })
    .join('')
}

function block(b: LegalBlock): string {
  if (b.kind === 'p') return `<p>${inline(b.content)}</p>`
  const tag = b.kind
  return `<${tag}>${b.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`
}

const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/^\d+\.\s*/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const STYLE = `
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--muted:#5f5f63;--line:#e3e3e6;--accent:#b8232a}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--muted:#a1a1a6;--line:#2c2c2e;--accent:#ff6b6f}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
a{color:var(--accent);text-underline-offset:2px}
a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.skip{position:absolute;left:-9999px}.skip:focus{left:16px;top:16px;background:var(--card);padding:8px 12px;border-radius:8px;z-index:1}
header,footer,main{max-width:780px;margin:0 auto;padding:0 20px}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:24px;padding-bottom:8px;flex-wrap:wrap}
.brand{font-weight:700;font-size:20px;color:var(--text);text-decoration:none;letter-spacing:-.01em}
.brand span{font-weight:500;font-size:14px;color:var(--muted);margin-left:6px}
nav ul{list-style:none;display:flex;flex-wrap:wrap;gap:4px 16px;margin:0;padding:0;font-size:14px}
nav a{display:inline-block;padding:10px 0;min-height:44px;line-height:24px}
nav a[aria-current="page"]{color:var(--text);font-weight:600;text-decoration:none}
article{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:32px 28px;margin:16px 0 24px}
h1{font-size:32px;line-height:1.15;letter-spacing:-.02em;margin:0 0 8px}
h2{font-size:20px;line-height:1.3;margin:32px 0 8px}
.updated{color:var(--muted);font-size:14px;margin:0 0 24px}
ul,ol{padding-left:22px}li{margin:4px 0}
footer{color:var(--muted);font-size:13px;padding-bottom:32px}
footer p{margin:4px 0}
@media (max-width:640px){article{padding:24px 18px;border-radius:16px}h1{font-size:26px}}
@media print{body{background:#fff;color:#000}nav,.skip{display:none}article{border:0;padding:0}}
`

/** The nav and footer links shared by all legal pages. */
export function legalNav(current?: string): string {
  const links = [
    ...LEGAL_PAGES.map((pg) => ({ href: `/${pg.path}`, label: pg.label, path: pg.path })),
    { href: '/login', label: 'Sign in', path: 'login' },
  ]
  return `<ul>${links
    .map(
      (l) =>
        `<li><a href="${l.href}"${l.path === current ? ' aria-current="page"' : ''}>${escapeHtml(l.label)}</a></li>`,
    )
    .join('')}</ul>`
}

export function renderLegalHtml(page: LegalPage, origin = LEGAL_COMPANY.site): string {
  const C = LEGAL_COMPANY
  const url = `${origin}/${page.path}`
  const body = [
    ...page.intro.map((parts) => `<p>${inline(parts)}</p>`),
    ...page.sections.map(
      (s) => `<section aria-labelledby="${slug(s.heading)}"><h2 id="${slug(s.heading)}">${escapeHtml(s.heading)}</h2>${s.blocks.map(block).join('')}</section>`,
    ),
  ].join('\n')
  const h1 = page.title.replace(/\s*\|.*$/, '')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<link rel="canonical" href="${escapeHtml(url)}" />
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="${escapeHtml(C.product)}" />
<meta property="og:title" content="${escapeHtml(page.title)}" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:url" content="${escapeHtml(url)}" />
<style>${STYLE.trim()}</style>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header>
<a class="brand" href="/login">${escapeHtml(C.product)}<span>by Red Reach</span></a>
<nav aria-label="Legal">${legalNav(page.path)}</nav>
</header>
<main id="content">
<article>
<h1>${escapeHtml(h1)}</h1>
<p class="updated">Last updated: ${escapeHtml(LEGAL_UPDATED)}</p>
${body}
</article>
</main>
<footer>
<p>&copy; ${new Date().getFullYear()} ${escapeHtml(C.name)}. ${escapeHtml(C.address)}.</p>
<p><a href="mailto:${escapeHtml(C.email)}">${escapeHtml(C.email)}</a></p>
</footer>
</body>
</html>
`
}
