/**
 * Mapped rows to clean records, with row-level errors, and the duplicate
 * check (email, phone, exact company name) against what is already saved.
 */
import { PIPELINE_STAGES } from '../config'
import { roundAmount } from '../money/index'
import type { ColumnMapping } from './mapping'
import type { ImportField, ImportTarget } from './targets'
import { excelSerialToIsoDate } from './xlsx'

export type ImportRecord = Record<string, string | number>
export type PreparedRow = {
  /** 1-based line in the file (header is line 1). */
  line: number
  record: ImportRecord
  errors: string[]
  duplicateOf?: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function parseNumber(raw: string): number | null {
  const s = raw.replace(/[^\d.,()-]/g, '')
  if (!s) return null
  const negative = /^\(.*\)$/.test(s) || s.startsWith('-')
  let n = s.replace(/[()-]/g, '')
  // 1.234,56 (European) vs 1,234.56
  if (/,\d{1,2}$/.test(n) && n.includes('.')) n = n.replace(/\./g, '').replace(',', '.')
  else if (/^\d+,\d{1,2}$/.test(n)) n = n.replace(',', '.')
  else n = n.replace(/,/g, '')
  const v = Number(n)
  if (!Number.isFinite(v)) return null
  return roundAmount(negative ? -v : v)
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }

/** Dates as people type them in the UAE (day first), ISO, or Excel serials. */
export function parseDate(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  const serial = excelSerialToIsoDate(s)
  if (serial) return serial
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{4})$/)
  if (m && MONTHS[m[2].toLowerCase()]) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1])
  return null
}

function iso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCMonth() !== mo - 1) return null
  return dt.toISOString().slice(0, 10)
}

export function phoneKey(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '')
  return digits.length >= 7 ? digits.slice(-9) : ''
}
export function nameKey(raw: string): string {
  return String(raw || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function cleanValue(field: ImportField, raw: string, errors: string[]): string | number | undefined {
  const v = raw.replace(/\s+/g, ' ').trim()
  if (!v) return undefined
  switch (field.type) {
    case 'email': {
      const e = v.toLowerCase().replace(/^mailto:/, '')
      if (!EMAIL.test(e)) errors.push(`${field.label} "${v}" is not an email`)
      return e
    }
    case 'number': {
      const n = parseNumber(v)
      if (n === null) {
        errors.push(`${field.label} "${v}" is not a number`)
        return undefined
      }
      return n
    }
    case 'date': {
      const d = parseDate(v)
      if (!d) {
        errors.push(`${field.label} "${v}" is not a date (use DD/MM/YYYY)`)
        return undefined
      }
      return d
    }
    case 'phone':
      return v.replace(/[^\d+()\s-]/g, '').trim()
    case 'url':
      return v.replace(/^https?:\/\//i, '').replace(/\/$/, '')
    default:
      return v.slice(0, 2000)
  }
}

function stageOf(raw: string): string {
  const s = nameKey(raw)
  const hit = PIPELINE_STAGES.find((p) => p.toLowerCase() === s)
  if (hit) return hit
  if (/won|closed won|awarded|po received/.test(s)) return 'Won'
  if (/lost|closed lost|dead|cancel/.test(s)) return 'Lost'
  if (/negot/.test(s)) return 'Negotiation'
  if (/quot|proposal|offer/.test(s)) return 'Quoted'
  if (/contact|call|meeting|follow/.test(s)) return 'Contacted'
  return 'Lead'
}

/** Turn file rows into records with errors (no database calls). */
export function prepareRows(rows: string[][], mapping: ColumnMapping, target: ImportTarget): PreparedRow[] {
  const byKey = new Map(target.fields.map((f) => [f.key, f]))
  return rows.map((cells, i) => {
    const errors: string[] = []
    const record: ImportRecord = {}
    mapping.forEach((key, col) => {
      const field = key ? byKey.get(key) : undefined
      if (!field) return
      const value = cleanValue(field, cells[col] ?? '', errors)
      if (value !== undefined && record[key] === undefined) record[key] = value
    })
    for (const f of target.fields) if (f.required && (record[f.key] === undefined || record[f.key] === '')) errors.push(`${f.label} is empty`)
    if (target.id === 'deals') record.pipeline_stage = stageOf(String(record.pipeline_stage || ''))
    if (target.id === 'products' && record.unit === undefined) record.unit = 'pcs'
    return { line: i + 2, record, errors }
  })
}

export type ExistingRow = { id: string; name: string; email?: string; phone?: string; sku?: string }

/** Index of saved rows by company name, email, phone (and SKU for products). */
export function duplicateIndex(existing: ExistingRow[]) {
  const map = new Map<string, string>()
  for (const r of existing) {
    if (r.name) map.set(`n:${nameKey(r.name)}`, r.id)
    if (r.email) map.set(`e:${r.email.toLowerCase().trim()}`, r.id)
    const p = phoneKey(r.phone || '')
    if (p) map.set(`p:${p}`, r.id)
    if (r.sku) map.set(`s:${nameKey(r.sku)}`, r.id)
  }
  return map
}

/** Keys a record would collide on, in order of strength. */
export function recordKeys(target: ImportTarget, record: ImportRecord): string[] {
  const keys: string[] = []
  if (target.id === 'products') {
    if (record.sku) keys.push(`s:${nameKey(String(record.sku))}`)
    if (record.name) keys.push(`n:${nameKey(String(record.name))}`)
    return keys
  }
  if (target.id === 'contacts') {
    // A contact is a duplicate when its email or phone is already on the client.
    if (record.email) keys.push(`e:${String(record.email)}`)
    const p = phoneKey(String(record.phone || ''))
    if (p) keys.push(`p:${p}`)
    return keys
  }
  const email = record.email || record.email_phone
  if (email) keys.push(`e:${String(email).toLowerCase()}`)
  const p = phoneKey(String(record.mobile || record.mobile_number || ''))
  if (p) keys.push(`p:${p}`)
  if (record.company_name) keys.push(`n:${nameKey(String(record.company_name))}`)
  return keys
}

/**
 * Mark duplicates against saved rows and earlier rows of the same file.
 * duplicateOf is the saved row id, or 'file' for a repeat inside the file.
 */
export function markDuplicates(target: ImportTarget, prepared: PreparedRow[], existing: ExistingRow[]): PreparedRow[] {
  const saved = duplicateIndex(existing)
  const seen = new Set<string>()
  return prepared.map((row) => {
    if (row.errors.length) return row
    const keys = recordKeys(target, row.record)
    const hit = keys.map((k) => saved.get(k)).find(Boolean)
    const inFile = keys.some((k) => seen.has(k))
    keys.forEach((k) => seen.add(k))
    if (hit) return { ...row, duplicateOf: hit }
    if (inFile) return { ...row, duplicateOf: 'file' }
    return row
  })
}

export type ImportSummary = { imported: number; updated: number; skipped: number; failed: number }

export function summaryLine(s: ImportSummary): string {
  const parts = [`${s.imported} imported`]
  if (s.updated) parts.push(`${s.updated} updated`)
  parts.push(`${s.skipped} skipped as duplicates`, `${s.failed} failed`)
  return parts.join(', ')
}
