/**
 * Short-lived signed PDF links from the private generated-pdfs bucket.
 * Same files as HighMast Download PDF — never permanent public URLs.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2"
import {
  documentPdfFilename,
  sanitizePdfFilename,
  type DocumentPdfKind,
} from "../_shared/documentPdfFilename.ts"
import { GENERATED_PDF_BUCKET, GENERATED_PDF_LINK_SECONDS, generatedPdfPath, quotePdfNumber } from "../highmast-mcp/highmastMcp.bundle.js"
import { isRrBusinessDocument } from "./filters.ts"

export type Row = Record<string, unknown>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Kind = "quote" | "invoice" | "delivery-note"

const KINDS: Record<Kind, { table: string; label: string; idArg: string; numberArg: string; numberCols: string[] }> = {
  quote: {
    table: "quotations",
    label: "quote",
    idArg: "quote_id",
    numberArg: "quote_number",
    numberCols: ["reference_number", "quote_id"],
  },
  invoice: {
    table: "invoices",
    label: "invoice",
    idArg: "invoice_id",
    numberArg: "invoice_number",
    numberCols: ["reference_number"],
  },
  "delivery-note": {
    table: "delivery_notes",
    label: "delivery note",
    idArg: "delivery_note_id",
    numberArg: "delivery_note_number",
    numberCols: ["reference_number"],
  },
}

export const PDF_LINK_SECONDS = GENERATED_PDF_LINK_SECONDS as number

async function findDocument(db: SupabaseClient, kind: Kind, id: string, number: string): Promise<Row> {
  const k = KINDS[kind]
  if (!id && !number) throw new Error(`Send ${k.idArg} or ${k.numberArg}.`)
  if (id && !UUID_RE.test(id)) throw new Error(`${k.idArg} must be a UUID.`)
  let rows: Row[] = []
  if (id) {
    const res = await db.from(k.table).select("*").eq("id", id).limit(1)
    if (res.error) throw new Error(res.error.message)
    rows = (res.data as Row[]) || []
  } else {
    for (const col of k.numberCols) {
      const res = await db.from(k.table).select("*").eq(col, number).limit(2)
      if (res.error) throw new Error(res.error.message)
      rows = (res.data as Row[]) || []
      if (rows.length) break
    }
  }
  if (rows.length > 1) throw new Error(`More than one ${k.label} matches; send ${k.idArg}.`)
  const row = rows[0]
  if (!row) throw new Error(`No ${k.label} ${id || number} (or not visible to this key).`)
  if (row.deleted_at) throw new Error(`That ${k.label} is deleted.`)
  if (!isRrBusinessDocument({
    reference_number: String(row.reference_number || ""),
    division_code: String(row.division_code || ""),
  })) {
    throw new Error(`That ${k.label} is outside Red Reach Shortcuts scope.`)
  }
  return row
}

async function signedUrl(db: SupabaseClient, path: string, downloadName: string): Promise<string> {
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (db as any).storage.from(GENERATED_PDF_BUCKET).createSignedUrl(
    path,
    PDF_LINK_SECONDS,
    { download: downloadName },
  )
  if (error || !data?.signedUrl) {
    throw new Error(`Could not make a PDF link${error?.message ? `: ${error.message}` : ""}.`)
  }
  return String(data.signedUrl)
}

async function storedExists(db: SupabaseClient, path: string): Promise<{ size_bytes: number; generated_at: string | null } | null> {
  const folder = path.slice(0, path.indexOf("/"))
  const file = path.slice(path.indexOf("/") + 1)
  // deno-lint-ignore no-explicit-any
  const { data, error } = await (db as any).storage.from(GENERATED_PDF_BUCKET).list(folder, { search: file, limit: 10 })
  if (error) {
    if (/not found|bucket/i.test(error.message || "")) {
      throw new Error("The generated-pdfs bucket is not set up yet.")
    }
    throw new Error(error.message)
  }
  const hit = ((data || []) as { name: string; updated_at?: string; created_at?: string; metadata?: { size?: number } }[])
    .find((f) => f.name === file)
  if (!hit) return null
  return { size_bytes: Number(hit.metadata?.size || 0), generated_at: hit.updated_at || hit.created_at || null }
}

function fileName(kind: Kind, row: Row, number: string): string {
  const pdfKind: DocumentPdfKind =
    kind === "quote"
      ? "quotation"
      : kind === "delivery-note"
        ? "delivery-note"
        : String(row.document_kind || "").toLowerCase() === "credit_note"
          ? "credit-note"
          : "invoice"
  return sanitizePdfFilename(
    documentPdfFilename({
      kind: pdfKind,
      reference: number,
      company: String(row.client || row.company_name || ""),
    }),
  )
}

/** Renders a fresh PDF with HighMast's own Download PDF code (Vercel renderer). */
export type PdfRender = (kind: Kind, id: string) => Promise<void>

