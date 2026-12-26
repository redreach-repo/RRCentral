/**
 * Phase 4A: turn wide data tables into scannable cards on phones without
 * rewriting every page. The shell calls `labelTables` on its main area; each
 * cell gets the column heading as `data-label` and a `data-kind` hint, and
 * src/styles/mobile.css lays the rows out as cards under 768px. Desktop and
 * tablet keep the table exactly as it was.
 *
 * Opt out per table with `data-hm-cards="off"` or any ancestor with
 * `data-no-cards` (editors with line-item grids, printed sheets).
 */

export type CellKind = 'money' | 'date' | 'status' | 'actions' | 'text'

const MONEY = /^[-+(]?\s?(?:[A-Z]{3}\s?)?[-+]?\d{1,3}(?:[,\u00a0 ]?\d{3})*(?:\.\d+)?\s?(?:[A-Z]{3})?\)?$/
const DATE = /^(\d{1,2}[ /.-][A-Za-z]{3}[ /.-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2} [A-Z][a-z]{2,8} \d{4})$/

export function cellKind(text: string, hasControls = false, hasPill = false): CellKind {
  if (hasControls) return 'actions'
  if (hasPill) return 'status'
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return 'text'
  if (DATE.test(t)) return 'date'
  if (MONEY.test(t) && /\d/.test(t)) return 'money'
  return 'text'
}

/** Column headings for a table, expanded by colspan so cell N lines up with heading N. */
export function headingsOf(table: HTMLTableElement): string[] {
  const rows = table.querySelectorAll(':scope > thead > tr')
  const row = rows[rows.length - 1]
  if (!row) return []
  const out: string[] = []
  for (const cell of Array.from(row.querySelectorAll<HTMLTableCellElement>(':scope > th, :scope > td'))) {
    const label = (cell.getAttribute('aria-label') || cell.textContent || '').replace(/\s+/g, ' ').trim()
    const span = Math.max(1, cell.colSpan || 1)
    for (let i = 0; i < span; i++) out.push(label)
  }
  return out
}

function setData(el: HTMLElement, key: string, value: string) {
  if (el.dataset[key] !== value) el.dataset[key] = value
}

/** Label every eligible table under `root`. Safe to call repeatedly. Returns how many tables it touched. */
export function labelTables(root: ParentNode): number {
  let touched = 0
  for (const table of Array.from(root.querySelectorAll('table'))) {
    if (table.dataset.hmCards === 'off' || table.closest('[data-no-cards]')) continue
    const heads = headingsOf(table)
    if (heads.length < 2) continue
    setData(table, 'hmCards', 'on')
    touched++
    for (const tr of Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr'))) {
      {
        let col = 0
        const cells = Array.from(tr.querySelectorAll<HTMLTableCellElement>(':scope > td, :scope > th'))
        if (cells.length === 1 && cells[0].colSpan > 1) setData(tr, 'hmRow', 'note')
        for (const td of cells) {
          const label = heads[col] || ''
          setData(td, 'label', label)
          const controls = td.querySelector('button, a[href], select, input:not([type="hidden"])') !== null
          const pill = td.querySelector('[data-status], [class*="pill" i], [class*="Pill"], [class*="tag" i]') !== null
          setData(td, 'kind', cellKind(td.textContent || '', controls && td === cells[cells.length - 1], pill))
          col += Math.max(1, td.colSpan || 1)
        }
      }
    }
  }
  return touched
}

/** Watch `root` and keep tables labelled as React re-renders them. Returns a stop function. */
export function watchTables(root: HTMLElement): () => void {
  let frame = 0
  const run = () => {
    frame = 0
    labelTables(root)
  }
  run()
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(run)
  })
  observer.observe(root, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}
