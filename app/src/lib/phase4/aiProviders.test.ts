import { describe, expect, it } from 'vitest'
import { AI_PROVIDER_IDS, baseUrlProblem, buildChatRequest, buildPingRequest, buildTranscriptionRequest, capAllows, estimateCostUsd, monthStartIso, parseChatResponse } from './aiProviders'

const msg = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Hi' }, { type: 'image' as const, mediaType: 'image/jpeg', base64: 'AAAA' }] }]

describe('provider adapter', () => {
  it('covers all six providers', () => {
    expect(AI_PROVIDER_IDS).toEqual(['openai', 'anthropic', 'google', 'xai', 'openrouter', 'openai_compatible'])
  })

  it('builds Anthropic Messages with the key in a header, never the URL', () => {
    const r = buildChatRequest({ provider: 'anthropic', apiKey: 'sk-ant-x', model: 'claude-haiku-5-5', system: 'S', messages: msg })
    expect(r.url).toBe('https://api.anthropic.com/v1/messages')
    expect(r.init.headers['x-api-key']).toBe('sk-ant-x')
    const body = JSON.parse(r.init.body)
    expect(body.system).toBe('S')
    expect(body.messages[0].content[1]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } })
  })

  it('builds Gemini generateContent with the key in a header', () => {
    const r = buildChatRequest({ provider: 'google', apiKey: 'g-key', model: 'gemini-2.5-flash', system: 'S', messages: msg, json: true })
    expect(r.url).toContain('/models/gemini-2.5-flash:generateContent')
    expect(r.url).not.toContain('g-key')
    expect(r.init.headers['x-goog-api-key']).toBe('g-key')
    const body = JSON.parse(r.init.body)
    expect(body.contents[0].parts[1].inline_data.mime_type).toBe('image/jpeg')
    expect(body.generationConfig.responseMimeType).toBe('application/json')
  })

  it('builds Chat Completions for OpenAI, xAI, OpenRouter and compatible endpoints', () => {
    for (const provider of ['openai', 'xai', 'openrouter'] as const) {
      const r = buildChatRequest({ provider, apiKey: 'k', model: 'm', system: 'S', messages: msg })
      expect(r.url.endsWith('/chat/completions')).toBe(true)
      expect(r.init.headers.authorization).toBe('Bearer k')
      expect(JSON.parse(r.init.body).messages[0]).toEqual({ role: 'system', content: 'S' })
    }
    const c = buildChatRequest({ provider: 'openai_compatible', apiKey: 'k', baseUrl: 'https://llm.example.com/v1/', model: 'm', system: 'S', messages: [{ role: 'user', content: 'x' }] })
    expect(c.url).toBe('https://llm.example.com/v1/chat/completions')
    expect(() => buildChatRequest({ provider: 'openai_compatible', apiKey: 'k', model: 'm', system: 'S', messages: [] })).toThrow(/base URL/)
  })

  it('parses text and token usage from each shape', () => {
    expect(parseChatResponse('anthropic', { content: [{ type: 'text', text: 'Hello' }], usage: { input_tokens: 10, output_tokens: 3 } })).toEqual({ text: 'Hello', promptTokens: 10, completionTokens: 3 })
    expect(parseChatResponse('google', { candidates: [{ content: { parts: [{ text: 'Hi' }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 } })).toEqual({ text: 'Hi', promptTokens: 7, completionTokens: 2 })
    expect(parseChatResponse('openai', { choices: [{ message: { content: 'Yo' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } })).toEqual({ text: 'Yo', promptTokens: 5, completionTokens: 1 })
    expect(() => parseChatResponse('openai', { error: { message: 'Invalid API key' } })).toThrow('Invalid API key')
  })

  it('pings with a tiny request and transcribes only where supported', () => {
    expect(JSON.parse(buildPingRequest('xai', 'k', 'grok-4').init.body).max_completion_tokens).toBe(16)
    expect(buildTranscriptionRequest('anthropic', 'k', new Blob(['a']), 'v.ogg')).toBeNull()
    expect(buildTranscriptionRequest('openai', 'k', new Blob(['a']), 'v.ogg')?.url).toBe('https://api.openai.com/v1/audio/transcriptions')
  })

  it('blocks private and non-https endpoints', () => {
    expect(baseUrlProblem('https://llm.example.com/v1')).toBe('')
    expect(baseUrlProblem('http://llm.example.com')).toMatch(/https/)
    expect(baseUrlProblem('https://169.254.169.254/latest')).toMatch(/Private/)
    expect(baseUrlProblem('https://localhost:8080')).toMatch(/Private/)
    expect(baseUrlProblem('https://user:pw@x.com')).toMatch(/credentials/)
  })

  it('estimates cost and enforces the monthly cap', () => {
    expect(estimateCostUsd('claude-haiku-5-5', 1_000_000, 0)).toBe(1)
    expect(estimateCostUsd('unknown-model', 100, 100)).toBe(0)
    expect(capAllows(900, 1000, 50)).toEqual({ ok: true, remaining: 100 })
    expect(capAllows(1000, 1000)).toEqual({ ok: false, remaining: 0 })
    expect(capAllows(5_000_000, null)).toEqual({ ok: true, remaining: null })
    expect(monthStartIso(new Date('2026-12-25T10:00:00Z'))).toBe('2026-12-01T00:00:00.000Z')
  })
})
