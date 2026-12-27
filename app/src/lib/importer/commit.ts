/**
 * Save prepared import rows. Every write goes through the signed in person's
 * own session, so row level security (and the tenant lock) decides what is
 * allowed: an import can only ever land in the importer's own workspace.
 */
import { db } from '../db'
import type { CrmContact } from '../types'
import { toCsv } from './csv'
import { markDuplicates, nameKey, phoneKey, type ExistingRow, type ImportSummary, type PreparedRow } from './rows'
import type { ImportTarget } from './targets'

export type DuplicateMode = 'skip' | 'update'
export type RowOutcome = { line: number; status: 'imported' | 'updated' | 'skipped' | 'failed'; error?: string }

type ClientRow = { id: string; company_name: string; email: string; mobile: string; contacts: CrmContact[] | null }

const PAGE = 1000

async function readAll<T>(table: string, columns: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const q = db.from(table).select(columns)
    // Local mode (IndexedDB) has no paging: it returns everything at once.
    if (typeof q.range !== 'function') {
      const { data, error } = await q
      if (error) throw new Error(error.message)
      return (data || []) as T[]
    }
    const { data, error } = await q.range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data || []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

/** Saved rows to check duplicates against. */
export async function loadExisting(target: ImportTarget): Promise<ExistingRow[]> {
  if (target.table === 'products') {
    const rows = await readAll<{ id: string; sku: string; name: string }>('products', 'id, sku, name')
    return rows.map((r) => ({ id: r.id, name: r.name, sku: r.sku }))
  }
  if (target.table === 'crm') {
    const rows = await readAll<{ id: string; company_name: string; email_phone: string; mobile_number: string }>('crm', 'id, company_name, email_phone, mobile_number')
    return rows.map((r) => ({ id: r.id, name: r.company_name, email: r.email_phone, phone: r.mobile_number }))
  }
  const clients = await readAll<ClientRow>('clients', 'id, company_name, email, mobile, contacts')
  if (target.id === 'contacts') {
    // Contacts collide on their own email / phone within any client.
    return clients.flatMap((c) => (c.contacts || []).map((p) => ({ id: c.id, name: '', email: p.email, phone: p.phone })))
  }
  return clients.map((r) => ({ id: r.id, name: r.company_name, email: r.email, phone: r.mobile }))
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function onlyFilled(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== '' && v !== undefined && v !== null))
}

async function insertOne(table: string, row: Record<string, unknown>): Promise<string> {
  const { error } = await db.from(table).insert(row)
  return error ? error.message || 'Could not save' : ''
}

/**
 * Save the rows. Rows with errors fail, duplicates are skipped or update the
 * saved row (mode), the rest are inserted. Returns one outcome per row.
 */
export async function commitImport(
  target: ImportTarget,
  prepared: PreparedRow[],
  mode: DuplicateMode,
  onProgress?: (done: number, total: number) => void,
): Promise<{ outcomes: RowOutcome[]; summary: ImportSummary }> {
  const existing = await loadExisting(target)
  const rows = markDuplicates(target, prepared, existing)
  const outcomes: RowOutcome[] = []
  const clientsByName = target.id === 'contacts' ? await clientIndex() : null

  let i = 0
  for (const row of rows) {
    i++
    if (row.errors.length) {
      outcomes.push({ line: row.line, status: 'failed', error: row.errors.join('; ') })
    } else if (row.duplicateOf && (mode === 'skip' || row.duplicateOf === 'file')) {
      outcomes.push({ line: row.line, status: 'skipped', error: row.duplicateOf === 'file' ? 'Repeated in this file' : 'Already saved' })
    } else if (target.id === 'contacts') {
      outcomes.push(await saveContact(row, clientsByName as Map<string, ClientRow>, mode))
    } else if (row.duplicateOf) {
      const { error } = await db.from(target.table).update(onlyFilled(row.record)).eq('id', row.duplicateOf)
      outcomes.push(error ? { line: row.line, status: 'failed', error: error.message } : { line: row.line, status: 'updated' })
    } else {
      const record = { ...row.record, id: newId() }
      const error = await insertOne(target.table, record)
      outcomes.push(error ? { line: row.line, status: 'failed', error } : { line: row.line, status: 'imported' })
    }
    if (i % 10 === 0 || i === rows.length) onProgress?.(i, rows.length)
  }

  const summary: ImportSummary = { imported: 0, updated: 0, skipped: 0, failed: 0 }
  for (const o of outcomes) summary[o.status === 'imported' ? 'imported' : o.status === 'updated' ? 'updated' : o.status === 'skipped' ? 'skipped' : 'failed']++
  return { outcomes, summary }
}

async function clientIndex(): Promise<Map<string, ClientRow>> {
  const clients = await readAll<ClientRow>('clients', 'id, company_name, email, mobile, contacts')
  return new Map(clients.map((c) => [nameKey(c.company_name), c]))
}

async function saveContact(row: PreparedRow, clients: Map<string, ClientRow>, mode: DuplicateMode): Promise<RowOutcome> {
  const r = row.record
  const company = String(r.company_name)
  const contact: CrmContact = {
    id: newId(),
    name: String(r.name || ''),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    role: String(r.role || ''),
  }
  let client = clients.get(nameKey(company))
  if (!client) {
    const fresh = { id: newId(), company_name: company, primary_contact: contact.name, email: contact.email, mobile: contact.phone, contacts: [contact] }
    const error = await insertOne('clients', fresh)
    if (error) return { line: row.line, status: 'failed', error }
    clients.set(nameKey(company), fresh)
    return { line: row.line, status: 'imported' }
  }
  const list = [...(client.contacts || [])]
  const match = list.findIndex((c) => (contact.email && c.email?.toLowerCase() === contact.email) || (phoneKey(contact.phone) && phoneKey(c.phone) === phoneKey(contact.phone)))
  if (match >= 0 && mode === 'skip') return { line: row.line, status: 'skipped', error: 'Already saved' }
  if (match >= 0) list[match] = { ...list[match], ...onlyFilled(contact as unknown as Record<string, unknown>), id: list[match].id }
  else list.push(contact)
  const { error } = await db.from('clients').update({ contacts: list }).eq('id', client.id)
  if (error) return { line: row.line, status: 'failed', error: error.message }
  client = { ...client, contacts: list }
  clients.set(nameKey(company), client)
  return { line: row.line, status: match >= 0 ? 'updated' : 'imported' }
}

/** The rows that did not import, with the reason, as a CSV to fix and re-upload. */
export function errorCsv(headers: string[], rows: string[][], outcomes: RowOutcome[]): string {
  const bad = outcomes.filter((o) => o.status === 'failed')
  return toCsv([...headers, 'Error'], bad.map((o) => [...(rows[o.line - 2] || []), o.error || '']))
}

/** Template with the target's columns and one example row. */
export function templateCsv(target: ImportTarget): string {
  return toCsv(target.fields.map((f) => f.label), [target.fields.map((f) => target.example[f.key] || '')])
}

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const blob = new Blob(['\uFEFF', text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
