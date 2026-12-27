import type { AppError } from './errorReporting'
import { PRODUCT } from './product'

/**
 * System check: every Edge Function, pinged with ?ping=1 (the shared
 * withErrorLog wrapper answers without running the function), next to its
 * last failure from app_errors (kind 'function', function name in `page`).
 */

export type SystemFunction = {
  name: string
  /** What it does, in words. */
  feature: string
  /** The LIVE_TEST.md test that proves it end to end. */
  liveTest: string
}

export const SYSTEM_FUNCTIONS: SystemFunction[] = [
  { name: 'ai-assist', feature: 'AI help on accounts', liveTest: '1' },
  { name: 'hm-ai-propose', feature: 'AI suggestions on an account, to approve under AI approvals', liveTest: '43' },
  { name: 'usage-import', feature: 'WhatsApp and AI usage import', liveTest: '2' },
  { name: 'whatsapp-in', feature: 'WhatsApp messages into tickets', liveTest: '3' },
  { name: 'whatsapp-send', feature: 'WhatsApp replies from tickets', liveTest: '4' },
  { name: 'daily-digest', feature: 'Daily digest email and WhatsApp', liveTest: '5' },
  { name: 'client-portal', feature: 'Client portal link', liveTest: '6' },
  { name: 'support-email-in', feature: 'Support emails and WorshipHub tickets', liveTest: '7' },
  { name: 'worshiphub-read', feature: 'WorshipHub churches list', liveTest: '8' },
  { name: 'worshiphub-manage', feature: 'WorshipHub review buttons', liveTest: '8' },
  { name: 'zoho-proxy', feature: 'Zoho Mail and Books', liveTest: '9' },
  { name: 'mail-inbox', feature: 'Mail page: each person reads their own Zoho mailbox (and sends approved outreach email)', liveTest: '36' },
  { name: 'outreach-unsubscribe', feature: 'Unsubscribe link in prospect outreach emails', liveTest: '-' },
  { name: 'google-drive', feature: 'Google Drive client folders and filing', liveTest: '31' },
  { name: 'client-po-file', feature: 'Client PO upload: read with AI and file in Google Drive', liveTest: '34' },
  { name: 'hubspot-sync', feature: 'Accounts, contacts and deals to HubSpot', liveTest: '32' },
  { name: 'manage-auth-user', feature: 'Set team login passwords', liveTest: '9' },
  { name: 'admin-view-as', feature: 'Admin View as user', liveTest: '-' },
  { name: 'create-checkout-session', feature: 'Shop checkout (Stripe)', liveTest: '9' },
  { name: 'teetribe-order-sync', feature: `Tee Tribe orders into ${PRODUCT.name}`, liveTest: '9' },
  { name: 'contract-invoices', feature: 'Contract invoices each morning', liveTest: '10' },
  { name: 'watchdog', feature: 'Daily watchdog list', liveTest: '11' },
  { name: 'event-outbox', feature: 'Domain event outbox worker', liveTest: '33' },
  { name: 'public-api', feature: 'Partner REST API (API keys)', liveTest: '-' },
  { name: 'highmast-mcp', feature: 'AI connector (MCP) for Grok Bot, Claude, ChatGPT and other assistants (keys by department: live tests 39-40)', liveTest: '38' },
  { name: 'webhook-retry', feature: 'Partner webhook retry worker', liveTest: '-' },
  { name: 'payment-reminder', feature: 'One tap payment reminders', liveTest: '12' },
  { name: 'lead-intake', feature: 'Website and WhatsApp leads', liveTest: '15' },
  { name: 'quote-accept', feature: 'Quote accept links', liveTest: '16' },
  { name: 'fireflies-fetch', feature: 'Fireflies calls on the timeline', liveTest: '18' },
  { name: 'invoice-pay-link', feature: 'Card payment links on invoices', liveTest: '19' },
  { name: 'stripe-invoice-webhook', feature: 'Card payments mark invoices paid', liveTest: '19' },
  { name: 'saas-checkout', feature: 'HighMast SaaS Checkout and billing portal', liveTest: '19' },
  { name: 'saas-billing-webhook', feature: 'HighMast SaaS subscription sync from Stripe', liveTest: '19' },
  { name: 'client-reports', feature: 'Monthly client reports to approve', liveTest: '22' },
  { name: 'client-updates', feature: 'Weekly CTRM Next client updates to approve', liveTest: '30' },
  { name: 'ai-provider-manage', feature: 'Phase 4: save, test and revoke your own AI keys (Settings, AI and API keys)', liveTest: '-' },
  { name: 'ai-copilot', feature: 'Phase 4: HighMast Copilot (briefing, ask, drafts, receipt and card scans, dossiers)', liveTest: '-' },
  { name: 'integration-manage', feature: 'Phase 4: connect and test WhatsApp, Telegram and tax providers (Settings, Integrations)', liveTest: '-' },
  { name: 'whatsapp-webhook', feature: 'Phase 4: WhatsApp Cloud API inbound messages and status ticks (signed by Meta)', liveTest: '-' },
  { name: 'whatsapp-cloud-send', feature: 'Phase 4: send a WhatsApp reply or template after you press Send', liveTest: '-' },
  { name: 'morning-briefing', feature: 'Phase 4: your morning briefing (expiries, overdue invoices, waiting quotes)', liveTest: '-' },
  { name: 'telegram-webhook', feature: 'Phase 4: Telegram bot (quotes, receipts, notes, briefing, approvals), secret token checked', liveTest: '-' },
  { name: 'client-link', feature: 'Phase 1B: one-link client portal (signed, expiring links; quote approval and e-sign)', liveTest: '-' },
  { name: 'alert-router', feature: 'Phase 1B: alerts by WhatsApp, Telegram and email (queued, sent once)', liveTest: '-' },
]

