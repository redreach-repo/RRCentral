import { roundAmount } from './money/index'
import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import { normalizeCompanyName } from './accounts'
import { stageLabel as ctrmStageLabel, isOpenDeal as isOpenCtrmDeal } from './ctrm'
import { PIPELINE_WEIGHTS } from './mrr'
import { canViewField } from './fieldPermissions'
import { can } from './permissions'
import { isOpenSalesDeal, quoteFirstYear, salesStageLabel } from './salesPipeline'
import type {
  Account,
  AppUser,
  CrmEntry,
  CtrmCommission,
  CtrmDeal,
  CtrmStage,
  CtrmStageChange,
  Quotation,
  SalesDeal,
  SalesStage,
  UserRole,
} from './types'

/**
 * My deals: the original CRM, AI CRM sales and CTRM Next deals in one list,
 * so each person sees everything they are chasing in one place. Pure code;
 * the loading is in myDealsStore.ts.
 *
 * Values are AED. CRM: its open quotations (AED equivalent), or the awarded
 * ones once Won. AI CRM sales: the first year value of the quote. CTRM Next:
 * Red Reach's expected commission, and only for roles that may see it (admin,
 * manager, sales); for staff and viewers it is left out, not just hidden.
 */

export type DealPipeline = 'crm' | 'sales' | 'ctrm'

/**
 * What each role sees. Staff have no access to the original CRM, so it is not
 * loaded for them; CTRM commission is only for admin, manager and sales.
 */
export function dealAccess(role: UserRole | null | undefined): { pipelines: DealPipeline[]; commission: boolean } {
  return {
    pipelines: can(role, 'legacy.access') ? ['crm', 'sales', 'ctrm'] : ['sales', 'ctrm'],
    commission: canViewField(role, 'ctrm.commission'),
  }
}

export const PIPELINE_LABELS: Record<DealPipeline, string> = {
  crm: 'CRM',
  sales: 'AI CRM sales',
  ctrm: 'CTRM Next',
}

/** Where a deal sits on the shared board, whatever its own pipeline calls the stage. */
export type BoardColumn = 'new' | 'talking' | 'proposal' | 'deciding' | 'won' | 'lost'

export const BOARD_COLUMNS: { value: BoardColumn; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'talking', label: 'Talking' },
  { value: 'proposal', label: 'Proposal' },
  { value: 'deciding', label: 'Deciding' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
]

/**
 * Share of a deal's value counted as likely, per stage. AI CRM sales uses the
 * weights the MRR forecast already uses (PIPELINE_WEIGHTS); the CRM and CTRM
 * Next stages are set on the same scale.
 */
export const CRM_STAGE_WEIGHTS: Record<string, number> = {
  Lead: 0.1,
  Contacted: 0.25,
  Quoted: 0.5,
  Negotiation: 0.75,
  Won: 1,
  Lost: 0,
}

export const CTRM_STAGE_WEIGHTS: Record<CtrmStage, number> = {
  identified: 0.05,
  contacted: 0.1,
  intro_call_booked: 0.25,
  demo_done: 0.4,
  evaluating: 0.5,
  decision_pending: 0.75,
  signed: 1,
  lost: 0,
}

export function salesStageWeight(stage: SalesStage): number {
  if (stage === 'signed') return 1
  if (stage === 'lost') return 0
  return PIPELINE_WEIGHTS[stage] ?? 0
}

const CRM_COLUMNS: Record<string, BoardColumn> = {
  Lead: 'new',
  Contacted: 'talking',
  Quoted: 'proposal',
  Negotiation: 'deciding',
  Won: 'won',
  Lost: 'lost',
}
const SALES_COLUMNS: Record<SalesStage, BoardColumn> = {
  lead: 'new',
  discovery_call: 'talking',
  quote_sent: 'proposal',
  signed: 'won',
  lost: 'lost',
}
const CTRM_COLUMNS: Record<CtrmStage, BoardColumn> = {
  identified: 'new',
  contacted: 'talking',
  intro_call_booked: 'talking',
  demo_done: 'proposal',
  evaluating: 'proposal',
  decision_pending: 'deciding',
  signed: 'won',
  lost: 'lost',
}

