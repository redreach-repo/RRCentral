/**
 * Deterministic column mapping: each file header gets the best field of the
 * import target, or none. Same input always gives the same answer (no AI).
 * "Auto-Map with AI" can then fill only the headers left unmapped.
 */
import type { ImportTarget } from './targets'

/** header index -> field key ('' = skip this column) */
export type ColumnMapping = string[]

export function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_\-./#:()*]+/g, ' ')
    .replace(/\bno\b\.?/g, 'no')
    .replace(/\s+/g, ' ')
    .trim()
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1))
      last = tmp
    }
  }
  return prev[b.length]
}

/** 0..100: how well a header matches one field. */
export function headerScore(header: string, aliases: string[], key: string, label: string): number {
  const h = normalizeHeader(header)
  if (!h) return 0
  const names = [...aliases, key.replace(/_/g, ' '), label].map(normalizeHeader)
  let best = 0
  for (const a of names) {
    if (!a) continue
    if (h === a) return 100
    const ht = h.split(' ')
    const at = a.split(' ')
    if (at.length > 1 && at.every((t) => ht.includes(t))) best = Math.max(best, 85)
    else if (ht.length > 1 && ht.every((t) => at.includes(t))) best = Math.max(best, 80)
    else if (at.length === 1 && a.length >= 3 && ht.includes(a)) best = Math.max(best, 70)
    const d = levenshtein(h, a)
    const longest = Math.max(h.length, a.length)
    if (longest >= 5 && d <= Math.max(1, Math.floor(longest / 6))) best = Math.max(best, 75)
  }
  return best
}

const MIN_SCORE = 70

/** Best one-to-one mapping: strongest matches are taken first. */
export function autoMap(headers: string[], target: ImportTarget): ColumnMapping {
  const pairs: Array<{ col: number; key: string; score: number; order: number }> = []
  headers.forEach((h, col) => {
    target.fields.forEach((f, order) => {
      const score = headerScore(h, f.aliases, f.key, f.label)
      if (score >= MIN_SCORE) pairs.push({ col, key: f.key, score, order })
    })
  })
  pairs.sort((a, b) => b.score - a.score || a.col - b.col || a.order - b.order)
  const mapping: ColumnMapping = headers.map(() => '')
  const used = new Set<string>()
  for (const p of pairs) {
    if (mapping[p.col] || used.has(p.key)) continue
    mapping[p.col] = p.key
    used.add(p.key)
  }
  return mapping
}

/** Required fields with no column. */
export function missingRequired(mapping: ColumnMapping, target: ImportTarget): string[] {
  return target.fields.filter((f) => f.required && !mapping.includes(f.key)).map((f) => f.label)
}

/**
 * Merge an AI suggestion ({ header: fieldKey }) into the mapping: only
 * unmapped columns, only real field keys, never a field twice.
 */
export function mergeAiMapping(headers: string[], mapping: ColumnMapping, suggestion: Record<string, string>, target: ImportTarget): ColumnMapping {
  const valid = new Set(target.fields.map((f) => f.key))
  const next = [...mapping]
  const used = new Set(next.filter(Boolean))
  headers.forEach((h, i) => {
    if (next[i]) return
    const key = suggestion[h]
    if (key && valid.has(key) && !used.has(key)) {
      next[i] = key
      used.add(key)
    }
  })
  return next
}
