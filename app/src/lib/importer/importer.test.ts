import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { detectDelimiter, parseCsvTable, parseDelimited, toCsv } from './csv'
import { excelSerialToIsoDate, readXlsxTable } from './xlsx'
import { autoMap, headerScore, mergeAiMapping, missingRequired, normalizeHeader } from './mapping'
import { markDuplicates, parseDate, parseNumber, phoneKey, prepareRows, summaryLine } from './rows'
import { importTarget, IMPORT_TARGETS } from './targets'
import { errorCsv, templateCsv } from './commit'

const clients = importTarget('clients')

describe('CSV and paste parsing', () => {
  it('reads quotes, doubled quotes, new lines in cells, CRLF and a BOM', () => {
    const text = '\uFEFFCompany,Notes\r\n"Blue, Dune LLC","Said ""yes""\nthen left"\r\nGreen Cement,\r\n\r\n'
    expect(parseDelimited(text)).toEqual([
      ['Company', 'Notes'],
      ['Blue, Dune LLC', 'Said "yes"\nthen left'],
      ['Green Cement', ''],
    ])
  })

  it('detects tabs from a spreadsheet paste and semicolons', () => {
    expect(detectDelimiter('Company\tEmail\nA\ta@b.co')).toBe('\t')
    expect(detectDelimiter('Company;Email;Phone\nA;a@b.co;1')).toBe(';')
    expect(detectDelimiter('"a,b"\tc')).toBe('\t')
    const t = parseCsvTable('Company\tEmail\nBlue Dune\tsara@bluedune.ae\n')
    expect(t).toEqual({ headers: ['Company', 'Email'], rows: [['Blue Dune', 'sara@bluedune.ae']] })
  })

  it('pads short rows and names blank headers', () => {
    expect(parseCsvTable('A,,C\n1\n')).toEqual({ headers: ['A', 'Column 2', 'C'], rows: [['1', '', '']] })
  })

  it('writes CSV that spreadsheets cannot run as formulas', () => {
    expect(toCsv(['a'], [['=HYPERLINK("x")'], ['x,y']])).toBe('a\r\n"\'=HYPERLINK(""x"")"\r\n"x,y"\r\n')
  })
})

describe('xlsx reader', () => {
  function xlsx(sheet: string, shared: string[]) {
    return zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    })
  }

  it('reads shared strings, inline strings, numbers, gaps and booleans', () => {
    const sheet = `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>Blue &amp; Dune</t></is></c><c r="B2"><v>45.5</v></c><c r="D2" t="b"><v>1</v></c></row>
    </sheetData></worksheet>`
    const t = readXlsxTable(xlsx(sheet, ['Company', 'Price', 'Active']))
    expect(t.headers).toEqual(['Company', 'Price', 'Column 3', 'Active'])
    expect(t.rows).toEqual([['Blue & Dune', '45.5', '', 'TRUE']])
  })

  it('refuses a file that is not a zip', () => {
    expect(() => readXlsxTable(new Uint8Array([1, 2, 3]))).toThrow(/not a readable .xlsx/)
  })

  it('turns Excel serial dates into ISO dates', () => {
    expect(excelSerialToIsoDate('46023')).toBe('2026-01-01')
    expect(excelSerialToIsoDate('45')).toBe('')
  })
})

