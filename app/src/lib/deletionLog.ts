import { db } from './db'
import { isMissingRelationError, isUndefinedColumnError } from './errors'

export type DeletionEntity = 'invoice' | 'quotation'

export type DeletionLogEntry = {
  id: string
  entity: DeletionEntity
  record_id: string
  reference: string
  client_name: string
  reason: string
  deleted_by: string
  snapshot: Record<string, unknown>
  restored_at?: string | null
  restored_by?: string
  created_at: string
}

export type SoftDeleteDocInput = {
  entity: DeletionEntity
  id: string
  reference: string
  clientName: string
  reason: string
  deletedBy: string
  snapshot?: Record<string, unknown>
}

const TABLE_FOR: Record<DeletionEntity, 'invoices' | 'quotations'> = {
  invoice: 'invoices',
  quotation: 'quotations',
}

/** Trim and require at least 3 characters so empty / whitespace reasons are rejected. */
export function normalizeDeletionReason(raw: string): string {
  return String(raw || '').trim().replace(/\s+/g, ' ')
}

export function deletionReasonProblem(raw: string): string | null {
  const reason = normalizeDeletionReason(raw)
  if (reason.length < 3) return 'Write a short reason (at least 3 characters).'
  if (reason.length > 500) return 'Keep the reason under 500 characters.'
  return null
}

export async function recordDeletionLog(input: SoftDeleteDocInput): Promise<DeletionLogEntry | null> {
  const reason = normalizeDeletionReason(input.reason)
  const problem = deletionReasonProblem(reason)
  if (problem) throw new Error(problem)

  const row = {
    entity: input.entity,
    record_id: input.id,
    reference: input.reference || '',
    client_name: input.clientName || '',
    reason,
    deleted_by: input.deletedBy || '',
    snapshot: input.snapshot || {},
  }

  const { data, error } = await db.from('deletion_log').insert(row).select('*').maybeSingle()
  if (error) {
    if (isMissingRelationError(error)) {
      console.warn('deletion_log table missing; archive continues without the dedicated log')
      return null
    }
    throw error
  }
  return (data || null) as DeletionLogEntry | null
}

export async function markDeletionRestored(opts: {
  entity: DeletionEntity
  recordId: string
  restoredBy: string
}): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await db
    .from('deletion_log')
    .update({ restored_at: now, restored_by: opts.restoredBy || '' })
    .eq('entity', opts.entity)
    .eq('record_id', opts.recordId)
    .is('restored_at', null)
  if (error && !isMissingRelationError(error)) {
    console.warn('Could not mark deletion_log restored:', error.message)
  }
}

/**
 * Soft-archive an invoice or quotation with a required reason.
 * Throws if soft-delete columns are missing so callers can fall back to a hard delete.
 */
export async function softDeleteDocument(
  input: SoftDeleteDocInput,
): Promise<{ reason: string }> {
  const reason = normalizeDeletionReason(input.reason)
  const problem = deletionReasonProblem(reason)
  if (problem) throw new Error(problem)

  const table = TABLE_FOR[input.entity]
  const now = new Date().toISOString()
  const softPayload: Record<string, unknown> = {
    deleted_at: now,
    deletion_reason: reason,
    deleted_by: input.deletedBy || '',
    updated_at: now,
  }
  if (input.entity === 'quotation') softPayload.updated_by = input.deletedBy || ''

  let { error } = await db.from(table).update(softPayload).eq('id', input.id)
  if (error && isUndefinedColumnError(error)) {
    // Older DBs may only have deleted_at (no reason columns yet).
    ;({ error } = await db
      .from(table)
      .update({ deleted_at: now, updated_at: now })
      .eq('id', input.id))
  }
  if (error) throw error

  await recordDeletionLog({ ...input, reason })
  return { reason }
}

export async function restoreSoftDeletedDocument(opts: {
  entity: DeletionEntity
  id: string
  restoredBy: string
}): Promise<void> {
  const table = TABLE_FOR[opts.entity]
  const now = new Date().toISOString()
  const payload: Record<string, unknown> = {
    deleted_at: null,
    deletion_reason: '',
    deleted_by: '',
    updated_at: now,
  }
  if (opts.entity === 'quotation') payload.updated_by = opts.restoredBy || ''

  let { error } = await db.from(table).update(payload).eq('id', opts.id)
  if (error && isUndefinedColumnError(error)) {
    ;({ error } = await db.from(table).update({ deleted_at: null, updated_at: now }).eq('id', opts.id))
  }
  if (error) throw error
  await markDeletionRestored({
    entity: opts.entity,
    recordId: opts.id,
    restoredBy: opts.restoredBy,
  })
}

export async function loadDeletionLog(opts?: {
  entity?: DeletionEntity | ''
  limit?: number
}): Promise<DeletionLogEntry[]> {
  let q = db.from('deletion_log').select('*').order('created_at', { ascending: false })
  if (opts?.entity) q = q.eq('entity', opts.entity)
  q = q.limit(opts?.limit ?? 200)
  const { data, error } = await q
  if (error) {
    if (isMissingRelationError(error)) return []
    throw error
  }
  return (data || []) as DeletionLogEntry[]
}

export function deletionLogCsvRows(rows: DeletionLogEntry[]): string[][] {
  return [
    ['when', 'entity', 'reference', 'client', 'reason', 'deleted_by', 'restored_at', 'restored_by'],
    ...rows.map((r) => [
      r.created_at || '',
      r.entity,
      r.reference || '',
      r.client_name || '',
      r.reason || '',
      r.deleted_by || '',
      r.restored_at || '',
      r.restored_by || '',
    ]),
  ]
}
