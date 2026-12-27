/**
 * Field Handover data: samples and their items, handover media in the
 * private handover-media bucket (uploaded straight from the browser), drop-off
 * links, receipts and the AI helpers. Tables come from
 * supabase/migrations/20261374090000_field_handover.sql.
 */
import { db } from '../db'
import { isMissingRelationError } from '../errors'
import { getSupabaseClient, isSupabaseConfigured } from '../supabaseConfig'
import { FunctionError, invokeFn } from '../phase4/invoke'
import {
  HANDOVER_BUCKET,
  makeHandoverToken,
  sha256Hex,
  tokenExpiry,
  type HandoverTarget,
  type ParsedItem,
  type SampleStatus,
} from './fieldHandover'

export type SampleItem = {
  id: string
  sample_loan_id: string
  item_name: string
  unit_value_aed: number | null
  qty_given: number
  qty_returned: number
  qty_held_for_order: number
  qty_adjusted_in_order: number
  qty_kept_billed: number
  qty_lost: number
  return_condition: 'good' | 'damaged' | 'missing' | null
  returned_at: string | null
  item_notes: string | null
  sort_order: number
}

export type SampleLoan = {
  id: string
  tenant_id: string
  sample_code: string
  client_id: string | null
  deal_id: string | null
  division: string
  contact_name: string
  contact_email: string | null
  contact_phone: string | null
  recipient_name: string
  handed_over_by: string
  site_location: string
  estimated_value_aed: number | null
  given_at: string
  return_due_date: string
  returned_at: string | null
  status: SampleStatus
  adjusted_document_type: 'quote' | 'delivery_note' | 'invoice' | null
  adjusted_document_id: string | null
  notes: string
  handover_photo_paths: string[]
  handover_signature_path: string | null
  handover_signed_at: string | null
  handover_gps: Record<string, unknown> | null
  return_photo_paths: string[]
  return_signature_path: string | null
  return_signed_at: string | null
  return_condition: 'good' | 'damaged' | 'missing' | null
  receipt_emailed_at: string | null
  receipt_emailed_to: string | null
  client_action_status: 'approved_for_quote' | 'ready_for_pickup' | null
  client_action_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  clients?: { company_name: string } | null
  sample_loan_items?: SampleItem[]
}

export class HandoverNotReady extends Error {}

export const NEEDS_CLOUD = 'Samples and signed handovers need the cloud connection (Supabase).'
export const NEEDS_SQL = 'Run the Field Handover SQL (20261374090000_field_handover.sql) on the database first.'

function check<T>(res: { data: T; error: unknown }, fallback: string): T {
  if (res.error) {
    if (isMissingRelationError(res.error)) throw new HandoverNotReady(NEEDS_SQL)
    const m = (res.error as { message?: string }).message
    throw new Error(m || fallback)
  }
  return res.data
}

export function clientName(s: Pick<SampleLoan, 'clients' | 'contact_name'>): string {
  return s.clients?.company_name || s.contact_name || 'Client'
}

export async function listSamples(): Promise<SampleLoan[]> {
  if (!isSupabaseConfigured()) throw new HandoverNotReady(NEEDS_CLOUD)
  const rows = check(
    await db
      .from('sample_loans')
      .select('*, clients(company_name), sample_loan_items(*)')
      .order('created_at', { ascending: false })
      .limit(500),
    'Could not load samples',
  ) as SampleLoan[]
  for (const r of rows) r.sample_loan_items = [...(r.sample_loan_items || [])].sort((a, b) => a.sort_order - b.sort_order)
  return rows
}

export async function getSample(id: string): Promise<SampleLoan | null> {
  const row = check(
    await db.from('sample_loans').select('*, clients(company_name), sample_loan_items(*)').eq('id', id).maybeSingle(),
    'Could not load the sample',
  ) as SampleLoan | null
  if (row) row.sample_loan_items = [...(row.sample_loan_items || [])].sort((a, b) => a.sort_order - b.sort_order)
  return row
}

export type NewSample = {
  client_id: string | null
  deal_id?: string | null
  contact_name: string
  contact_email: string | null
  contact_phone: string | null
  recipient_name: string
  handed_over_by: string
  site_location: string
  estimated_value_aed: number | null
  return_due_date: string
  notes?: string
  items: Array<{ item_name: string; qty: number; unit_value_aed: number | null }>
}

export async function createSample(input: NewSample): Promise<SampleLoan> {
  const { items, ...loan } = input
  const row = check(
    await db.from('sample_loans').insert({ ...loan, notes: loan.notes || '' }).select('*').single(),
    'Could not log the sample',
  ) as SampleLoan
  const lines = items
    .filter((i) => i.item_name.trim() && i.qty > 0)
    .map((i, idx) => ({ sample_loan_id: row.id, item_name: i.item_name.trim(), qty_given: i.qty, unit_value_aed: i.unit_value_aed, sort_order: idx }))
  if (lines.length) check(await db.from('sample_loan_items').insert(lines), 'Could not save the sample items')
  return (await getSample(row.id)) || row
}

