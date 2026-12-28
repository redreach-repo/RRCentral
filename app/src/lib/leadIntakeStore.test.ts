import { afterEach, describe, expect, it, vi } from 'vitest'

const { insert, from, state } = vi.hoisted(() => {
  const insert = vi.fn(async () => ({ error: null }))
  const from = vi.fn(() => ({ insert, update: () => ({ eq: async () => ({ error: null }) }) }))
  return { insert, from, state: { supabaseOn: true } }
})

vi.mock('./supabaseConfig', () => ({
  isSupabaseConfigured: () => state.supabaseOn,
  getSupabaseRuntimeConfig: () => ({ url: 'https://example.supabase.co', anonKey: 'anon-key' }),
  getSupabaseClient: () => ({ from }),
}))
vi.mock('./db', () => ({ db: { from }, isSupabaseConfigured: () => state.supabaseOn }))

import { parseFormSetup, submitPublicEnquiry } from './leadIntakeStore'

const FORM = { name: 'Visitor', email: 'v@example.com', phone: '', vertical: '', message: 'Hello' }
const EXTRA = { honeypot: '', formToken: 'tok', captchaToken: 'cap', href: 'https://highmast.redreach.ae/contact?utm_source=g' }

afterEach(() => {
  vi.unstubAllGlobals()
  insert.mockClear()
  from.mockClear()
  state.supabaseOn = true
})

describe('submitPublicEnquiry', () => {
  it('posts to lead-intake with the form and CAPTCHA tokens', async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await submitPublicEnquiry(FORM, EXTRA)).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://example.supabase.co/functions/v1/lead-intake')
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({ form_token: 'tok', captcha_token: 'cap', channel: 'website_form', utm_source: 'g' })
    expect(body.created_at).toBeUndefined()
    expect(from).not.toHaveBeenCalled()
  })

  it('never falls back to a direct website_inquiries insert when lead-intake refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"Too many"}', { status: 429 })))
    expect(await submitPublicEnquiry(FORM, EXTRA)).toBe(false)
    expect(from).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
  })

  it('never falls back to a direct insert when lead-intake is unreachable or there is no form token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline')
    }))
    expect(await submitPublicEnquiry(FORM, EXTRA)).toBe(false)
    expect(await submitPublicEnquiry(FORM, { ...EXTRA, formToken: '' })).toBe(false)
    expect(insert).not.toHaveBeenCalled()
  })

  it('keeps the in-browser store in local mode (no Supabase)', async () => {
    state.supabaseOn = false
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await submitPublicEnquiry(FORM, EXTRA)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(from).toHaveBeenCalledWith('website_inquiries')
  })
})

describe('parseFormSetup', () => {
  it('reads the token and a Turnstile site key', () => {
    expect(parseFormSetup({ form_token: 't', captcha: { provider: 'turnstile', site_key: '0x4AAA-b_c' } })).toEqual({
      token: 't',
      captcha: { provider: 'turnstile', site_key: '0x4AAA-b_c' },
    })
  })
  it('shows no widget when the function sends none, or something odd', () => {
    expect(parseFormSetup({ form_token: 't', captcha: null }).captcha).toBeNull()
    expect(parseFormSetup({ form_token: 't', captcha: { provider: 'other', site_key: 'k' } }).captcha).toBeNull()
    expect(parseFormSetup({ form_token: 't', captcha: { provider: 'turnstile', site_key: '"><script>' } }).captcha).toBeNull()
    expect(parseFormSetup(null)).toEqual({ token: '', captcha: null })
  })
})
