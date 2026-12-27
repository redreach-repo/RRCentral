import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Download, FileSpreadsheet, FileText, ClipboardPaste, Sparkles, Upload } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext'
import { parseCsvTable, type Table } from '../../lib/importer/csv'
import { readXlsxTable } from '../../lib/importer/xlsx'
import { autoMap, mergeAiMapping, missingRequired, type ColumnMapping } from '../../lib/importer/mapping'
import { markDuplicates, prepareRows, summaryLine, type ImportSummary } from '../../lib/importer/rows'
import { commitImport, downloadText, errorCsv, loadExisting, templateCsv, type DuplicateMode, type RowOutcome } from '../../lib/importer/commit'
import { IMPORT_TARGETS, importTarget, type ImportTargetId } from '../../lib/importer/targets'
import { aiExtractRows, aiMapColumns, AI_NOT_CONNECTED } from '../../lib/importer/ai'
import {
  buttonPrimaryStyle,
  buttonSecondaryStyle,
  cardStyle,
  colors,
  inputStyle,
  pageStyle,
  pageSubtitleStyle,
  pageTitleStyle,
  sectionTitleStyle,
  selectStyle,
  tableStyle,
  tableWrapStyle,
  tdStyle,
  thStyle,
} from '../../lib/uiStyles'

type Source = 'file' | 'paste' | 'docs'
const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_ROWS = 5000

/**
 * Settings > Import Data: clients, contacts, products and open deals from
 * Excel, CSV, a paste from any spreadsheet, or PDFs and photos read by the
 * workspace's AI provider. Files are read in the browser; nothing is stored
 * on a server. Saves use the person's own session (row level security).
 */
