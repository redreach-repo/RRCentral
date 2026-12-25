import { db } from './db'
import { latest, type DeskDeal, type DeskOutreach } from './salesDesk'

/**
 * Sales Desk loads (HighMast Phase 3D). Reads only, from tables that already
 * exist, so the page works on the live database with no new SQL. Each source
 * fails soft: a table this person cannot read just comes back empty.
 */

type Row = Record<string, unknown>
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const accountName = (r: Row) => {
  const a = r.accounts as { name?: string } | { name?: string }[] | null | undefined
  return (Array.isArray(a) ? a[0]?.name : a?.name) || 'Deal'
}

async function rows(build: () => PromiseLike<{ data: unknown; error: unknown }>): Promise<{ rows: Row[]; ok: boolean }> {
  try {
    const res = await build()
    if (res.error) return { rows: [], ok: false }
    return { rows: (res.data || []) as Row[], ok: true }
  } catch {
    return { rows: [], ok: false }
  }
}

export async function loadDeskDeals(): Promise<DeskDeal[]> {
  const [crm, sales, ctrm] = await Promise.all([
    rows(() =>
      db
        .from('crm')
        .select('id, company_name, pipeline_stage, owner, next_action, follow_up_date, updated_at, stage_changed_at')
        .is('deleted_at', null)
        .limit(2000),
    ),
    rows(() =>
      db
        .from('sales_deals')
        .select('id, stage, owner_user_id, next_action, next_action_date, last_touch_at, updated_at, stage_changed_at, accounts(name)')
        .is('deleted_at', null)
        .limit(2000),
    ),
    rows(() =>
      db
        .from('ctrm_deals')
        .select('id, stage, owner_user_id, next_action, next_action_date, last_touch_at, updated_at, stage_changed_at, accounts(name)')
        .is('deleted_at', null)
        .limit(2000),
    ),
  ])
  const out: DeskDeal[] = []
  for (const r of crm.rows)
    out.push({
      kind: 'company',
      id: s(r.id),
      name: s(r.company_name) || 'Company',
      stage: s(r.pipeline_stage),
      owner: s(r.owner),
      next_action: s(r.next_action),
      next_action_date: (r.follow_up_date as string | null) || null,
      last_activity: latest(r.updated_at as string, r.stage_changed_at as string),
    })
  for (const [kind, list] of [
    ['ai_crm', sales.rows],
    ['ctrm_next', ctrm.rows],
  ] as const)
    for (const r of list)
      out.push({
        kind,
        id: s(r.id),
        name: accountName(r),
        stage: s(r.stage),
        owner: s(r.owner_user_id),
        next_action: s(r.next_action),
        next_action_date: (r.next_action_date as string | null) || null,
        last_activity: latest(r.last_touch_at as string, r.updated_at as string, r.stage_changed_at as string),
      })
  return out
}

/** Outreach messages from the last 60 days, and the daily cap. `available` is false when this person cannot read outreach. */
export async function loadDeskOutreach(todayIso: string): Promise<{ messages: DeskOutreach[]; quota: number; available: boolean }> {
  const since = new Date(Date.parse(`${todayIso}T00:00:00Z`) - 60 * 86_400_000).toISOString()
  const [msgs, settings] = await Promise.all([
    rows(() =>
      db
        .from('outreach_messages')
        .select('id, company, to_email, to_name, subject, status, sent_at, created_at, updated_at, sender_id')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(3000),
    ),
    rows(() => db.from('outreach_settings').select('daily_cap').is('deleted_at', null).limit(1)),
  ])
  return {
    messages: msgs.rows as unknown as DeskOutreach[],
    quota: Number(settings.rows[0]?.daily_cap) || 0,
    available: msgs.ok,
  }
}

/** app_users id to display name, for the owner column. */
export async function loadUserNames(): Promise<Map<string, string>> {
  const res = await rows(() => db.from('app_users').select('id, name, email'))
  return new Map(res.rows.map((r) => [s(r.id), s(r.name) || s(r.email)]))
}