export async function updateSample(id: string, patch: Partial<SampleLoan>): Promise<void> {
  check(await db.from('sample_loans').update(patch).eq('id', id), 'Could not save the sample')
}

export async function saveItemQuantities(items: SampleItem[]): Promise<void> {
  for (const i of items) {
    check(
      await db
        .from('sample_loan_items')
        .update({
          qty_returned: i.qty_returned,
          qty_held_for_order: i.qty_held_for_order,
          qty_adjusted_in_order: i.qty_adjusted_in_order,
          qty_kept_billed: i.qty_kept_billed,
          qty_lost: i.qty_lost,
          return_condition: i.return_condition,
        })
        .eq('id', i.id),
      'Could not save the quantities',
    )
  }
}

export async function linkSampleToDocument(id: string, type: 'quote' | 'delivery_note' | 'invoice', docId: string): Promise<void> {
  await updateSample(id, { adjusted_document_type: type, adjusted_document_id: docId.slice(0, 80) })
}

// ------------------------------------------------------------------ media

/** Upload straight from the browser to the private bucket (never through Vercel). */
export async function uploadHandoverFile(path: string, blob: Blob, contentType: string): Promise<void> {
  if (!isSupabaseConfigured()) throw new HandoverNotReady(NEEDS_CLOUD)
  const { error } = await getSupabaseClient().storage.from(HANDOVER_BUCKET).upload(path, blob, { contentType, upsert: false, cacheControl: '31536000' })
  // A retry after a dropped connection: the first attempt may have landed.
  if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message || 'Upload failed')
}

/** Short-lived signed URLs (default 10 minutes) for thumbnails. */
export async function signedHandoverUrls(paths: string[], seconds = 600): Promise<Record<string, string>> {
  const list = paths.filter(Boolean)
  if (!list.length || !isSupabaseConfigured()) return {}
  const { data } = await getSupabaseClient().storage.from(HANDOVER_BUCKET).createSignedUrls(list, seconds)
  const out: Record<string, string> = {}
  for (const r of data || []) if (r.path && r.signedUrl) out[r.path] = r.signedUrl
  return out
}

/** Upload with the drop-off link's one-time signed URL (driver page, no sign in). */
export async function uploadToSignedUrl(path: string, token: string, blob: Blob, contentType: string): Promise<void> {
  if (!isSupabaseConfigured()) throw new HandoverNotReady(NEEDS_CLOUD)
  const { error } = await getSupabaseClient().storage.from(HANDOVER_BUCKET).uploadToSignedUrl(path, token, blob, { contentType })
  if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message || 'Upload failed')
}

// ------------------------------------------------------------------ links

export function appOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : 'https://highmast.redreach.ae'
}

/** A single-use, 48 hour Driver / Courier Drop-Off Link. Only its SHA-256 is stored. */
export async function createDropoffLink(targetType: HandoverTarget, targetId: string, stage: 'handover' | 'return' = 'handover'): Promise<{ url: string; expiresAt: string }> {
  if (!isSupabaseConfigured()) throw new HandoverNotReady(NEEDS_CLOUD)
  const token = makeHandoverToken()
  const expiresAt = tokenExpiry('driver_dropoff')
  check(
    await db.from('handover_tokens').insert({
      token_hash: await sha256Hex(token),
      purpose: 'driver_dropoff',
      target_type: targetType,
      target_id: targetId,
      stage,
      expires_at: expiresAt,
    }),
    'Could not make the drop-off link',
  )
  return { url: `${appOrigin()}/dropoff#t=${token}`, expiresAt }
}

export async function receiptLink(targetType: HandoverTarget, targetId: string, stage: 'handover' | 'return' = 'handover'): Promise<string> {
  const r = await invokeFn<{ url: string }>('field-handover', { action: 'receipt_link', target_type: targetType, target_id: targetId, stage })
  return r.url
}

export async function sendReceiptEmail(opts: {
  targetType: HandoverTarget
  targetId: string
  stage?: 'handover' | 'return'
  to: string
  cc?: string
}): Promise<{ url: string; sent_to: string }> {
  return invokeFn('field-handover', {
    action: 'send_receipt',
    target_type: opts.targetType,
    target_id: opts.targetId,
    stage: opts.stage || 'handover',
    to: opts.to,
    cc: opts.cc || '',
  })
}

// ------------------------------------------------------------------ AI helpers

