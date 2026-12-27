export type Division = { code: string; brand: string; category: string }

/** Red Reach's own divisions (the platform workspace). */
export const PLATFORM_DIVISIONS: readonly Division[] = [
  { code: '01', brand: 'RR Threads', category: 'Uniforms' },
  { code: '02', brand: 'RR Wanders', category: 'Tours' },
  { code: '03', brand: 'RR Marketing', category: 'SEO and Marketing' },
  { code: '04', brand: 'RR Connect', category: 'Virtual Assistance' },
  { code: '05', brand: 'RR Care', category: 'Medical Tours / Care' },
  { code: '06', brand: 'RR Trading', category: 'Trading' },
]

/**
 * The divisions of the signed in workspace. Starts as Red Reach's list (local
 * mode and the platform workspace); SettingsContext swaps it in place for each
 * other workspace (app_settings key "divisions", or one division named after
 * the company), so every screen that reads DIVISIONS follows the workspace.
 */
export const DIVISIONS: Division[] = PLATFORM_DIVISIONS.map((d) => ({ ...d }))

/** Parse the "divisions" setting: [{code, brand, category}], codes 2 digits. */
export function parseDivisionsSetting(raw: string | undefined): Division[] | null {
  if (!raw) return null
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return null
    const out: Division[] = []
    for (const d of list) {
      const code = String(d?.code || '').padStart(2, '0')
      const brand = String(d?.brand || '').trim()
      if (!/^\d{2}$/.test(code) || !brand || out.some((x) => x.code === code)) continue
      out.push({ code, brand: brand.slice(0, 80), category: String(d?.category || '').trim().slice(0, 80) })
    }
    return out.length ? out : null
  } catch {
    return null
  }
}

/** Replace the live division list (in place, so existing imports see it). */
export function applyWorkspaceDivisions(settings: Record<string, string | undefined>, isPlatform: boolean): void {
  const custom = parseDivisionsSetting(settings.divisions)
  const company = String(settings.companyName || settings.accountName || '').trim()
  const next = custom || (isPlatform ? PLATFORM_DIVISIONS.map((d) => ({ ...d })) : [{ code: '01', brand: company || 'Main', category: 'General' }])
  DIVISIONS.splice(0, DIVISIONS.length, ...next)
}

export const QUOTE_STATUSES = [
  'Draft',
  'Finalized',
  'Sent',
  /** The client accepted through an accept link; a person still marks it Awarded. */
  'Accepted',
  'Awarded',
  'Not awarded',
  'Expired',
  'Superseded',
] as const

export const INVOICE_STATUSES = ['Draft', 'Sent', 'Awarded', 'Cancelled'] as const

export const DELIVERY_NOTE_STATUSES = ['Draft', 'Issued', 'Delivered'] as const

export const PAYMENT_STATUSES = ['Pending', 'Partial', 'Paid', 'Overdue'] as const

export const NEXT_ACTIONS = [
  'Call',
  'WhatsApp',
  'Email',
  'Visit/meeting',
  'Send quotation',
  'Follow up on quote',
  'Collect payment',
  'Send samples',
  'Awaiting client',
  'Other',
] as const

/** CRM sales pipeline stages (company-level). */
export const PIPELINE_STAGES = [
  'Lead',
  'Contacted',
  'Quoted',
  'Negotiation',
  'Won',
  'Lost',
] as const

export const CRM_OUTCOME_REASONS = [
  'Price',
  'Competitor won',
  'Timing / budget',
  'Scope mismatch',
  'No response',
  'Relationship',
  'Other',
] as const

export const PAYMENT_TERMS = [
  'Immediate upon delivery',
  '50% Advance, 50% on delivery',
  '30% Advance, 70% on delivery',
  '70% Advance, 30% on delivery',
  '100% Advance',
  'Cash on Delivery',
  'Net 7 days',
  'Net 15 days',
  'Net 30 days',
  'Letter of Credit',
  'As per agreement',
] as const

export const DELIVERY_TERMS = [
  '1 week',
  '2 weeks',
  '3 weeks',
  '4 weeks',
  'Ex-stock',
  '7-10 working days',
  '2-3 weeks',
  'Immediate',
  'As agreed',
  'TBC',
] as const

export const PAYMENT_METHODS = [
  'Bank Transfer',
  'Cash',
  'Card',
  'Cheque',
  'Cheque or Bank Transfer',
  'Other',
] as const

export const FABRIC_OPTIONS = ['', 'GB', 'PV', 'TW'] as const

export const VAT_RATE = 0.05
