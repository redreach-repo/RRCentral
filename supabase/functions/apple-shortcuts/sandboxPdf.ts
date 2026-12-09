/**
 * A plain one-page PDF for a Shortcuts TEST quotation, so the Shortcut's PDF
 * step can be tried in test mode. It is stamped "TEST - NOT A REAL QUOTATION"
 * and never stored. Real quotes use HighMast's own Download PDF (pdfs.ts).
 */

export type Row = Record<string, unknown>

/** PDF strings: Latin-1 only, with ( ) \ escaped. */
function pdfText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
}

const money = (n: unknown) =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Text lines with their font size and boldness. */
type Line = { text: string; size: number; bold?: boolean; gap?: number }

export function sandboxQuoteLines(rec: Row): Line[] {
  const d = (rec.data || {}) as Row
  const c = (d.customer || {}) as Row
  const t = (d.totals || {}) as Row
  const cur = String(t.currency || "AED")
  const out: Line[] = [
    { text: "TEST - NOT A REAL QUOTATION", size: 18, bold: true },
    { text: "Made in Apple Shortcuts test mode. Nothing was saved in HighMast.", size: 10, gap: 22 },
    { text: `Quotation ${String(d.quote_number || "")}`, size: 14, bold: true },
    { text: `Date: ${String(rec.created_at || "").slice(0, 10)}`, size: 10 },
    { text: `Status: ${String(d.status || "Draft")}`, size: 10, gap: 18 },
    { text: "Bill to", size: 11, bold: true },
    { text: String(c.company || ""), size: 10 },
    { text: String(c.name || ""), size: 10 },
    { text: [c.email, c.phone].filter(Boolean).join("  |  "), size: 10, gap: 18 },
    { text: "Items (unit prices before VAT)", size: 11, bold: true },
  ]
  for (const l of (t.lines as Row[] | undefined) || []) {
    out.push({
      text: `${String(l.description || "").slice(0, 70)}   ${l.quantity} x ${money(l.unit_price_ex_vat)} = ${money(l.amount_ex_vat)} ${cur}`,
      size: 10,
    })
  }
  out.push({ text: "", size: 6 })
  out.push({ text: `Subtotal: ${money(t.subtotal)} ${cur}`, size: 10 })
  out.push({ text: `VAT ${t.vat_percent ?? 5}%: ${money(t.vat)} ${cur}`, size: 10 })
  out.push({ text: `Total: ${money(t.total)} ${cur}`, size: 12, bold: true })
  return out.filter((l) => l.text !== undefined)
}

/** Build the PDF bytes. */
export function buildSandboxPdf(rec: Row): Uint8Array {
  const lines = sandboxQuoteLines(rec)
  let y = 800
  const ops: string[] = []
  for (const l of lines) {
    ops.push(`BT /${l.bold ? "F2" : "F1"} ${l.size} Tf 50 ${y} Td (${pdfText(l.text)}) Tj ET`)
    y -= l.gap ?? Math.max(14, l.size + 6)
    if (y < 40) break
  }
  // Diagonal stamp
  ops.push("q 0.85 g BT /F2 54 Tf 0.7071 0.7071 -0.7071 0.7071 140 250 Tm (TEST ONLY) Tj ET Q")
  const content = ops.join("\n")

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let pdf = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
