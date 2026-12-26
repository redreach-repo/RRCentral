import { describe, expect, it } from 'vitest'
import { CONTENT_SECURITY_POLICY, cspWithInlineHashes } from '../../vite.config'

const directive = (csp: string, name: string) =>
  csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? ''

describe('CONTENT_SECURITY_POLICY', () => {
  it('lets scripts load only from our origin and Meta Embedded Signup SDK', () => {
    expect(directive(CONTENT_SECURITY_POLICY, 'script-src')).toBe(
      "script-src 'self' https://connect.facebook.net",
    )
  })

  it('keeps the Meta host when inline script hashes are added', () => {
    const csp = cspWithInlineHashes('<script>document.documentElement.dataset.x = "1"</script>')
    const scriptSrc = directive(csp, 'script-src')
    expect(scriptSrc).toMatch(/^script-src 'self' 'sha256-[A-Za-z0-9+/=]+' https:\/\/connect\.facebook\.net$/)
  })
})