export type PingResult = {
  /** HTTP status, or 0 when the call did not get an answer. */
  status: number
  /** True when the answer came from the ping wrapper (deployed with this version). */
  ping: boolean
  /** Secrets the function reports as not set (admins only). */
  missing: string[]
  /** Which Supabase API keys the deploy runs on (admins only); '' from an older deploy. */
  keys: 'new' | 'legacy' | ''
  error: string
}

export type CheckState = 'green' | 'amber' | 'red'

export type FunctionCheck = {
  fn: SystemFunction
  state: CheckState
  reason: string
  lastError: AppError | null
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Read a ping answer into a PingResult. */
export function readPing(status: number, body: unknown): PingResult {
  const b = (body && typeof body === 'object' ? body : {}) as { ping?: unknown; missing?: unknown; keys?: unknown; error?: unknown }
  return {
    status,
    ping: b.ping === true,
    missing: Array.isArray(b.missing) ? b.missing.filter((m): m is string => typeof m === 'string') : [],
    keys: b.keys === 'new' || b.keys === 'legacy' ? b.keys : '',
    error: typeof b.error === 'string' ? b.error : '',
  }
}

/**
 * Green: answers the ping, every secret set, no failure in the last day.
 * Amber: works but failed in the last day, or runs an older version without the ping.
 * Red: not deployed, cannot be reached, or a secret it needs is missing.
 */
export function checkFunction(fn: SystemFunction, ping: PingResult, lastError: AppError | null, now = new Date()): FunctionCheck {
  const base = { fn, lastError }
  if (ping.status === 0) return { ...base, state: 'red', reason: ping.error || 'Could not reach the function' }
  if (ping.status === 404) return { ...base, state: 'red', reason: 'Not deployed. Deploy it from Actions, Deploy Edge Functions.' }
  if (ping.status === 401 || ping.status === 403) {
    return ping.ping
      ? { ...base, state: 'red', reason: `Refused the check (${ping.status})` }
      : { ...base, state: 'amber', reason: 'Deployed, but an older version. Deploy it again to get the health check.' }
  }
  if (ping.status !== 200) return { ...base, state: 'red', reason: `Answered ${ping.status}${ping.error ? `: ${ping.error}` : ''}` }
  if (!ping.ping) return { ...base, state: 'amber', reason: 'Deployed, but an older version. Deploy it again to get the health check.' }
  if (ping.missing.length) return { ...base, state: 'red', reason: `Secret not set: ${ping.missing.join(', ')}` }
  if (lastError && now.getTime() - new Date(lastError.created_at).getTime() < DAY_MS) {
    return { ...base, state: 'amber', reason: 'Failed in the last 24 hours' }
  }
  return { ...base, state: 'green', reason: workingReason(ping.keys) }
}

/**
 * Green rows also say which Supabase keys the function uses, so the old
 * (legacy) keys are only switched off once every row says "new keys".
 */
export function workingReason(keys: PingResult['keys']): string {
  if (keys === 'new') return 'Working (new keys)'
  if (keys === 'legacy') return 'Working (old keys)'
  return 'Working (older deploy, deploy again before switching off the old keys)'
}

/** Newest function failure per function name. */
export function lastFunctionErrors(errors: AppError[]): Map<string, AppError> {
  const out = new Map<string, AppError>()
  for (const e of errors) {
    if (e.kind !== 'function' || !e.page) continue
    const seen = out.get(e.page)
    if (!seen || e.created_at > seen.created_at) out.set(e.page, e)
  }
  return out
}

export function summarise(checks: FunctionCheck[]): Record<CheckState, number> {
  const out: Record<CheckState, number> = { green: 0, amber: 0, red: 0 }
  for (const c of checks) out[c.state]++
  return out
}