export default function ImportDataPage() {
  const { showToast } = useToast()
  const [params] = useSearchParams()
  const fromSetup = params.get('from') === 'setup'
  const [targetId, setTargetId] = useState<ImportTargetId>('clients')
  const target = importTarget(targetId)
  const [source, setSource] = useState<Source>('file')
  const [table, setTable] = useState<Table | null>(null)
  const [fileName, setFileName] = useState('')
  const [mapping, setMapping] = useState<ColumnMapping>([])
  const [paste, setPaste] = useState('')
  const [mode, setMode] = useState<DuplicateMode>('skip')
  const [busy, setBusy] = useState('')
  const [dupCount, setDupCount] = useState<number | null>(null)
  const [result, setResult] = useState<{ summary: ImportSummary; outcomes: RowOutcome[] } | null>(null)
  const [docErrors, setDocErrors] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const docInput = useRef<HTMLInputElement>(null)

  function load(next: Table, name: string, fixedMapping?: ColumnMapping) {
    if (next.headers.length === 0 || next.rows.length === 0) {
      showToast('No rows found. The first row must hold the column names.', 'error')
      return
    }
    if (next.rows.length > MAX_ROWS) {
      showToast(`Up to ${MAX_ROWS} rows at a time. Split the file and import it in parts.`, 'error')
      return
    }
    setTable(next)
    setFileName(name)
    setMapping(fixedMapping || autoMap(next.headers, target))
    setResult(null)
    setDupCount(null)
  }

  function pickTarget(id: ImportTargetId) {
    setTargetId(id)
    setResult(null)
    setDupCount(null)
    if (table) setMapping(autoMap(table.headers, importTarget(id)))
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    if (file.size > MAX_FILE_BYTES) return showToast('That file is larger than 10 MB', 'error')
    try {
      if (/\.xlsx$/i.test(file.name)) load(readXlsxTable(new Uint8Array(await file.arrayBuffer())), file.name)
      else if (/\.(csv|tsv|txt)$/i.test(file.name)) load(parseCsvTable(await file.text()), file.name)
      else if (/\.xls$/i.test(file.name)) showToast('Old .xls files cannot be read. In Excel use File, Save As, .xlsx or .csv.', 'error')
      else showToast('Use an .xlsx or .csv file', 'error')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read that file', 'error')
    }
  }

  function onPaste() {
    const t = parseCsvTable(paste)
    load(t, 'Pasted cells')
  }

  async function onDocs(files: FileList | null) {
    if (!files?.length) return
    setBusy('Reading documents with AI...')
    setDocErrors([])
    const rows: string[][] = []
    const problems: string[] = []
    for (const file of Array.from(files).slice(0, 20)) {
      try {
        const found = await aiExtractRows(target, file)
        if (found.length === 0) problems.push(`${file.name}: nothing to import found`)
        for (const r of found) rows.push(target.fields.map((f) => r[f.key] || ''))
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not read'
        if (msg === AI_NOT_CONNECTED) {
          problems.push(msg)
          break
        }
        problems.push(`${file.name}: ${msg}`)
      }
    }
    setBusy('')
    setDocErrors(problems)
    if (rows.length) load({ headers: target.fields.map((f) => f.label), rows }, `${files.length} document${files.length === 1 ? '' : 's'}`, target.fields.map((f) => f.key))
  }

  async function aiMap() {
    if (!table) return
    setBusy('Asking AI to map the columns...')
    try {
      const suggestion = await aiMapColumns(target, table.headers, table.rows.slice(0, 3))
      const next = mergeAiMapping(table.headers, mapping, suggestion, target)
      const added = next.filter((k, i) => k && !mapping[i]).length
      setMapping(next)
      showToast(added ? `AI mapped ${added} more column${added === 1 ? '' : 's'}. Check them below.` : 'AI found nothing more to map', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI mapping did not work', 'error')
    } finally {
      setBusy('')
    }
  }

  const prepared = useMemo(() => (table ? prepareRows(table.rows, mapping, target) : []), [table, mapping, target])
  const missing = table ? missingRequired(mapping, target) : []
  const errorRows = prepared.filter((r) => r.errors.length).length

  async function checkDuplicates() {
    setBusy('Checking for duplicates...')
    try {
      const marked = markDuplicates(target, prepared, await loadExisting(target))
      setDupCount(marked.filter((r) => r.duplicateOf).length)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not check duplicates', 'error')
    } finally {
      setBusy('')
    }
  }

  async function runImport() {
    if (!table) return
    if (missing.length) return showToast(`Map a column to ${missing.join(', ')}`, 'error')
    setBusy('Importing...')
    try {
      const r = await commitImport(target, prepared, mode, (done, total) => setBusy(`Importing ${done} of ${total}...`))
      setResult(r)
      showToast(summaryLine(r.summary), r.summary.failed ? 'error' : 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import stopped', 'error')
    } finally {
      setBusy('')
    }
  }

  function editCell(row: number, col: number, value: string) {
    if (!table) return
    const rows = table.rows.map((r, i) => (i === row ? r.map((c, j) => (j === col ? value : c)) : r))
    setTable({ ...table, rows })
  }

  const tabs: Array<{ id: Source; label: string; icon: typeof Upload }> = [
    { id: 'file', label: 'Excel or CSV', icon: FileSpreadsheet },
    { id: 'paste', label: 'Paste from spreadsheet', icon: ClipboardPaste },
    { id: 'docs', label: 'PDFs and photos (AI)', icon: FileText },
  ]

  return (
    <div style={pageStyle}>
      <h1 style={pageTitleStyle}>Import data</h1>
      <p style={pageSubtitleStyle}>Bring in your clients, contacts, products and open deals. Files are read on this device and saved only to your workspace.</p>
      {fromSetup ? <p style={{ margin: '0 0 12px' }}><Link to="/app">Skip for now</Link></p> : null}

      <section style={{ ...cardStyle, marginBottom: 16 }}>
        <h2 style={sectionTitleStyle}>1. What are you importing?</h2>
        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          {IMPORT_TARGETS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => pickTarget(t.id)}
              aria-pressed={t.id === targetId}
              style={{ ...(t.id === targetId ? buttonPrimaryStyle : buttonSecondaryStyle), textAlign: 'left', whiteSpace: 'normal', height: 'auto', padding: 12, display: 'grid', gap: 4 }}
            >
              <strong>{t.label}</strong>
              <span style={{ fontSize: 12, opacity: 0.85 }}>{t.description}</span>
            </button>
          ))}
        </div>
        <p style={{ margin: '10px 0 0' }}>
          <button type="button" style={buttonSecondaryStyle} onClick={() => downloadText(`highmast-${target.id}-template.csv`, templateCsv(target))}>
            <Download size={14} /> Download {target.label.toLowerCase()} template
          </button>
        </p>
      </section>

      <section style={{ ...cardStyle, marginBottom: 16 }}>
        <h2 style={sectionTitleStyle}>2. Add your data</h2>
        <div role="tablist" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={source === t.id} type="button" style={source === t.id ? buttonPrimaryStyle : buttonSecondaryStyle} onClick={() => setSource(t.id)}>
              <t.icon size={14} /> {t.label}
            </button>
          ))}
        </div>

        {source === 'file' ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void onFile(e.dataTransfer.files?.[0])
            }}
            style={{ border: `2px dashed ${colors.muted2}`, borderRadius: 12, padding: 24, textAlign: 'center' }}
          >
            <p style={{ margin: '0 0 10px' }}>Drop an .xlsx or .csv file here (first sheet, first row = column names)</p>
            <button type="button" style={buttonPrimaryStyle} onClick={() => fileInput.current?.click()}><Upload size={14} /> Choose file</button>
            <input ref={fileInput} type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          </div>
        ) : null}

        {source === 'paste' ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <textarea
              style={{ ...inputStyle, minHeight: 160, fontFamily: 'ui-monospace, monospace' }}
              placeholder="Copy the cells in Excel or Google Sheets (with the header row) and paste them here"
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
            <div><button type="button" style={buttonPrimaryStyle} disabled={!paste.trim()} onClick={onPaste}>Read pasted cells</button></div>
          </div>
        ) : null}

        {source === 'docs' ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <p style={{ margin: 0, color: colors.muted }}>
              Trade licences, VAT certificates, price lists or contact sheets. Your AI provider reads them and you check every row before anything is saved. Needs an AI provider in <Link to="/settings/ai">Settings, AI keys</Link>.
            </p>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void onDocs(e.dataTransfer.files)
              }}
              style={{ border: `2px dashed ${colors.muted2}`, borderRadius: 12, padding: 24, textAlign: 'center' }}
            >
              <p style={{ margin: '0 0 10px' }}>Drop up to 20 PDFs or photos here</p>
              <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy)} onClick={() => docInput.current?.click()}><Sparkles size={14} /> Choose documents</button>
              <input ref={docInput} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => void onDocs(e.target.files)} />
            </div>
            {docErrors.map((d) => <p key={d} style={{ margin: 0, color: colors.danger }}>{d}</p>)}
          </div>
        ) : null}
        {busy ? <p role="status" style={{ color: colors.muted }}>{busy}</p> : null}
      </section>

      {table ? (
        <section style={{ ...cardStyle, marginBottom: 16 }}>
          <h2 style={sectionTitleStyle}>3. Match the columns ({fileName}, {table.rows.length} rows)</h2>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
            {table.headers.map((h, i) => (
              <label key={`${h}-${i}`} style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                <span><strong>{h}</strong>{table.rows[0]?.[i] ? <span style={{ color: colors.muted }}> e.g. {table.rows[0][i].slice(0, 40)}</span> : null}</span>
                <select style={selectStyle} value={mapping[i] || ''} onChange={(e) => setMapping(mapping.map((m, j) => (j === i ? e.target.value : m === e.target.value && e.target.value ? '' : m)))}>
                  <option value="">Skip this column</option>
                  {target.fields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.required ? ' (required)' : ''}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            {source !== 'docs' ? (
              <button type="button" style={buttonSecondaryStyle} disabled={Boolean(busy)} onClick={() => void aiMap()}><Sparkles size={14} /> Auto-Map with AI</button>
            ) : null}
          </div>
          {missing.length ? <p style={{ color: colors.danger }}>Map a column to: {missing.join(', ')}</p> : null}
        </section>
      ) : null}

      {table ? (
        <section style={{ ...cardStyle, marginBottom: 16 }}>
          <h2 style={sectionTitleStyle}>4. Check and import</h2>
          <p style={{ margin: '0 0 8px', color: colors.muted }}>
            {source === 'docs' ? 'Every row the AI found. Fix anything wrong before importing.' : 'The first 5 rows as they will be saved.'} {errorRows ? `${errorRows} row${errorRows === 1 ? ' has' : 's have'} a problem and will not import.` : 'No problems found.'}
          </p>
          <div style={tableWrapStyle}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <th style={thStyle}>Row</th>
                  {source === 'docs'
                    ? table.headers.map((h) => <th key={h} style={thStyle}>{h}</th>)
                    : target.fields.filter((f) => mapping.includes(f.key)).map((f) => <th key={f.key} style={thStyle}>{f.label}</th>)}
                  <th style={thStyle}>Check</th>
                </tr>
              </thead>
              <tbody>
                {(source === 'docs' ? prepared : prepared.slice(0, 5)).map((r, idx) => (
                  <tr key={r.line}>
                    <td style={tdStyle}>{r.line}</td>
                    {source === 'docs'
                      ? table.rows[idx].map((c, col) => (
                          <td key={col} style={tdStyle}>
                            <input style={{ ...inputStyle, minWidth: 120 }} value={c} aria-label={`${table.headers[col]} row ${r.line}`} onChange={(e) => editCell(idx, col, e.target.value)} />
                          </td>
                        ))
                      : target.fields.filter((f) => mapping.includes(f.key)).map((f) => <td key={f.key} style={tdStyle}>{String(r.record[f.key] ?? '')}</td>)}
                    <td style={{ ...tdStyle, color: r.errors.length ? colors.danger : colors.muted }}>{r.errors.length ? r.errors.join('; ') : 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <fieldset style={{ border: 0, padding: 0, margin: '12px 0', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <legend style={{ fontWeight: 600, marginBottom: 6 }}>Duplicates (same email, phone or company name{target.id === 'products' ? ', or same SKU' : ''})</legend>
            <label><input type="radio" name="dup" checked={mode === 'skip'} onChange={() => setMode('skip')} /> Skip duplicates</label>
            <label><input type="radio" name="dup" checked={mode === 'update'} onChange={() => setMode('update')} /> Update existing records</label>
            <button type="button" style={buttonSecondaryStyle} disabled={Boolean(busy)} onClick={() => void checkDuplicates()}>Check now</button>
            {dupCount !== null ? <span style={{ alignSelf: 'center' }}>{dupCount} duplicate{dupCount === 1 ? '' : 's'} found</span> : null}
          </fieldset>

          <button type="button" style={buttonPrimaryStyle} disabled={Boolean(busy) || missing.length > 0} onClick={() => void runImport()}>
            Import {prepared.length} row{prepared.length === 1 ? '' : 's'}
          </button>

          {result ? (
            <div style={{ marginTop: 12, display: 'grid', gap: 8 }} role="status">
              <strong>{summaryLine(result.summary)}</strong>
              {result.summary.failed ? (
                <div>
                  <button type="button" style={buttonSecondaryStyle} onClick={() => downloadText(`highmast-${target.id}-errors.csv`, errorCsv(table.headers, table.rows, result.outcomes))}>
                    <Download size={14} /> Download rows that failed
                  </button>
                </div>
              ) : null}
              {fromSetup ? <Link to="/app">Go to my dashboard</Link> : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
