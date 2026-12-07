/** Customer-facing PDF names for commercial documents (Deno edge). */
export type DocumentPdfKind =
  | "quotation"
  | "receipt"
  | "delivery-note"
  | "invoice"
  | "credit-note"

const LABELS: Record<DocumentPdfKind, string> = {
  quotation: "Quotation",
  receipt: "Receipt",
  "delivery-note": "Delivery Note",
  invoice: "Invoice",
  "credit-note": "Credit Note",
}

/** `Quotation - RR-01-26003 | Acme Co` */
export function documentPdfFilename(input: {
  kind: DocumentPdfKind
  reference?: string | null
  company?: string | null
}): string {
  const label = LABELS[input.kind] || "Document"
  const reference = String(input.reference || "").trim() || "DRAFT"
  const company = String(input.company || "").trim() || "Client"
  return `${label} - ${reference} | ${company}`
}

/** Safe download filename; keeps spaces and `|`. */
export function sanitizePdfFilename(hint: string): string {
  const raw = String(hint || "document").trim() || "document"
  const withoutExt = raw.replace(/\.pdf$/i, "").trim() || "document"
  const cleaned =
    withoutExt
      .replace(/[<>:"/\\?*\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/-{2,}/g, "-")
      .trim()
      .replace(/^[-.]+|[-.]+$/g, "") || "document"
  return `${cleaned}.pdf`
}
