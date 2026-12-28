import { describe, expect, it, vi } from 'vitest'
import {
  LEAD_RATE_LIMITS,
  TURNSTILE_VERIFY_URL,
  captchaConfig,
  checkLeadLimits,
  senderIp,
  turnstileProblem,
  type RateLimitHit,
} from './leadIntake'

const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null })

/** An in-memory rr_rate_limit_hit: one counter per key, like a single window. */
function buckets() {
  const counts = new Map<string, number>()
  const hit: RateLimitHit = async (key, limit) => {
    const n = (counts.get(key) || 0) + 1
    counts.set(key, n)
    return n <= limit
  }
  return { hit, counts }
}

describe('senderIp', () => {
  it('prefers cf-connecting-ip', () => {
    expect(senderIp(headers({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }))).toBe('203.0.113.9')
  })
  it('ignores a spoofed first X-Forwarded-For entry and uses the one the proxy appended', () => {
    expect(senderIp(headers({ 'x-forwarded-for': 'spoofed, 198.51.100.7' }))).toBe('198.51.100.7')
  })
  it('is empty with no headers', () => {
    expect(senderIp(headers({}))).toBe('')
  })
})

describe('checkLeadLimits (per sender, then global breaker)', () => {
  it('lets a sender send its allowance, then refuses only that sender', async () => {
    const { hit } = buckets()
    for (let i = 0; i < LEAD_RATE_LIMITS.perSenderPer10Min; i++) expect(await checkLeadLimits(hit, 'lead', 'a')).toBe('ok')
    expect(await checkLeadLimits(hit, 'lead', 'a')).toBe('sender')
    expect(await checkLeadLimits(hit, 'lead', 'b')).toBe('ok')
  })

  it('one flooding sender never trips the global breaker for everyone', async () => {
    const { hit, counts } = buckets()
    for (let i = 0; i < 500; i++) await checkLeadLimits(hit, 'lead', 'flood')
    expect(counts.get('lead-intake:lead:all')).toBe(LEAD_RATE_LIMITS.perSenderPer10Min)
    expect(await checkLeadLimits(hit, 'lead', 'real-visitor')).toBe('ok')
  })

  it('trips the global breaker when many senders arrive in a minute', async () => {
    const { hit } = buckets()
    for (let i = 0; i < LEAD_RATE_LIMITS.perMinute; i++) expect(await checkLeadLimits(hit, 'lead', `s${i}`)).toBe('ok')
    expect(await checkLeadLimits(hit, 'lead', 'one-more')).toBe('global')
  })

  it('keeps WhatsApp clicks in their own buckets', async () => {
    const { hit } = buckets()
    for (let i = 0; i < LEAD_RATE_LIMITS.clicksPerMinute + 10; i++) await checkLeadLimits(hit, 'click', `c${i}`)
    expect(await checkLeadLimits(hit, 'click', 'x')).toBe('global')
    expect(await checkLeadLimits(hit, 'lead', 'x')).toBe('ok')
  })

  it('uses the ten minute and one minute windows', async () => {
    const hit = vi.fn<RateLimitHit>(async () => true)
    await checkLeadLimits(hit, 'lead', 'h')
    expect(hit).toHaveBeenNthCalledWith(1, 'lead-intake:lead:sender:h', LEAD_RATE_LIMITS.perSenderPer10Min, 600)
    expect(hit).toHaveBeenNthCalledWith(2, 'lead-intake:lead:all', LEAD_RATE_LIMITS.perMinute, 60)
  })
})

describe('captchaConfig', () => {
  const env = (vals: Record<string, string>) => (k: string) => vals[k]
  it('is misconfigured (refuse) when nothing is set, so there is no silent bypass', () => {
    expect(captchaConfig(env({})).mode).toBe('misconfigured')
  })
  it('is misconfigured when Turnstile lacks a key', () => {
    expect(captchaConfig(env({ LEAD_CAPTCHA_PROVIDER: 'turnstile', LEAD_CAPTCHA_SITE_KEY: 'k' })).mode).toBe('misconfigured')
    expect(captchaConfig(env({ LEAD_CAPTCHA_PROVIDER: 'turnstile', LEAD_CAPTCHA_SECRET: 's' })).mode).toBe('misconfigured')
  })
  it('is misconfigured for an unknown provider', () => {
    expect(captchaConfig(env({ LEAD_CAPTCHA_PROVIDER: 'recaptcha' })).mode).toBe('misconfigured')
  })
  it('is Turnstile with both keys', () => {
    expect(captchaConfig(env({ LEAD_CAPTCHA_PROVIDER: 'Turnstile', LEAD_CAPTCHA_SITE_KEY: 'k', LEAD_CAPTCHA_SECRET: 's' }))).toEqual({
      mode: 'turnstile',
      siteKey: 'k',
      secret: 's',
    })
  })
  it('is off only when set to none on purpose', () => {
    expect(captchaConfig(env({ LEAD_CAPTCHA_PROVIDER: 'none' })).mode).toBe('none')
  })
})

describe('turnstileProblem (mocked Cloudflare siteverify)', () => {
  const answer = (ok: boolean, body: unknown) => vi.fn(async () => ({ ok, json: async () => body }))

  it('passes a token Cloudflare accepts, sending secret, token and IP', async () => {
    const f = answer(true, { success: true })
    expect(await turnstileProblem('tok', 'sec', '203.0.113.9', f)).toBeNull()
    const [url, init] = f.mock.calls[0] as unknown as [string, { body: URLSearchParams; method: string }]
    expect(url).toBe(TURNSTILE_VERIFY_URL)
    expect(init.method).toBe('POST')
    expect(init.body.get('secret')).toBe('sec')
    expect(init.body.get('response')).toBe('tok')
    expect(init.body.get('remoteip')).toBe('203.0.113.9')
  })
  it('refuses a missing token without calling Cloudflare', async () => {
    const f = answer(true, { success: true })
    expect(await turnstileProblem('', 'sec', '', f)).toMatch(/Complete the check/)
    expect(f).not.toHaveBeenCalled()
  })
  it('refuses an over-long token', async () => {
    expect(await turnstileProblem('x'.repeat(2049), 'sec', '', answer(true, { success: true }))).toMatch(/not valid/)
  })
  it('refuses a token Cloudflare rejects', async () => {
    expect(await turnstileProblem('tok', 'sec', '', answer(true, { success: false, 'error-codes': ['invalid-input-response'] }))).toMatch(/not valid/)
  })
  it('fails closed on an HTTP error, an odd answer or a network error', async () => {
    expect(await turnstileProblem('tok', 'sec', '', answer(false, {}))).toMatch(/could not be verified/)
    expect(await turnstileProblem('tok', 'sec', '', answer(true, { success: 'true' }))).toMatch(/not valid/)
    const boom = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(await turnstileProblem('tok', 'sec', '', boom)).toMatch(/could not be verified/)
  })
})
