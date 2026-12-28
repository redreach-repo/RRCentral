import { describe, expect, it } from 'vitest'
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS, cspWithInlineHashes, headersFile } from '../../vite.config'

const directive = (csp: string, name: string) =>
  csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? ''

describe('CONTENT_SECURITY_POLICY', () => {
  it('lets scripts load only from our origin, Meta Embedded Signup SDK and Cloudflare Turnstile', () => {
    expect(directive(CONTENT_SECURITY_POLICY, 'script-src')).toBe(
      "script-src 'self' https://connect.facebook.net https://challenges.cloudflare.com",
    )
  })

  it('keeps the Meta host when inline script hashes are added', () => {
    const csp = cspWithInlineHashes('<script>document.documentElement.dataset.x = "1"</script>')
    const scriptSrc = directive(csp, 'script-src')
    expect(scriptSrc).toMatch(/^script-src 'self' 'sha256-[A-Za-z0-9+/=]+' https:\/\/connect\.facebook\.net https:\/\/challenges\.cloudflare\.com$/)
  })
})

describe('generated _headers file (Phase 1A security headers)', () => {
  const html = '<html><head><script>document.documentElement.dataset.x = "1"</script></head></html>'
  const file = headersFile(html)

  it('sends every strict header for all paths', () => {
    expect(file).toContain('/*\n')
    expect(file).toMatch(/Strict-Transport-Security: max-age=\d{8,}; includeSubDomains/)
    expect(file).toContain('X-Frame-Options: DENY')
    expect(file).toContain('X-Content-Type-Options: nosniff')
    expect(file).toContain('Referrer-Policy: strict-origin-when-cross-origin')
    expect(file).toMatch(/Permissions-Policy: .*camera=\(\).*geolocation=\(\).*microphone=\(\)/)
    expect(Object.keys(SECURITY_HEADERS)).toContain('Cross-Origin-Opener-Policy')
  })

  it('uses the same CSP as the meta tag, plus frame-ancestors none', () => {
    const line = file.split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:')) ?? ''
    expect(line).toContain(cspWithInlineHashes(html))
    expect(line.trim().endsWith("frame-ancestors 'none'")).toBe(true)
    expect(line).toMatch(/'sha256-[A-Za-z0-9+/=]+'/)
  })
})

describe('index.html frame guard', () => {
  it('blanks the page when another site frames it', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8')
    expect(html).toContain('window.top === window.self')
    expect(html).toContain("document.documentElement.style.display = 'none'")
    // The guard is the first script, so it runs before anything else paints.
    expect(html.indexOf('Clickjacking guard')).toBeLessThan(html.indexOf('Apply colour mode'))
  })
})
