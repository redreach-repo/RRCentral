/** Loads what the service history PDF needs: the contract's invoices, credit notes, lines and payments. */
import { db } from './db'
import { isUndefinedColumnError } from './errors'
import type { HistoryInvoice, HistoryLine, HistoryPayment } from './serviceHistory'
import type { ContractAnnexPage } from './serviceHistoryPdf'

const LINE_COLUMNS = 'reference, line_no, description, qty, unit_price, amount, vat_amount, line_total'

function selectLines(columns: string, refs: string[]) {
  return db.from('line_items').select(columns).eq('doc_type', 'Invoice').in('reference', refs)
}

export async function loadServiceHistoryData(contractId: string): Promise<{
  invoices: HistoryInvoice[]
  lines: HistoryLine[]
  payments: HistoryPayment[]
}> {
  const inv = await db.from('invoices').select('*').eq('service_contract_id', contractId)
  if (inv.error) throw inv.error
  const invoices = (inv.data || []) as HistoryInvoice[]
  const ids = invoices.map((i) => i.id)
  if (ids.length) {
    // Credit notes on those invoices (they do not carry the contract link themselves).
    const cn = await db.from('invoices').select('*').in('credits_invoice_id', ids)
    if (cn.error && !isUndefinedColumnError(cn.error)) throw cn.error
    for (const c of (cn.data || []) as HistoryInvoice[]) if (!ids.includes(c.id)) invoices.push(c)
  }
  const refs = [...new Set(invoices.map((i) => i.reference_number).filter(Boolean))]
  if (!refs.length) return { invoices, lines: [], payments: [] }
  const [ln0, pay] = await Promise.all([
    selectLines(LINE_COLUMNS + ', personnel_id', refs),
    db.from('payment_log').select('*').in('invoice_ref', refs),
  ])
  // Before the person link SQL is run, lines have no personnel_id; match by name.
  const ln = ln0.error && isUndefinedColumnError(ln0.error) ? await selectLines(LINE_COLUMNS, refs) : ln0
  if (ln.error) throw ln.error
  if (pay.error) throw pay.error
  return {
    invoices,
    lines: (ln.data || []) as HistoryLine[],
    payments: (pay.data || []) as HistoryPayment[],
  }
}

/** Renders each page of a PDF to a JPEG for the annex (pdf.js, in the browser). */
export async function pdfToAnnexPages(bytes: Uint8Array, maxPages = 40): Promise<ContractAnnexPage[]> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  GlobalWorkerOptions.workerSrc = worker
  const task = getDocument({ data: bytes, enableXfa: false })
  const doc = await task.promise
  const out: ContractAnnexPage[] = []
  try {
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i)
      const viewport = page.getViewport({ scale: 2 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('This browser cannot draw the contract pages')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      out.push({
        dataUrl: canvas.toDataURL('image/jpeg', 0.85),
        width: canvas.width,
        height: canvas.height,
      })
    }
  } finally {
    await task.destroy()
  }
  return out
}
