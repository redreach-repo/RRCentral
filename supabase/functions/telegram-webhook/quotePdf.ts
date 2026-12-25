// Phase 4D: a clean white A4 PDF of a draft quote, sent back on Telegram after
// the person presses "Confirm and send PDF". The full branded PDF with the
// company letterhead stays the app's Download PDF; this one is marked DRAFT.
import { PDFDocument, rgb, StandardFonts } from "npm:pdf-lib@1.17.1"

export type PdfLine = { description: string; qty: number; unit_price: number; line_total: number }
export type PdfQuote = {
  company: string
  companyTrn?: string
  number: string
  date: string
  client: string
  currency: string
  lines: PdfLine[]
  subtotal: number
  vat: number
  total: number
  notes?: string
}

const A4: [number, number] = [595.28, 841.89]
const INK = rgb(0.11, 0.11, 0.12)
const MUTED = rgb(0.42, 0.42, 0.44)
const RULE = rgb(0.85, 0.85, 0.87)

// pdf-lib's standard fonts are WinAnsi: keep text to characters they can draw.
const safe = (t: string) => String(t || "").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?")
const amount = (n: number, cur: string) => `${cur} ${n.toLocaleString("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function wrap(text: string, width: number, size: number, measure: (t: string, s: number) => number): string[] {
  const out: string[] = []
  for (const para of safe(text).split(/\n/)) {
    let line = ""
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word
      if (measure(next, size) > width && line) {
        out.push(line)
        line = word
      } else line = next
    }
    out.push(line)
  }
  return out
}

export async function buildQuotePdf(q: PdfQuote): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(`Quotation ${q.number} (draft)`)
  doc.setCreator("HighMast")
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const measure = (t: string, s: number) => font.widthOfTextAtSize(t, s)
  let page = doc.addPage(A4)
  const M = 48
  let y = A4[1] - M

  const text = (t: string, x: number, size = 10, f = font, color = INK) => page.drawText(safe(t), { x, y, size, font: f, color })
  const right = (t: string, xRight: number, size = 10, f = font, color = INK) =>
    page.drawText(safe(t), { x: xRight - f.widthOfTextAtSize(safe(t), size), y, size, font: f, color })

  text(q.company, M, 16, bold)
  right("QUOTATION", A4[0] - M, 16, bold)
  y -= 18
  if (q.companyTrn) text(`TRN ${q.companyTrn}`, M, 9, font, MUTED)
  right("DRAFT, not yet issued", A4[0] - M, 9, font, MUTED)
  y -= 28
  text("Quote for", M, 9, font, MUTED)
  right(`Number ${q.number}`, A4[0] - M, 10)
  y -= 14
  text(q.client, M, 12, bold)
  right(`Date ${q.date}`, A4[0] - M, 10)
  y -= 28

  const cols = { desc: M, qty: 340, unit: 420, total: A4[0] - M }
  page.drawLine({ start: { x: M, y: y + 12 }, end: { x: A4[0] - M, y: y + 12 }, thickness: 0.8, color: RULE })
  text("Description", cols.desc, 9, bold, MUTED)
  right("Qty", cols.qty + 30, 9, bold, MUTED)
  right("Unit price", cols.unit + 60, 9, bold, MUTED)
  right("Amount", cols.total, 9, bold, MUTED)
  y -= 8
  page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.8, color: RULE })
  y -= 16

  for (const l of q.lines) {
    const rows = wrap(l.description, cols.qty - cols.desc - 20, 10, measure)
    if (y - rows.length * 13 < M + 120) {
      page = doc.addPage(A4)
      y = A4[1] - M
    }
    right(String(l.qty), cols.qty + 30)
    right(amount(l.unit_price, q.currency), cols.unit + 60)
    right(amount(l.line_total, q.currency), cols.total)
    for (const r of rows) {
      text(r, cols.desc)
      y -= 13
    }
    y -= 4
  }

  y -= 6
  page.drawLine({ start: { x: 340, y: y + 10 }, end: { x: A4[0] - M, y: y + 10 }, thickness: 0.8, color: RULE })
  for (const [label, value, strong] of [
    ["Subtotal", q.subtotal, false],
    ["VAT", q.vat, false],
    ["Total", q.total, true],
  ] as [string, number, boolean][]) {
    text(label, 360, strong ? 11 : 10, strong ? bold : font)
    right(amount(value, q.currency), cols.total, strong ? 11 : 10, strong ? bold : font)
    y -= 16
  }

  if (q.notes) {
    y -= 14
    text("Notes", M, 9, bold, MUTED)
    y -= 13
    for (const r of wrap(q.notes, A4[0] - 2 * M, 9, measure).slice(0, 12)) {
      text(r, M, 9, font, MUTED)
      y -= 12
    }
  }

  page.drawText(safe("Draft for review. Prices and terms are confirmed when the quotation is issued in HighMast."), {
    x: M,
    y: M - 10,
    size: 8,
    font,
    color: MUTED,
  })
  return await doc.save()
}
