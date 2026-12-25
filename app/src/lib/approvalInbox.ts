import { formatMoney, moneyOrZero } from './money/index'

/**
 * Phase 4A unified approval inbox: one list for leave, expense claims, money
 * approvals (quotes and payments over the limit), contracts waiting on review
 * and AI drafts. Pure shaping here; loading lives in approvalInboxStore.ts and
 * every decision still runs in the database function that already guards it
 * (two step sign in, no deciding your own request, audit rows).
 */

export type InboxKind = 'leave' | 'claim' | 'money' | 'contract' | 'ai_draft' | 'timesheet' | 'overtime'

export type InboxItem = {
  kind: InboxKind
  id: string
  title: string
  meta: string
  /** Display figure (money or days). */
  figure: string
  /** ISO date or timestamp used for sorting (oldest first: it has waited longest). */
  waitingSince: string
  /** True when the person can approve or reject here; false means Open only. */
  decidable: boolean
  /** Where Open goes. */
  href: string
}

export const INBOX_KIND_LABEL: Record<InboxKind, string> = {
  leave: 'Leave',
  claim: 'Expense claim',
  money: 'Quote or payment',
  contract: 'Contract',
  ai_draft: 'AI draft',
  timesheet: 'Timesheet',
  overtime: 'Overtime',
}

export function sortInbox(items: InboxItem[]): InboxItem[] {
  return [...items].sort((a, b) => (a.waitingSince || '').localeCompare(b.waitingSince || '') || a.title.localeCompare(b.title))
}

export function countByKind(items: InboxItem[]): Partial<Record<InboxKind, number>> {
  const out: Partial<Record<InboxKind, number>> = {}
  for (const i of items) out[i.kind] = (out[i.kind] || 0) + 1
  return out
}

/** Days waiting, for the card subtitle. */
export function waitingLabel(since: string, now = new Date()): string {
  if (!since) return ''
  const days = Math.floor((now.getTime() - new Date(since).getTime()) / 86400000)
  if (!Number.isFinite(days) || days <= 0) return 'Today'
  return days === 1 ? '1 day waiting' : `${days} days waiting`
}

function aed(v: number | string | null | undefined, currency = 'AED'): string {
  if (v === null || v === undefined || v === '') return ''
  return formatMoney(moneyOrZero(v, currency))
}

export function leaveItem(r: { id: string; leave_type: string; starts_on: string; ends_on: string; days: number; reason?: string; hr_employees?: { full_name: string } | null }): InboxItem {
  return {
    kind: 'leave',
    id: r.id,
    title: `${r.hr_employees?.full_name || 'Employee'}: ${r.leave_type.replace(/_/g, ' ')} leave`,
    meta: `${r.starts_on} to ${r.ends_on}${r.reason ? `, ${r.reason}` : ''}`,
    figure: `${r.days} ${r.days === 1 ? 'day' : 'days'}`,
    waitingSince: r.starts_on,
    decidable: true,
    href: '/hr/leave',
  }
}

export function claimItem(c: { id: string; claim_number: string; merchant: string; category: string; amount_aed: number | string; submitted_at: string | null; claim_date: string; hr_employees?: { full_name: string } | null }): InboxItem {
  return {
    kind: 'claim',
    id: c.id,
    title: `${c.hr_employees?.full_name || 'Employee'}: ${c.merchant || c.category}`,
    meta: c.claim_number,
    figure: aed(c.amount_aed),
    waitingSince: c.submitted_at || c.claim_date,
    decidable: true,
    href: '/hr/requests?tab=claims',
  }
}

export function moneyItem(a: { id: string; object_type: string; action: string; summary: string; amount_aed: number | null; created_at: string }): InboxItem {
  return {
    kind: 'money',
    id: a.id,
    title: a.summary || `${a.object_type} ${a.action}`,
    meta: `${a.object_type.replace(/_/g, ' ')}: ${a.action.replace(/_/g, ' ')}`,
    figure: aed(a.amount_aed),
    waitingSince: a.created_at,
    decidable: true,
    href: '/approvals',
  }
}

export function contractItem(d: { id: string; title: string; party_company?: string; party_name?: string; status: string; updated_at: string; agreement_number?: string }): InboxItem {
  return {
    kind: 'contract',
    id: d.id,
    title: d.title || d.agreement_number || 'Agreement',
    meta: `${d.party_company || d.party_name || ''}${d.status === 'comments' ? ' (comments to answer)' : ' (ready to send or countersign)'}`.trim(),
    figure: d.agreement_number || '',
    waitingSince: d.updated_at,
    decidable: false,
    href: `/agreements/${d.id}`,
  }
}

export function aiDraftItem(p: { id: string; summary: string; action: string; created_at: string; accounts?: { name: string } | null }): InboxItem {
  return {
    kind: 'ai_draft',
    id: p.id,
    title: p.summary || p.action.replace(/_/g, ' '),
    meta: p.accounts?.name || 'AI suggestion',
    figure: '',
    waitingSince: p.created_at,
    decidable: true,
    href: '/ai-approvals',
  }
}