export type DealRow = {
  /** `<pipeline>:<id>`, unique across the three. */
  key: string
  pipeline: DealPipeline
  id: string
  account: string
  account_id: string | null
  /** What is being sold, in a few words. */
  deal: string
  stage: string
  stageLabel: string
  column: BoardColumn
  open: boolean
  /** AED. Null when there is nothing to value yet, or the role may not see it (CTRM commission). */
  value: number | null
  weighted: number | null
  next_action: string
  next_action_date: string | null
  overdue: boolean
  /** Whole days since the deal reached its stage. */
  days_in_stage: number
  owner_user_id: string | null
  /** The owner's name, or the CRM owner text when no team login matches it. */
  owner_label: string
  source: string
  /** Sheet notes from the native deal row. */
  notes: string
  /** CRM quotation reference (empty on sales / CTRM). */
  quote_ref: string
  /** Division code (01 to 06), or '' when it has none. */
  division: string
  link: string
}

export type MyDealsInput = {
  now: Date
  users: Pick<AppUser, 'id' | 'email' | 'name'>[]
  accounts: Pick<Account, 'id' | 'name' | 'source'>[]
  crm: (Pick<
    CrmEntry,
    | 'id'
    | 'company_name'
    | 'owner'
    | 'pipeline_stage'
    | 'next_action'
    | 'follow_up_date'
    | 'quote_ref'
    | 'notes'
    | 'updated_at'
    | 'created_at'
    | 'account_id'
  > & { stage_changed_at?: string | null })[]
  salesDeals: (Pick<
    SalesDeal,
    | 'id'
    | 'account_id'
    | 'stage'
    | 'source'
    | 'owner_user_id'
    | 'next_action'
    | 'next_action_date'
    | 'notes'
    | 'monthly_fee'
    | 'setup_fee'
    | 'discount_percent'
    | 'discount_months'
    | 'quote_sent_at'
    | 'signed_at'
    | 'created_at'
  > & { stage_changed_at?: string | null })[]
  ctrmDeals: (Pick<
    CtrmDeal,
    | 'id'
    | 'account_id'
    | 'stage'
    | 'source'
    | 'owner_user_id'
    | 'next_action'
    | 'next_action_date'
    | 'notes'
    | 'company_type'
    | 'created_at'
  > & { stage_changed_at?: string | null })[]
  ctrmStageChanges: Pick<CtrmStageChange, 'deal_id' | 'to_stage' | 'changed_at'>[]
  /** Empty for roles that may not see commission (RLS returns none anyway). */
  commissions: Pick<CtrmCommission, 'deal_id' | 'expected_commission'>[]
  quotations: Pick<Quotation, 'client' | 'reference_number' | 'status' | 'amount' | 'base_amount' | 'division_code'>[]
  /** Division the AI CRM work is filed under (Packages and rates); usually 03. */
  salesDivision: string
  /** False for staff and viewers: CTRM commission is never put on a row. */
  canSeeCommission: boolean
  /**
   * The CRM stages in board order, from Settings > Pipelines. Custom stages
   * are placed on the shared board next to the stage before them. Optional:
   * without it only the built in CRM stages are known.
   */
  crmStages?: readonly string[]
}

const OPEN_QUOTE = new Set(['Draft', 'Finalized', 'Sent'])
const round2 = (n: number) => roundAmount(n)
const today = (now: Date) => format(now, 'yyyy-MM-dd')

function daysSince(iso: string | null | undefined, now: Date): number {
  if (!iso) return 0
  return Math.max(0, differenceInCalendarDays(now, parseISO(String(iso))))
}