export type PdfOptions = {
  /** Make a fresh PDF first (RENDER_PDF_URL set and not in test mode). */
  render?: PdfRender | null
  /** Return the file itself instead of a signed link. */
  wantFile?: boolean
}

export type PdfFile = { file: Uint8Array; file_name: string }

export async function getDocumentPdf(
  db: SupabaseClient,
  kind: Kind,
  opts: { id?: string | null; number?: string | null },
  pdfOpts: PdfOptions = {},
): Promise<Row | PdfFile> {
  const k = KINDS[kind]
  const row = await findDocument(db, kind, String(opts.id || "").trim(), String(opts.number || "").trim())
  const number =
    kind === "quote"
      ? quotePdfNumber(row as { reference_number?: string; quote_id?: string })
      : String(row.reference_number || "")
  // Draft quotes have a PDF too (filed under their Q- draft number), like the AI connector.
  const draft = kind === "quote" && String(row.status || "") === "Draft"
  if (!number || (!draft && (/^Q-/i.test(number) || /DRAFT/i.test(number)))) {
    throw new Error(`This ${k.label} has no customer-facing number yet - finalize it in HighMast first, then Download PDF once.`)
  }
  const path = generatedPdfPath(kind, number, typeof row.tenant_id === "string" ? row.tenant_id : null)
  if (!path) throw new Error(`No PDF path for ${k.label} ${number}.`)
  let rendered = false
  let renderError = ""
  if (pdfOpts.render) {
    try {
      await pdfOpts.render(kind, String(row.id))
      rendered = true
    } catch (e) {
      renderError = e instanceof Error ? e.message : String(e)
    }
  }
  const info = await storedExists(db, path)
  if (!info) {
    throw new Error(
      renderError
        ? `${renderError} No earlier copy of ${k.label} ${number} is saved either.`
        : `No PDF of ${k.label} ${number} is saved yet. Open it in HighMast and click Download PDF once; after that Shortcuts returns that exact file as a 1-hour signed link.`,
    )
  }
  const name = fileName(kind, row, number)
  if (pdfOpts.wantFile) {
    // deno-lint-ignore no-explicit-any
    const { data, error } = await (db as any).storage.from(GENERATED_PDF_BUCKET).download(path)
    if (error || !data) throw new Error(`Could not read the PDF${error?.message ? `: ${error.message}` : ""}.`)
    return { file: new Uint8Array(await (data as Blob).arrayBuffer()), file_name: name }
  }
  return {
    [k.idArg]: row.id,
    [k.numberArg]: number,
    status: row.status ?? null,
    draft,
    file_name: name,
    signed_url: await signedUrl(db, path, name),
    expires_in_seconds: PDF_LINK_SECONDS,
    size_bytes: info.size_bytes,
    generated_at: info.generated_at,
    fresh: rendered,
    render_error: renderError || null,
    source: rendered ? "made just now with HighMast Download PDF" : "saved by HighMast Download PDF",
    note: "Private short-lived URL - not a permanent public link.",
  }
}

export function isPdfFile(v: Row | PdfFile): v is PdfFile {
  return (v as PdfFile).file instanceof Uint8Array
}

/** Payment receipts are app-rendered only (not in generated-pdfs). */
export async function getPaymentReceiptInfo(db: SupabaseClient, invoiceId: string): Promise<Row> {
  if (!UUID_RE.test(invoiceId)) throw new Error("invoice_id must be a UUID.")
  const invRes = await db.from("invoices").select("*").eq("id", invoiceId).maybeSingle()
  if (invRes.error) throw new Error(invRes.error.message)
  const inv = invRes.data as Row | null
  if (!inv) throw new Error("No invoice with that id is visible to this key.")
  if (!isRrBusinessDocument({
    reference_number: String(inv.reference_number || ""),
    division_code: String(inv.division_code || ""),
  })) {
    throw new Error("That invoice is outside Red Reach Shortcuts scope.")
  }
  const ref = String(inv.reference_number || "")
  const pays = await db.from("payment_log").select("*").eq("invoice_ref", ref).order("created_at")
  if (pays.error) throw new Error(pays.error.message)
  const payments = (pays.data as Row[]) || []
  const payStatus = String(inv.payment_status || "")
  return {
    invoice_id: inv.id,
    invoice_number: ref,
    payment_status: payStatus,
    client: inv.client,
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      date: p.date,
      method: p.method,
      reference: p.reference || p.bank_reference || null,
    })),
    receipt_ready: payStatus === "Paid" && payments.length > 0,
    highmast_url: `https://highmast.redreach.ae/document/receipt/${inv.id}`,
    pdf: {
      available_via_generated_pdfs: false,
      reason:
        "Payment receipts are rendered in the HighMast app (browser PDF), not stored in the generated-pdfs bucket. Open highmast_url while signed in, or Download PDF there. Shortcuts will not invent a receipt PDF.",
    },
  }
}
