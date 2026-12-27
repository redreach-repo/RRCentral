/**
 * Small, strict CSV / TSV reader for the Import Data hub (runs in the browser,
 * no upload to any server). Handles quoted fields, doubled quotes, embedded
 * new lines, CRLF and a UTF-8 BOM. Also used for "Paste from spreadsheet":
 * Excel and Google Sheets copy cells as tab separated text.
 */

export type Table = { headers: string[]; rows: string[][] }

export function detectDelimiter(text: string): ',' | '\t' | ';' {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || ''
  let inQuote = false
  const counts = { ',': 0, '\t': 0, ';': 0 }
  for (const ch of firstLine) {
    if (ch === '"') inQuote = !inQuote
    else if (!inQuote && (ch === ',' || ch === '\t' || ch === ';')) counts[ch]++
  }
  if (counts['\t'] > 0 && counts['\t'] >= counts[',']) return '\t'
  if (counts[';'] > counts[',']) return ';'
  return ','
}

/** All records, as arrays of cells. Empty trailing lines are dropped. */
export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const out: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuote = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuote) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else inQuote = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === '') inQuote = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      out.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    out.push(row)
  }
  return out.filter((r) => r.some((c) => c.trim() !== ''))
}

/** First non-empty row is the header row. Rows are padded to the header width. */
export function toTable(records: string[][]): Table {
  if (records.length === 0) return { headers: [], rows: [] }
  const width = Math.max(...records.map((r) => r.length))
  const headers = Array.from({ length: width }, (_, i) => (records[0][i] || '').trim() || `Column ${i + 1}`)
  const rows = records.slice(1).map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim()))
  return { headers, rows }
}

export function parseCsvTable(text: string): Table {
  return toTable(parseDelimited(text))
}

function csvCell(v: string): string {
  // Guard against spreadsheet formula injection in the files we hand back.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((r) => r.map((c) => csvCell(String(c ?? ''))).join(',')).join('\r\n') + '\r\n'
}