function quoteAed(q: Pick<Quotation, 'amount' | 'base_amount'>): number {
  const base = Number(q.base_amount)
  return base > 0 ? base : Number(q.amount) || 0
}

/** M3 bridge: linked CRM rows open Accounts; unlinked stay on the CRM sheet. */
export function crmDealLink(crmId: string, accountId: string | null | undefined): string {
  const aid = String(accountId || '').trim()
  return aid ? `/accounts/${aid}` : `/crm?edit=${crmId}`
}

export function buildDealRows(input: MyDealsInput): DealRow[] {
  const { now } = input
  const userName = new Map(input.users.map((u) => [u.id, u.name || u.email]))
  const userByName = new Map(
    input.users.filter((u) => u.name).map((u) => [u.name.trim().toLowerCase(), u]),
  )
  const account = new Map(input.accounts.map((a) => [a.id, a]))
  const owner = (id: string | null) => ({
    owner_user_id: id && userName.has(id) ? id : null,
    owner_label: (id && userName.get(id)) || '',
  })
  const isOverdue = (open: boolean, date: string | null) => open && Boolean(date) && String(date) < today(now)

  // Quotations per company, for CRM values and divisions.
  const quotesByCompany = new Map<string, typeof input.quotations>()
  for (const q of input.quotations) {
    const key = normalizeCompanyName(q.client)
    if (!key) continue
    quotesByCompany.set(key, [...(quotesByCompany.get(key) || []), q])
  }

  const rows: DealRow[] = []

  for (const c of input.crm) {
    const stage = c.pipeline_stage || 'Lead'
    const open = stage !== 'Won' && stage !== 'Lost'
    const quotes = quotesByCompany.get(normalizeCompanyName(c.company_name)) || []
    const counted = quotes.filter((q) => (stage === 'Won' ? q.status === 'Awarded' : OPEN_QUOTE.has(q.status)))
    const byRef = c.quote_ref ? quotes.find((q) => q.reference_number === c.quote_ref.trim()) : undefined
    const value = counted.length ? round2(counted.reduce((s, q) => s + quoteAed(q), 0)) : byRef ? round2(quoteAed(byRef)) : null
    const login = userByName.get(String(c.owner || '').trim().toLowerCase())
    const division = (byRef || counted[0] || quotes[0])?.division_code || ''
    const weight = CRM_STAGE_WEIGHTS[stage] ?? 0
    const accountId = c.account_id ? String(c.account_id) : null
    const accountName = (accountId && account.get(accountId)?.name) || c.company_name || 'CRM lead'
    rows.push({
      key: `crm:${c.id}`,
      pipeline: 'crm',
      id: c.id,
      account: accountName,
      account_id: accountId,
      deal: counted.length ? counted.map((q) => q.reference_number).join(', ') : c.quote_ref || 'CRM lead',
      stage,
      stageLabel: stage,
      column: crmColumnForStage(stage, input.crmStages),
      open,
      value,
      weighted: value === null ? null : round2(value * weight),
      next_action: c.next_action || '',
      next_action_date: c.follow_up_date,
      overdue: isOverdue(open, c.follow_up_date),
      days_in_stage: daysSince(c.stage_changed_at || c.updated_at || c.created_at, now),
      owner_user_id: login?.id ?? null,
      owner_label: login ? login.name : String(c.owner || ''),
      source: (accountId && account.get(accountId)?.source) || '',
      notes: c.notes || '',
      quote_ref: c.quote_ref || '',
      division,
      link: crmDealLink(c.id, accountId),
    })
  }

  for (const d of input.salesDeals) {
    const open = isOpenSalesDeal(d)
    const quoted = Number(d.monthly_fee) > 0 || Number(d.setup_fee) > 0
    const value = quoted ? quoteFirstYear(d) : null
    const since =
      d.stage_changed_at ||
      (d.stage === 'signed' ? d.signed_at : d.stage === 'quote_sent' ? d.quote_sent_at : null) ||
      d.created_at
    rows.push({
      key: `sales:${d.id}`,
      pipeline: 'sales',
      id: d.id,
      account: account.get(d.account_id)?.name || 'AI CRM prospect',
      account_id: d.account_id,
      deal: 'AI CRM',
      stage: d.stage,
      stageLabel: salesStageLabel(d.stage),
      column: SALES_COLUMNS[d.stage] ?? 'new',
      open,
      value,
      weighted: value === null ? null : round2(value * salesStageWeight(d.stage)),
      next_action: d.next_action || '',
      next_action_date: d.next_action_date,
      overdue: isOverdue(open, d.next_action_date),
      days_in_stage: daysSince(since, now),
      ...owner(d.owner_user_id),
      source: d.source || account.get(d.account_id)?.source || '',
      notes: d.notes || '',
      quote_ref: '',
      division: input.salesDivision,
      link: `/accounts/${d.account_id}`,
    })
  }

  // Latest move into the current stage, for deals saved before stage_changed_at existed.
  const movedAt = new Map<string, string>()
  for (const ch of input.ctrmStageChanges) {
    const k = `${ch.deal_id}:${ch.to_stage}`
    const seen = movedAt.get(k)
    if (!seen || ch.changed_at > seen) movedAt.set(k, ch.changed_at)
  }
  const commission = new Map(
    input.canSeeCommission ? input.commissions.map((c) => [c.deal_id, Number(c.expected_commission) || 0]) : [],
  )
  for (const d of input.ctrmDeals) {
    const open = isOpenCtrmDeal(d)
    const value = commission.has(d.id) && commission.get(d.id)! > 0 ? round2(commission.get(d.id)!) : null
    rows.push({
      key: `ctrm:${d.id}`,
      pipeline: 'ctrm',
      id: d.id,
      account: account.get(d.account_id)?.name || 'CTRM prospect',
      account_id: d.account_id,
      deal: 'CTRM Next introduction',
      stage: d.stage,
      stageLabel: ctrmStageLabel(d.stage),
      column: CTRM_COLUMNS[d.stage] ?? 'new',
      open,
      value,
      weighted: value === null ? null : round2(value * (CTRM_STAGE_WEIGHTS[d.stage] ?? 0)),
      next_action: d.next_action || '',
      next_action_date: d.next_action_date,
      overdue: isOverdue(open, d.next_action_date),
      days_in_stage: daysSince(d.stage_changed_at || movedAt.get(`${d.id}:${d.stage}`) || d.created_at, now),
      ...owner(d.owner_user_id),
      source: d.source || account.get(d.account_id)?.source || '',
      notes: d.notes || '',
      quote_ref: '',
      division: '',
      link: `/accounts/${d.account_id}`,
    })
  }

  return rows
}

