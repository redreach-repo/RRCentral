import { percentDown } from './numberFormat'
import { PIPELINE_STAGES } from './config'
import { CTRM_STAGES } from './ctrm'
import { SALES_STAGES } from './salesPipeline'

/**
 * Sales Desk (HighMast Phase 3D): pure rules for the daily sales cockpit.
 * Reads only. Nothing here sends a message: the outreach queues link to the
 * Outreach page, where every email still needs a person's approval.
 */

export type DeskDealKind = 'company' | 'ai_crm' | 'ctrm_next'

export type DeskDeal = {
  kind: DeskDealKind
  id: string
  name: string
  stage: string
  owner: string
  next_action: string
  next_action_date: string | null
  /** Latest of stage change, last touch and last edit (ISO timestamp or date). */
  last_activity: string | null
}

export type DeskOutreach = {
  id: string
  company: string
  to_email: string
  to_name: string
  subject: string
  status: string
  sent_at: string | null
  created_at: string
  updated_at: string
  sender_id: string | null
}

export const STALE_DAYS = 90
export const FIRST_FOLLOW_UP_DAY = 4
export const SECOND_FOLLOW_UP_DAY = 10

export const DEAL_KIND_NAME: Record<DeskDealKind, string> = {
  company: 'Company pipeline',
  ai_crm: 'AI CRM',
  ctrm_next: 'CTRM Next',
}

const WON: Record<DeskDealKind, string[]> = { company: ['won'], ai_crm: ['signed'], ctrm_next: ['signed'] }
const LOST: Record<DeskDealKind, string[]> = { company: ['lost'], ai_crm: ['lost'], ctrm_next: ['lost'] }

export function dealOutcome(kind: DeskDealKind, stage: string): 'open' | 'won' | 'lost' {
  const s = (stage || '').toLowerCase()
  if (WON[kind].includes(s)) return 'won'
  if (LOST[kind].includes(s)) return 'lost'
  return 'open'
}

/** Stage order and labels for each pipeline, open stages first, then won and lost. */
export const FUNNEL_STAGES: Record<DeskDealKind, { value: string; label: string }[]> = {
  company: PIPELINE_STAGES.map((s) => ({ value: s, label: s })),
  ai_crm: SALES_STAGES,
  ctrm_next: CTRM_STAGES,
}

/** Whole days from an ISO date or timestamp to today (UTC dates). Null when there is no date. */
export function daysSince(iso: string | null | undefined, todayIso: string): number | null {
  if (!iso) return null
  const a = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${todayIso}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.floor((b - a) / 86_400_000)
}

/** Latest of several timestamps (ignores blanks). */
export function latest(...values: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const v of values) if (v && (!best || v > best)) best = v
  return best
}

export type FunnelRow = { kind: DeskDealKind; stage: string; label: string; count: number }

/** Deal counts per stage, per pipeline, in stage order. Unknown stages go last. */
export function buildFunnel(deals: DeskDeal[]): Record<DeskDealKind, FunnelRow[]> {
  const out = {} as Record<DeskDealKind, FunnelRow[]>
  for (const kind of Object.keys(FUNNEL_STAGES) as DeskDealKind[]) {
    const counts = new Map<string, number>()
    for (const d of deals) if (d.kind === kind) counts.set(d.stage, (counts.get(d.stage) || 0) + 1)
    const rows: FunnelRow[] = FUNNEL_STAGES[kind].map((s) => ({ kind, stage: s.value, label: s.label, count: counts.get(s.value) || 0 }))
    for (const [stage, count] of counts) if (!FUNNEL_STAGES[kind].some((s) => s.value === stage)) rows.push({ kind, stage, label: stage || 'No stage', count })
    out[kind] = rows
  }
  return out
}

export type StaleDeal = DeskDeal & { days_quiet: number | null }

/** Open deals with no activity for more than STALE_DAYS days (or none recorded), quietest first. */
export function staleDeals(deals: DeskDeal[], todayIso: string, days = STALE_DAYS): StaleDeal[] {
  return deals
    .filter((d) => dealOutcome(d.kind, d.stage) === 'open')
    .map((d) => ({ ...d, days_quiet: daysSince(d.last_activity, todayIso) }))
    .filter((d) => d.days_quiet === null || d.days_quiet > days)
    .sort((a, b) => (b.days_quiet ?? Infinity) - (a.days_quiet ?? Infinity))
}

export type DueDeal = DeskDeal & { days_late: number }

/** Open deals whose next action date is today or earlier, most overdue first. */
export function followUpsDue(deals: DeskDeal[], todayIso: string): DueDeal[] {
  return deals
    .filter((d) => dealOutcome(d.kind, d.stage) === 'open' && d.next_action_date && d.next_action_date <= todayIso)
    .map((d) => ({ ...d, days_late: daysSince(d.next_action_date, todayIso) ?? 0 }))
    .sort((a, b) => b.days_late - a.days_late)
}

