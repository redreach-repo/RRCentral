/**
 * Minimal .xlsx reader (first worksheet, values only) built on fflate, so a
 * spreadsheet never leaves the browser and we ship no heavy Excel library.
 * Shared strings, inline strings, numbers and booleans are read; formulas
 * give their cached value. Dates stay Excel serial numbers: the importer
 * turns them into dates for date fields (excelSerialToIsoDate).
 */
import { unzipSync, strFromU8 } from 'fflate'
import { toTable, type Table } from './csv'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return ENTITIES[e.toLowerCase()] ?? _
  })
}

function textOf(xml: string): string {
  let out = ''
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1]
  return decodeXml(out)
}

function colIndex(ref: string): number {
  const letters = (ref.match(/^[A-Z]+/i)?.[0] || 'A').toUpperCase()
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function firstSheetPath(files: Record<string, Uint8Array>): string {
  const wb = files['xl/workbook.xml'] ? strFromU8(files['xl/workbook.xml']) : ''
  const rels = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : ''
  const rid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1]
  if (rid) {
    const re = new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*\\bTarget="([^"]+)"`)
    const alt = new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${rid}"`)
    const target = rels.match(re)?.[1] || rels.match(alt)?.[1]
    if (target) {
      const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
      if (files[path]) return path
    }
  }
  const any = Object.keys(files).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()
  if (!any[0]) throw new Error('This file has no worksheet')
  return any[0]
}

/** Every row of the first sheet as an array of cell strings. */
export function readXlsxRecords(data: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data)
  } catch {
    throw new Error('This is not a readable .xlsx file. Save it as .xlsx or .csv and try again.')
  }
  const shared: string[] = []
  if (files['xl/sharedStrings.xml']) {
    const xml = strFromU8(files['xl/sharedStrings.xml'])
    for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]))
  }
  const sheet = strFromU8(files[firstSheetPath(files)])
  const out: string[][] = []
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = []
    let next = 0
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const body = cm[2] || ''
      const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1]
      const idx = ref ? colIndex(ref) : next
      next = idx + 1
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] || 'n'
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let value = ''
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = textOf(body)
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE'
      else value = v !== undefined ? decodeXml(v) : ''
      while (row.length < idx) row.push('')
      row[idx] = value
    }
    out.push(row)
  }
  return out.filter((r) => r.some((c) => String(c).trim() !== ''))
}

export function readXlsxTable(data: Uint8Array): Table {
  return toTable(readXlsxRecords(data))
}

/** Excel serial date (1900 system) to YYYY-MM-DD, or '' when not a serial. */
export function excelSerialToIsoDate(value: string): string {
  if (!/^\d{4,6}(\.\d+)?$/.test(value.trim())) return ''
  const serial = Math.floor(Number(value))
  if (serial < 20000 || serial > 80000) return ''
  const ms = Date.UTC(1899, 11, 30) + serial * 86400000
  return new Date(ms).toISOString().slice(0, 10)
}
