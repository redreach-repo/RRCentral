/**
 * Phase 4B: provider-agnostic AI adapter used by the ai-copilot and
 * ai-provider-manage Edge Functions and the Telegram bot. Pure request
 * builders and response parsers (no network, no secrets held here), so the
 * same code is unit tested in Node and runs in Deno.
 */

export type AiProviderId = 'openai' | 'anthropic' | 'google' | 'xai' | 'openrouter' | 'openai_compatible'

export type ProviderInfo = {
  id: AiProviderId
  label: string
  baseUrl: string
  fastModel: string
  reasoningModel: string
  /** Model for voice notes, when the provider can transcribe audio. */
  audioModel: string
  keyHint: string
  docsUrl: string
}

/** Defaults are suggestions only: each tenant picks its own models in Settings. */
export const AI_PROVIDERS: Record<AiProviderId, ProviderInfo> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    fastModel: 'gpt-5-mini',
    reasoningModel: 'gpt-5',
    audioModel: 'gpt-4o-mini-transcribe',
    keyHint: 'Starts with sk-',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    fastModel: 'claude-haiku-5-5',
    reasoningModel: 'claude-sonnet-5-6',
    audioModel: '',
    keyHint: 'Starts with sk-ant-',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  google: {
    id: 'google',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    fastModel: 'gemini-2.5-flash',
    reasoningModel: 'gemini-2.5-pro',
    audioModel: 'gemini-2.5-flash',
    keyHint: 'Google AI Studio key',
    docsUrl: 'https://aistudio.google.com/app/apikey',
  },
  xai: {
    id: 'xai',
    label: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    fastModel: 'grok-4-fast',
    reasoningModel: 'grok-4',
    audioModel: '',
    keyHint: 'Starts with xai-',
    docsUrl: 'https://console.x.ai',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    fastModel: 'openrouter/auto',
    reasoningModel: 'openrouter/auto',
    audioModel: '',
    keyHint: 'Starts with sk-or-',
    docsUrl: 'https://openrouter.ai/keys',
  },
  openai_compatible: {
    id: 'openai_compatible',
    label: 'OpenAI-compatible endpoint',
    baseUrl: '',
    fastModel: '',
    reasoningModel: '',
    audioModel: '',
    keyHint: 'Key for your endpoint',
    docsUrl: '',
  },
}

export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDERS) as AiProviderId[]

export function isProviderId(v: unknown): v is AiProviderId {
  return typeof v === 'string' && (AI_PROVIDER_IDS as string[]).includes(v)
}

/** Only https endpoints, never private or metadata addresses (stops a tenant pointing the gateway inside our network). */
export function baseUrlProblem(url: string): string {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'Enter a full https:// address'
  }
  if (u.protocol !== 'https:') return 'The endpoint must use https'
  const h = u.hostname.toLowerCase()
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '0.0.0.0') return 'Private addresses are not allowed'
  if (/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h.startsWith('[')) return 'Private addresses are not allowed'
  if (u.username || u.password) return 'Do not put credentials in the address'
  return ''
}

export type ChatPart = { type: 'text'; text: string } | { type: 'image'; mediaType: string; base64: string }
export type ChatMessage = { role: 'user' | 'assistant'; content: string | ChatPart[] }

export type ChatRequestInput = {
  provider: AiProviderId
  apiKey: string
  baseUrl?: string
  model: string
  system: string
  messages: ChatMessage[]
  maxTokens?: number
  temperature?: number
  /** Ask for a JSON object back (where the provider supports it). */
  json?: boolean
}

export type BuiltRequest = { url: string; init: { method: 'POST'; headers: Record<string, string>; body: string } }

function trimSlash(s: string): string {
  return s.replace(/\/+$/, '')
}

function partsOf(content: string | ChatPart[]): ChatPart[] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content
}

export function resolveBaseUrl(provider: AiProviderId, baseUrl?: string): string {
  const url = trimSlash(baseUrl || AI_PROVIDERS[provider].baseUrl)
  if (!url) throw new Error('This provider needs a base URL')
  return url
}

export function buildChatRequest(input: ChatRequestInput): BuiltRequest {
  const base = resolveBaseUrl(input.provider, input.baseUrl)
  const maxTokens = input.maxTokens ?? 1200
  const temperature = input.temperature ?? 0.2
  if (input.provider === 'anthropic') {
    return {
      url: `${base}/messages`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': input.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: input.model,
          max_tokens: maxTokens,
          temperature,
          system: input.system,
          messages: input.messages.map((m) => ({
            role: m.role,
            content: partsOf(m.content).map((p) =>
              p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.base64 } },
            ),
          })),
        }),
      },
    }
  }
  if (input.provider === 'google') {
    return {
      url: `${base}/models/${encodeURIComponent(input.model)}:generateContent`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': input.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.system }] },
          contents: input.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: partsOf(m.content).map((p) => (p.type === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mediaType, data: p.base64 } })),
          })),
          generationConfig: { maxOutputTokens: maxTokens, temperature, ...(input.json ? { responseMimeType: 'application/json' } : {}) },
        }),
      },
    }
  }
  // OpenAI, xAI, OpenRouter and compatible endpoints share Chat Completions.
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${input.apiKey}` }
  if (input.provider === 'openrouter') {
    headers['x-title'] = 'HighMast'
  }
  return {
    url: `${base}/chat/completions`,
    init: {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.model,
        max_completion_tokens: maxTokens,
        ...(input.provider === 'openai' ? {} : { temperature }),
        ...(input.json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: input.system },
          ...input.messages.map((m) => ({
            role: m.role,
            content:
              typeof m.content === 'string'
                ? m.content
                : m.content.map((p) =>
                    p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.base64}` } },
                  ),
          })),
        ],
      }),
    },
  }
}