/**
 * Board column for a CRM stage. Built in stages have a fixed column. A custom
 * stage added in Settings > Pipelines sits in the column of the nearest built
 * in stage before it in the stage order (so "Site visit" after "Contacted"
 * shows under Talking), and in New when nothing comes before it.
 */
export function crmColumnForStage(stage: string, orderedStages?: readonly string[]): BoardColumn {
  const known = CRM_COLUMNS[stage]
  if (known) return known
  const order = orderedStages || []
  const at = order.indexOf(stage)
  for (let i = at - 1; i >= 0; i -= 1) {
    const col = CRM_COLUMNS[order[i]]
    if (col && col !== 'won' && col !== 'lost') return col
  }
  return 'new'
}

export type DealFilters = {
  /** A user id, 'all', or 'none' for deals nobody owns. */
  owner: string
  pipeline: DealPipeline | 'all'
  source: string
  /** A division code, 'all', or 'none'. */
  division: string
  /** Show won and lost deals too. */
  showClosed: boolean
  /** A shared board column, or 'all'. Optional so older saved filters still work. */
  column?: BoardColumn | 'all'
}

export function filterDeals(rows: DealRow[], f: DealFilters): DealRow[] {
  return rows.filter((r) => {
    if (!f.showClosed && !r.open) return false
    if (f.pipeline !== 'all' && r.pipeline !== f.pipeline) return false
    if (f.owner === 'none' ? r.owner_user_id !== null : f.owner !== 'all' && r.owner_user_id !== f.owner) return false
    if (f.source !== 'all' && (r.source || '') !== f.source) return false
    if (f.division === 'none' ? r.division !== '' : f.division !== 'all' && r.division !== f.division) return false
    if (f.column && f.column !== 'all' && r.column !== f.column) return false
    return true
  })
}