let aiEnabled: Promise<boolean> | null = null
export function aiHelpersEnabled(): Promise<boolean> {
  if (!isSupabaseConfigured()) return Promise.resolve(false)
  if (!aiEnabled) {
    aiEnabled = invokeFn<{ enabled: boolean }>('field-handover', { action: 'ai_status' })
      .then((r) => r.enabled === true)
      .catch(() => false)
  }
  return aiEnabled
}

export async function aiItemsFromSpeech(text: string): Promise<{ items: ParsedItem[]; ai: boolean }> {
  return invokeFn('field-handover', { action: 'ai_items', text })
}

export async function aiItemsFromPhoto(base64: string, type: string): Promise<ParsedItem[]> {
  try {
    const r = await invokeFn<{ items: ParsedItem[] }>('field-handover', { action: 'ai_photo', image_base64: base64, image_type: type })
    return r.items || []
  } catch (e) {
    if (e instanceof FunctionError && e.status === 409) aiEnabled = Promise.resolve(false)
    throw e
  }
}

// ------------------------------------------------------------------ clients and held samples

export type ClientPick = { id: string; company_name: string; primary_contact: string; email: string; mobile: string }

export async function searchClients(q: string): Promise<ClientPick[]> {
  let query = db.from('clients').select('id, company_name, primary_contact, email, mobile').order('company_name').limit(20)
  const t = q.trim()
  if (t) query = query.ilike('company_name', `%${t.replace(/[%_]/g, '')}%`)
  const { data } = await query
  return ((data || []) as ClientPick[]).filter((c) => c.company_name)
}

export async function clientsByIds(ids: string[]): Promise<ClientPick[]> {
  if (!ids.length) return []
  const { data } = await db.from('clients').select('id, company_name, primary_contact, email, mobile').in('id', ids)
  return (data || []) as ClientPick[]
}

export type HeldLine = { sample: SampleLoan; item: SampleItem; qty: number }

/** Items a client still holds "for order", matched by client id or name. Empty before the SQL runs. */
export async function heldSampleLines(opts: { clientId?: string | null; clientName?: string | null }): Promise<HeldLine[]> {
  if (!isSupabaseConfigured() || (!opts.clientId && !opts.clientName?.trim())) return []
  let ids: string[] = opts.clientId ? [opts.clientId] : []
  if (!ids.length && opts.clientName) {
    const { data } = await db.from('clients').select('id').ilike('company_name', opts.clientName.trim().replace(/[%_]/g, ''))
    ids = ((data || []) as Array<{ id: string }>).map((c) => c.id)
  }
  if (!ids.length) return []
  const res = await db
    .from('sample_loans')
    .select('*, clients(company_name), sample_loan_items(*)')
    .in('client_id', ids)
    .in('status', ['held_for_order', 'partially_returned'])
  if (res.error) return []
  const out: HeldLine[] = []
  for (const s of (res.data || []) as SampleLoan[]) {
    for (const i of s.sample_loan_items || []) if (i.qty_held_for_order > 0) out.push({ sample: s, item: i, qty: i.qty_held_for_order })
  }
  return out
}

export async function adjustHeldInOrder(lines: HeldLine[], docType: 'delivery_note' | 'invoice' | 'quote', docId: string): Promise<number> {
  const moves = lines.map((l) => ({ item_id: l.item.id, qty: l.qty }))
  const { data, error } = await db.rpc('rr_sample_adjust_in_order', { p_moves: moves, p_doc_type: docType, p_doc_id: docId })
  if (error) throw new Error(error.message || 'Could not adjust the samples')
  return Number(data) || 0
}

/** Samples still out per client (for the Samples out badge on client and deal views). */
export async function samplesOutCount(clientId: string): Promise<number> {
  return (await samplesOutFor({ clientId })).count
}

/** Same, for a deal: samples logged on the deal, or for the client of the same name. */
export async function samplesOutFor(opts: { clientId?: string | null; dealId?: string | null; clientName?: string | null }): Promise<{ count: number; clientId: string | null }> {
  if (!isSupabaseConfigured()) return { count: 0, clientId: null }
  let clientId = opts.clientId || null
  if (!clientId && opts.clientName?.trim()) {
    const { data } = await db.from('clients').select('id').ilike('company_name', opts.clientName.trim().replace(/[%_]/g, '')).limit(1)
    clientId = ((data || []) as Array<{ id: string }>)[0]?.id || null
  }
  const ors = [clientId ? `client_id.eq.${clientId}` : '', opts.dealId ? `deal_id.eq.${opts.dealId}` : ''].filter(Boolean)
  if (!ors.length) return { count: 0, clientId }
  const { count, error } = await db
    .from('sample_loans')
    .select('id', { count: 'exact', head: true })
    .or(ors.join(','))
    .in('status', ['out', 'partially_returned', 'held_for_order'])
  return { count: error ? 0 : count || 0, clientId }
}