export type ChatResult = { text: string; promptTokens: number; completionTokens: number }

type Json = Record<string, unknown>

export function parseChatResponse(provider: AiProviderId, body: unknown): ChatResult {
  const j = (body || {}) as Json
  const err = j.error as Json | string | undefined
  if (err) throw new Error(typeof err === 'string' ? err : String((err as Json).message || 'Provider error'))
  if (provider === 'anthropic') {
    const content = Array.isArray(j.content) ? (j.content as Json[]) : []
    const usage = (j.usage || {}) as Json
    return {
      text: content.filter((c) => c.type === 'text').map((c) => String(c.text || '')).join(''),
      promptTokens: Number(usage.input_tokens || 0),
      completionTokens: Number(usage.output_tokens || 0),
    }
  }
  if (provider === 'google') {
    const cands = Array.isArray(j.candidates) ? (j.candidates as Json[]) : []
    const parts = ((cands[0]?.content as Json | undefined)?.parts as Json[] | undefined) || []
    const usage = (j.usageMetadata || {}) as Json
    return {
      text: parts.map((p) => String(p.text || '')).join(''),
      promptTokens: Number(usage.promptTokenCount || 0),
      completionTokens: Number(usage.candidatesTokenCount || 0),
    }
  }
  const choices = Array.isArray(j.choices) ? (j.choices as Json[]) : []
  const msg = (choices[0]?.message || {}) as Json
  const usage = (j.usage || {}) as Json
  return {
    text: typeof msg.content === 'string' ? msg.content : '',
    promptTokens: Number(usage.prompt_tokens || 0),
    completionTokens: Number(usage.completion_tokens || 0),
  }
}

/** A tiny request used by Test Connection. */
export function buildPingRequest(provider: AiProviderId, apiKey: string, model: string, baseUrl?: string): BuiltRequest {
  return buildChatRequest({ provider, apiKey, baseUrl, model, system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'Ping' }], maxTokens: 16 })
}

/** Voice note transcription (OpenAI-compatible /audio/transcriptions). Null when the provider has no audio model. */
export function buildTranscriptionRequest(
  provider: AiProviderId,
  apiKey: string,
  audio: Blob,
  fileName: string,
  model?: string,
  baseUrl?: string,
): { url: string; init: { method: 'POST'; headers: Record<string, string>; body: FormData } } | null {
  const m = model || AI_PROVIDERS[provider].audioModel
  if (!m || provider === 'anthropic' || provider === 'google' || provider === 'xai' || provider === 'openrouter') return null
  const form = new FormData()
  form.append('file', audio, fileName)
  form.append('model', m)
  return { url: `${resolveBaseUrl(provider, baseUrl)}/audio/transcriptions`, init: { method: 'POST', headers: { authorization: `Bearer ${apiKey}` }, body: form } }
}

/** Rough list prices per million tokens (USD) for the usage log estimate. Unknown models count as zero. */
const PRICE_PER_M: { match: RegExp; input: number; output: number }[] = [
  { match: /haiku/i, input: 1, output: 5 },
  { match: /sonnet/i, input: 3, output: 15 },
  { match: /opus|fable/i, input: 15, output: 75 },
  { match: /gpt-5-mini|gpt-4o-mini|4\.1-mini/i, input: 0.25, output: 2 },
  { match: /gpt-5|gpt-4o|gpt-4\.1/i, input: 1.25, output: 10 },
  { match: /gemini.*flash/i, input: 0.3, output: 2.5 },
  { match: /gemini.*pro/i, input: 1.25, output: 10 },
  { match: /grok.*fast|grok-3-mini/i, input: 0.2, output: 0.5 },
  { match: /grok/i, input: 3, output: 15 },
]

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const p = PRICE_PER_M.find((x) => x.match.test(model))
  if (!p) return 0
  return Math.round(((promptTokens * p.input + completionTokens * p.output) / 1_000_000) * 1_000_000) / 1_000_000 // money-guard: not money (usage estimate in micro-dollars)
}

/** Monthly token cap: null or 0 means no cap. */
export function capAllows(usedThisMonth: number, monthlyLimit: number | null | undefined, nextEstimate = 0): { ok: boolean; remaining: number | null } {
  if (!monthlyLimit || monthlyLimit <= 0) return { ok: true, remaining: null }
  const remaining = monthlyLimit - usedThisMonth
  return { ok: remaining > 0 && remaining >= nextEstimate, remaining: Math.max(0, remaining) }
}

/** First day of this month (UTC) as ISO, for usage sums. */
export function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}
