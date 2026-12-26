/**
 * Phase 4E: the Integrations Hub cards and the 5-minute setup checklist for new
 * tenants. Pure rules, so they are easy to test.
 */

export type IntegrationStatus = 'connected' | 'not_configured' | 'needs_attention'
export type IntegrationId = 'ai' | 'whatsapp' | 'telegram' | 'tax' | 'einvoicing' | 'payments' | 'webhooks'

export type IntegrationCard = { id: IntegrationId; title: string; description: string; href: string; statusKey?: string }

export const INTEGRATION_CARDS: IntegrationCard[] = [
  { id: 'ai', title: 'AI providers', description: 'Bring your own OpenAI, Anthropic, Gemini, Grok or OpenRouter key for the Copilot, Telegram and WhatsApp drafts.', href: '/settings/ai', statusKey: 'ai' },
  { id: 'whatsapp', title: 'WhatsApp Business', description: 'Two-way WhatsApp on your own Meta number, with a shared inbox and client timelines.', href: '/settings/whatsapp', statusKey: 'whatsapp' },
  { id: 'telegram', title: 'Telegram bot', description: 'Quotes, receipts, meeting notes, the morning briefing and approvals from Telegram.', href: '/settings/telegram', statusKey: 'telegram' },
  { id: 'tax', title: 'Tax rates', description: 'Country tax profiles for 196 countries, or Stripe Tax, Avalara, TaxJar or your own webhook.', href: '/settings/tax', statusKey: 'tax' },
  { id: 'einvoicing', title: 'E-invoicing', description: 'UAE PINT AE and Peppol UBL export, and an accredited service provider (ASP) for transmission.', href: '/settings/tax', statusKey: 'einvoicing' },
  { id: 'payments', title: 'Payment gateways', description: 'Stripe payment links on invoices (set up by your administrator in System check).', href: '/system-check', statusKey: 'payments' },
  { id: 'webhooks', title: 'Webhooks and API', description: 'Send events to your own systems and manage API keys.', href: '/settings', statusKey: 'webhooks' },
]

export function statusOf(card: IntegrationCard, statuses: Record<string, string>): IntegrationStatus {
  const s = card.statusKey ? statuses[card.statusKey] : undefined
  return s === 'connected' || s === 'needs_attention' ? s : 'not_configured'
}

export const STATUS_LABEL: Record<IntegrationStatus, string> = {
  connected: 'Connected',
  not_configured: 'Not configured',
  needs_attention: 'Needs attention',
}

export type SetupFacts = {
  companyNamed: boolean
  modulesChosen: boolean
  teamMembers: number
  clients: number
  quotes: number
  aiConnected: boolean
  chatConnected: boolean
}

export type SetupStep = { id: string; title: string; detail: string; href: string; done: boolean; optional?: boolean }

export function setupSteps(f: SetupFacts): SetupStep[] {
  return [
    { id: 'company', title: 'Add your company details', detail: 'Name, TRN, address and logo for documents.', href: '/settings', done: f.companyNamed },
    { id: 'modules', title: 'Pick an industry preset', detail: 'Switch on the modules you need. You can change this any time.', href: '/settings#module-flags', done: f.modulesChosen },
    { id: 'team', title: 'Invite your team', detail: 'Add people and give them a role.', href: '/settings#users', done: f.teamMembers > 1 },
    { id: 'client', title: 'Add your first client', detail: 'Or import a list from a spreadsheet.', href: '/quick-add', done: f.clients > 0 },
    { id: 'quote', title: 'Send your first quote', detail: 'Make a quote and download the PDF.', href: '/quotations?new=1', done: f.quotes > 0 },
    { id: 'ai', title: 'Connect an AI provider', detail: 'Switches on the Copilot.', href: '/settings/ai', done: f.aiConnected, optional: true },
    { id: 'chat', title: 'Connect WhatsApp or Telegram', detail: 'Work with clients and your team from chat.', href: '/settings/integrations', done: f.chatConnected, optional: true },
  ]
}

/** Progress counts required steps only; the card hides itself once they are all done. */
export function setupProgress(steps: SetupStep[]): { done: number; total: number; complete: boolean } {
  const req = steps.filter((s) => !s.optional)
  const done = req.filter((s) => s.done).length
  return { done, total: req.length, complete: done === req.length }
}