export type FollowUpRow = DeskOutreach & { days_since_sent: number }

/**
 * Day 4 and Day 10 follow-up queues from outreach. A prospect is due a
 * follow-up when their newest message was sent (not replied, bounced or
 * unsubscribed) FIRST_FOLLOW_UP_DAY or more days ago. Two or more sent
 * messages to the same address means the first follow-up went out, so that
 * prospect moves to the Day 10 queue once the first message is 10 days old.
 */
export function outreachFollowUps(messages: DeskOutreach[], todayIso: string): { day4: FollowUpRow[]; day10: FollowUpRow[] } {
  const byEmail = new Map<string, DeskOutreach[]>()
  for (const m of messages) {
    const key = (m.to_email || m.id).trim().toLowerCase()
    const list = byEmail.get(key) || []
    list.push(m)
    byEmail.set(key, list)
  }
  const day4: FollowUpRow[] = []
  const day10: FollowUpRow[] = []
  for (const list of byEmail.values()) {
    const ordered = [...list].sort((a, b) => String(a.sent_at || a.created_at).localeCompare(String(b.sent_at || b.created_at)))
    const newest = ordered[ordered.length - 1]
    // Any reply, bounce or opt-out on the thread stops the chase.
    if (ordered.some((m) => ['replied', 'bounced', 'unsubscribed'].includes(m.status))) continue
    // A draft or approved follow-up is already in the works.
    if (newest.status !== 'sent') continue
    const sent = ordered.filter((m) => m.status === 'sent' && m.sent_at)
    if (!sent.length) continue
    const firstAge = daysSince(sent[0].sent_at, todayIso) ?? 0
    const newestAge = daysSince(newest.sent_at, todayIso) ?? 0
    if (sent.length === 1 && newestAge >= FIRST_FOLLOW_UP_DAY) day4.push({ ...newest, days_since_sent: newestAge })
    else if (sent.length === 2 && firstAge >= SECOND_FOLLOW_UP_DAY) day10.push({ ...newest, days_since_sent: firstAge })
  }
  const byAge = (a: FollowUpRow, b: FollowUpRow) => b.days_since_sent - a.days_since_sent
  return { day4: day4.sort(byAge), day10: day10.sort(byAge) }
}

export type QuotaRow = { sent: number; queued: number; replies: number; quota: number; left: number; percent: number }

/**
 * Today's outreach against the daily quota: messages sent today, messages
 * approved and waiting, and replies marked today. `quota` 0 means no quota is set.
 */
export function outreachToday(messages: DeskOutreach[], todayIso: string, quota: number, senderId?: string | null): QuotaRow {
  const mine = senderId ? messages.filter((m) => m.sender_id === senderId) : messages
  const sent = mine.filter((m) => (m.status === 'sent' || m.status === 'replied') && (m.sent_at || '').slice(0, 10) === todayIso).length
  const queued = mine.filter((m) => m.status === 'approved' || m.status === 'ready').length
  const replies = mine.filter((m) => m.status === 'replied' && (m.updated_at || '').slice(0, 10) === todayIso).length
  const q = Math.max(0, Math.floor(quota || 0))
  return { sent, queued, replies, quota: q, left: Math.max(0, q - sent), percent: Math.min(100, percentDown(sent, q)) }
}

/** Short summary for the read-only AI connector tool (no names of staff, no money). */
export function salesDeskSummary(input: { deals: DeskDeal[]; outreach: DeskOutreach[]; todayIso: string; quota: number; max?: number }) {
  const max = input.max ?? 15
  const funnel = buildFunnel(input.deals)
  const stale = staleDeals(input.deals, input.todayIso)
  const due = followUpsDue(input.deals, input.todayIso)
  const fu = outreachFollowUps(input.outreach, input.todayIso)
  const brief = (d: DeskDeal) => ({ pipeline: DEAL_KIND_NAME[d.kind], deal: d.name, stage: d.stage, next_action: d.next_action || null })
  return {
    today: input.todayIso,
    outreach_today: outreachToday(input.outreach, input.todayIso, input.quota),
    funnel: Object.fromEntries(Object.entries(funnel).map(([k, rows]) => [k, rows.map((r) => ({ stage: r.label, deals: r.count }))])),
    follow_ups_due: { count: due.length, items: due.slice(0, max).map((d) => ({ ...brief(d), days_late: d.days_late })) },
    stale_deals: { count: stale.length, items: stale.slice(0, max).map((d) => ({ ...brief(d), days_quiet: d.days_quiet })) },
    outreach_day4: { count: fu.day4.length, items: fu.day4.slice(0, max).map((m) => ({ company: m.company, subject: m.subject, days_since_sent: m.days_since_sent })) },
    outreach_day10: { count: fu.day10.length, items: fu.day10.slice(0, max).map((m) => ({ company: m.company, subject: m.subject, days_since_sent: m.days_since_sent })) },
  }
}
