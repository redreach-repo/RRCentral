import { invokeFn } from './invoke'
import type { AiProviderId } from './aiProviders'

/** Masked provider metadata. The key itself never reaches the browser. */
export type AiProviderRow = {
  id: string
  provider: AiProviderId
  label: string
  base_url: string
  default_fast_model: string
  default_reasoning_model: string
  audio_model: string
  key_last4: string
  monthly_token_limit: number | null
  is_active: boolean
  is_default: boolean
  last_tested_at: string | null
  last_test_status: 'untested' | 'ok' | 'failed'
  last_test_message: string
}

export type AiProviderSave = {
  id?: string
  provider: AiProviderId
  label?: string
  base_url?: string
  default_fast_model?: string
  default_reasoning_model?: string
  audio_model?: string
  /** Only when adding or rotating. Sent once over TLS to the Edge Function, never stored in the browser. */
  api_key?: string
  monthly_token_limit?: number | null
  is_active?: boolean
  is_default?: boolean
}

export async function listAiProviders(): Promise<AiProviderRow[]> {
  const r = await invokeFn<{ providers: AiProviderRow[] }>('ai-provider-manage', { action: 'list' })
  return r.providers || []
}

export async function saveAiProvider(input: AiProviderSave): Promise<AiProviderRow> {
  const r = await invokeFn<{ provider: AiProviderRow }>('ai-provider-manage', { action: 'save', ...input })
  return r.provider
}

export async function testAiProvider(id: string): Promise<{ provider: AiProviderRow; ok: boolean; message: string }> {
  return invokeFn('ai-provider-manage', { action: 'test', id })
}

export async function revokeAiProvider(id: string): Promise<void> {
  await invokeFn('ai-provider-manage', { action: 'delete', id })
}