/** Overdue first, then by next action date (no date last), then by name. */
export function sortDeals(rows: DealRow[]): DealRow[] {
  return [...rows].sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1
    const ad = a.next_action_date || '9999-12-31'
    const bd = b.next_action_date || '9999-12-31'
    if (ad !== bd) return ad.localeCompare(bd)
    return a.account.localeCompare(b.account)
  })
}

export type DealTotals = { count: number; value: number; weighted: number }

export function dealTotals(rows: DealRow[]): DealTotals {
  return {
    count: rows.length,
    value: round2(rows.reduce((s, r) => s + (r.value ?? 0), 0)),
    weighted: round2(rows.reduce((s, r) => s + (r.weighted ?? 0), 0)),
  }
}

/**
 * Shared writable fields on the unified Pipeline. Values stay pipeline-native
 * (quotes / commission); create/delete stay on the native screens.
 */
export type MyDealPatch = {
  next_action?: string
  next_action_date?: string | null
  /** Team user id; CRM maps this to the free-text `owner` name. */
  owner_user_id?: string | null
  /** Deal / CRM sheet notes (all pipelines). */
  notes?: string
  /** CRM sheet only: quotation reference on the My Day row. */
  quote_ref?: string
  /** Sales / CTRM sheet only: lead source. */
  source?: string
}

/** Resolve CRM's free-text owner from a team user id (or clear when null). */
export function crmOwnerText(
  ownerUserId: string | null | undefined,
  users: Pick<AppUser, 'id' | 'name'>[],
): string {
  if (ownerUserId == null || ownerUserId === '') return ''
  const u = users.find((x) => x.id === ownerUserId)
  return u?.name?.trim() || ''
}

/**
 * Merge a unified patch onto a DealRow for open-deal validation before write.
 * Does not invent missing fields — only overlays what the patch sets.
 */
export function applyMyDealPatchLocal(deal: DealRow, patch: MyDealPatch): DealRow {
  return {
    ...deal,
    next_action: patch.next_action !== undefined ? patch.next_action : deal.next_action,
    next_action_date:
      patch.next_action_date !== undefined ? patch.next_action_date : deal.next_action_date,
    owner_user_id: patch.owner_user_id !== undefined ? patch.owner_user_id : deal.owner_user_id,
    source: patch.source !== undefined ? patch.source : deal.source,
    notes: patch.notes !== undefined ? patch.notes : deal.notes,
    quote_ref: patch.quote_ref !== undefined ? patch.quote_ref : deal.quote_ref,
  }
}