describe('column mapping', () => {
  it('maps common header names with no clicks', () => {
    const headers = ['Customer Name', 'Contact Person', 'E-mail', 'WhatsApp No.', 'VAT Number', 'Remarks', 'Random']
    expect(autoMap(headers, clients)).toEqual(['company_name', 'primary_contact', 'email', 'mobile', 'trn', 'notes', ''])
  })

  it('never maps two columns to the same field', () => {
    const m = autoMap(['Email', 'Email Address'], clients)
    expect(m.filter((k) => k === 'email')).toHaveLength(1)
  })

  it('tolerates small typos', () => {
    expect(headerScore('Compnay Name', ['company name'], 'company_name', 'Company name')).toBeGreaterThanOrEqual(70)
    expect(normalizeHeader('  TRN_No. ')).toBe('trn no')
  })

  it('reports missing required fields', () => {
    expect(missingRequired(['email'], clients)).toEqual(['Company name'])
  })

  it('takes AI suggestions only for unmapped columns and real fields', () => {
    const headers = ['Org', 'Mail', 'Foo']
    const next = mergeAiMapping(headers, ['', 'email', ''], { Org: 'company_name', Mail: 'website', Foo: 'salary' }, clients)
    expect(next).toEqual(['company_name', 'email', ''])
  })
})

describe('rows, validation and duplicates', () => {
  it('cleans values and reports row-level errors', () => {
    const rows = prepareRows([['Blue Dune', 'not-an-email'], ['', 'a@b.co']], ['company_name', 'email'], clients)
    expect(rows[0].errors).toEqual(['Email "not-an-email" is not an email'])
    expect(rows[1].errors).toEqual(['Company name is empty'])
    expect(rows[1].line).toBe(3)
  })

  it('parses money and day-first dates', () => {
    expect(parseNumber('AED 1,234.50')).toBe(1234.5)
    expect(parseNumber('1.234,50')).toBe(1234.5)
    expect(parseNumber('(200)')).toBe(-200)
    expect(parseNumber('abc')).toBeNull()
    expect(parseDate('08/01/2026')).toBe('2026-01-08')
    expect(parseDate('8 Jan 2026')).toBe('2026-01-08')
    expect(parseDate('31/02/2026')).toBeNull()
  })

  it('maps deal stages to the pipeline', () => {
    const deals = importTarget('deals')
    const rows = prepareRows([['Acme', 'Proposal sent'], ['Beta', ''], ['Gamma', 'closed won']], ['company_name', 'pipeline_stage'], deals)
    expect(rows.map((r) => r.record.pipeline_stage)).toEqual(['Quoted', 'Lead', 'Won'])
  })

  it('finds duplicates by email, phone and exact company name, and repeats inside the file', () => {
    const rows = prepareRows(
      [
        ['Blue Dune LLC', 'new@x.ae', ''],
        ['Other Co', 'SARA@bluedune.ae', ''],
        ['Third', '', '050 123 4567'],
        ['Fresh Co', 'fresh@x.ae', ''],
        ['fresh co', '', ''],
      ],
      ['company_name', 'email', 'mobile'],
      clients,
    )
    const existing = [{ id: 'c1', name: 'Blue Dune LLC', email: 'sara@bluedune.ae', phone: '+971501234567' }]
    const marked = markDuplicates(clients, rows, existing)
    expect(marked.map((r) => r.duplicateOf || '')).toEqual(['c1', 'c1', 'c1', '', 'file'])
    expect(phoneKey('+971 50 123 4567')).toBe(phoneKey('0501234567'))
  })

  it('summarises like the brief asks', () => {
    expect(summaryLine({ imported: 8, updated: 0, skipped: 2, failed: 1 })).toBe('8 imported, 2 skipped as duplicates, 1 failed')
  })

  it('error CSV keeps the original row and adds the reason', () => {
    const csv = errorCsv(['Company'], [['A'], ['B']], [{ line: 2, status: 'imported' }, { line: 3, status: 'failed', error: 'Company name is empty' }])
    expect(csv).toBe('Company,Error\r\nB,Company name is empty\r\n')
  })

  it('templates have every field and a filled example row, with no em dashes', () => {
    for (const t of IMPORT_TARGETS) {
      const csv = templateCsv(t)
      expect(parseDelimited(csv)[0]).toEqual(t.fields.map((f) => f.label))
      expect(parseDelimited(csv)[1].filter(Boolean).length).toBe(t.fields.length)
      expect(csv).not.toContain('\u2014')
    }
  })
})