/** The distinct sources on the rows, for the filter. */
export function dealSources(rows: DealRow[]): string[] {
  return [...new Set(rows.map((r) => r.source).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/** Canonical stage written when a deal is dropped onto a shared board column. */
export const CRM_STAGE_FOR_COLUMN: Record<BoardColumn, string> = {
  new: 'Lead',
  talking: 'Contacted',
  proposal: 'Quoted',
  deciding: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
}

export const SALES_STAGE_FOR_COLUMN: Record<BoardColumn, SalesStage> = {
  new: 'lead',
  talking: 'discovery_call',
  proposal: 'quote_sent',
  deciding: 'quote_sent',
  won: 'signed',
  lost: 'lost',
}

export const CTRM_STAGE_FOR_COLUMN: Record<BoardColumn, CtrmStage> = {
  new: 'identified',
  talking: 'contacted',
  proposal: 'evaluating',
  deciding: 'decision_pending',
  won: 'signed',
  lost: 'lost',
}

export function targetStageForColumn(pipeline: DealPipeline, column: BoardColumn): string {
  if (pipeline === 'crm') return CRM_STAGE_FOR_COLUMN[column]
  if (pipeline === 'sales') return SALES_STAGE_FOR_COLUMN[column]
  return CTRM_STAGE_FOR_COLUMN[column]
}

/** Stages the user can pick on the unified board for one pipeline. */
export function stagesForPipeline(
  pipeline: DealPipeline,
  crmStages?: readonly string[],
): { value: string; label: string }[] {
  if (pipeline === 'crm') {
    const list = crmStages && crmStages.length ? [...crmStages] : ['Lead', 'Contacted', 'Quoted', 'Negotiation']
    // Won and Lost are always offered, last, so a deal can always be closed.
    const open = list.filter((s) => s !== 'Won' && s !== 'Lost')
    return [...open, 'Won', 'Lost'].map((s) => ({ value: s, label: s }))
  }
  if (pipeline === 'sales') {
    return (['lead', 'discovery_call', 'quote_sent', 'signed', 'lost'] as SalesStage[]).map((s) => ({
      value: s,
      label: salesStageLabel(s),
    }))
  }
  return (
    [
      'identified',
      'contacted',
      'intro_call_booked',
      'demo_done',
      'evaluating',
      'decision_pending',
      'signed',
      'lost',
    ] as CtrmStage[]
  ).map((s) => ({ value: s, label: ctrmStageLabel(s) }))
}

/**
 * The stage picker for one deal. Always holds the deal's own stage, even when
 * it was switched off in Settings, so the picker never shows a stage the deal
 * is not in (and a stray change cannot move it by accident).
 */
export function stageOptionsForDeal(
  deal: Pick<DealRow, 'pipeline' | 'stage' | 'stageLabel'>,
  crmStages?: readonly string[],
): { value: string; label: string }[] {
  const options = stagesForPipeline(deal.pipeline, crmStages)
  if (deal.stage && !options.some((o) => o.value === deal.stage)) {
    return [{ value: deal.stage, label: deal.stageLabel || deal.stage }, ...options]
  }
  return options
}

/**
 * The next open stage after the deal's own, for the one tap "Next" button on
 * touch screens. Null when the deal is closed or already in its last open
 * stage (winning or losing always goes through the picker, which asks why).
 */
export function nextOpenStage(
  deal: Pick<DealRow, 'pipeline' | 'stage' | 'open'>,
  crmStages?: readonly string[],
): { value: string; label: string } | null {
  if (!deal.open) return null
  const open = stagesForPipeline(deal.pipeline, crmStages).filter(
    (s) => !['Won', 'Lost', 'signed', 'lost'].includes(s.value),
  )
  const at = open.findIndex((s) => s.value === deal.stage)
  if (at < 0 || at >= open.length - 1) return null
  return open[at + 1]
}

/** Deals per shared board column, for the stage chips on phones and tablets. */
export function columnCounts(rows: Pick<DealRow, 'column'>[]): Record<BoardColumn, number> {
  const counts: Record<BoardColumn, number> = { new: 0, talking: 0, proposal: 0, deciding: 0, won: 0, lost: 0 }
  for (const r of rows) counts[r.column] += 1
  return counts
}

/** The total line above the deals, without "AED 0.00" when nothing has a value yet. */
export function dealTotalsLine(t: DealTotals, formatMoney: (n: number) => string): string {
  const count = `${t.count} ${t.count === 1 ? 'deal' : 'deals'}`
  if (!t.value && !t.weighted) return `${count}, no values yet.`
  return `${count}, ${formatMoney(t.value)} in value, ${formatMoney(t.weighted)} weighted.`
}
