import { amountText } from '../lib/money/index'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowLeft, CloudUpload, Download, ExternalLink, FileUp, Link2, Mail, MessageCircle, Moon, Paperclip, Printer, Receipt, Sun, Truck } from 'lucide-react'
import { db } from '../lib/db'
import { DIVISIONS, VAT_RATE } from '../lib/config'
import type { Attachment, Client, CrmContact, CrmEntry, CustomerDocument, DeliveryNote, Invoice, LineItem, Quotation } from '../lib/types'
import { useI18n } from '../contexts/I18nContext'
import { useSettings } from '../contexts/SettingsContext'
import { useToast } from '../contexts/ToastContext'
import { formatAED } from '../lib/money'
import { BASE_CURRENCY, formatMoneyAmount } from '../lib/currency'
import { isWandersDivision } from '../lib/wandersConfig'
import { buildWandersTermsText } from '../lib/wandersTerms'
import {
  columnLabel,
  getDivisionQuoteFormat,
  resolveDivisionCode,
  type QuoteColumnId,
} from '../lib/divisionQuoteFormats'
import { CONNECT_PARTNER } from '../lib/seedDivisionCatalogues'
import {
  loadLineItems,
  applyDiscount,
  calcTotals,
  toDraftItems,
  quoteOffsetsVat,
  savedVatRate,
  vatRateToPercent,
  saveLineItems,
} from '../lib/lineItems'
import {
  getDeliveryNote,
  loadDeliveryNoteLineItems,
  saveDeliveryNoteLineItems,
} from '../lib/deliveryNoteStore'
import { isTempDocumentRef } from '../lib/documentRefs'
import {
  DOCUMENT_LINES_CSV_COLUMNS,
  DOCUMENT_LINES_CSV_HEADERS,
  documentLineRowToDraft,
} from '../lib/documentLinesCsv'
import {
  deleteSignedDeliveryNoteAttachment,
  loadSignedDeliveryNoteAttachments,
} from '../lib/signedDeliveryNotes'
import { errorMessage } from '../lib/errors'
import { csvRowsToObjects, exportListCsv, parseCsv, parseListIoRows } from '../lib/listIo'
import { PRODUCT } from '../lib/product'
import { buildWhatsAppUrl } from '../lib/whatsapp'
import { logWaMeTouchpoint } from '../lib/phase4/whatsappStore'
import { resolveLogoUrl } from '../lib/brand'
import Bi from '../components/documents/Bi'
import { dueDate as contractDueDate, longDate as contractLongDate } from '../lib/serviceContracts'
import { BilingualContext } from '../components/documents/bilingualContext'
import { readBilingualPreference, saveBilingualPreference } from '../lib/bilingualDocs/arabicLabels'
import {
  displayDocumentReference,
  invoiceDocumentTitle,
  invoiceKind,
  printsDraftBanner,
  downloadBlob,
  elementToPdfBlob,
  PDF_PAGE_LAYOUTS,
  readPdfPageLayout,
  savePdfPageLayout,
  type PdfPageLayout,
  quoteValidUntil,
} from '../lib/documents'
import { VIEWER_BACKDROP, loadViewerTheme, saveViewerTheme, toggleViewerTheme, type ViewerTheme } from '../lib/viewerTheme'
import styles from './DocumentPage.module.css'
import EInvoicePanel from '../components/phase4/EInvoicePanel'
import {
  DELIVERY_NOTE_COLUMNS,
  canCreateDeliveryNoteFromQuote,
  createDeliveryNoteFromQuote,
  deliveryNoteTotalQty,
  parseDocumentType,
  type PrintableDocType,
} from '../lib/deliveryNotes'
import { canGenerateInvoiceReceipt } from '../lib/invoiceReceipt'
import { documentPdfFilename, type DocumentPdfKind } from '../lib/documentPdfFilename'
import { effectiveMoq, resolveMoqAwareScopeNotes, shouldPrintMoq } from '../lib/moqDisplay'
import { hydrateContacts, primaryContact } from '../lib/contacts'
import { billToLines, findClientByCompany, missingBillToFields, resolveBillToParty } from '../lib/clientLookup'
import { isZohoMailEnabled } from '../lib/zoho'
import EmailComposeModal from '../components/EmailComposeModal'
import QuoteAcceptLinksModal from '../components/quotes/QuoteAcceptLinksModal'
import { canHaveAcceptLink, canManageAcceptLinks } from '../lib/quoteAccept'
import { pdfBase64FromDataUrl } from '../lib/quoteAcceptStore'
import LinkDriveFileModal from '../components/LinkDriveFileModal'
import SaveToFolderPrompt from '../components/SaveToFolderPrompt'
import { logActivity } from '../lib/activity'
import { findCrmByCompany, syncCrmFromQuote } from '../lib/crmSync'
import { ensureCompanyFromDocument } from '../lib/ensureCompanyFromDocument'
import { loadCustomerDocuments, uploadPdfToCustomerDrive } from '../lib/customerFiles'
import { useAuth } from '../contexts/AuthContext'
import { saveGeneratedPdf, trySaveGeneratedPdf } from '../lib/generatedPdfs'
import {
  PDF_RENDER_WATCHDOG_MS,
  pdfRenderStage,
  pdfRenderWatchdogError,
  reportPdfRender,
  setPdfRenderStage,
} from '../lib/pdfRenderSession'
import { quotePdfNumber } from '../lib/highmastMcp'
import { liveInvoiceExists, loadPoDeliveryContext, type PoDeliveryContext } from '../lib/deliveryNoteLinksStore'
import { deliveredBeforeNote, dnPoLineBalances, fillDescriptionsFromPo, printedPoSummary } from '../lib/deliveryNotePoLines'
import {
  applyMessageTemplate,
  DEFAULT_EMAIL_INVOICE_BODY,
  DEFAULT_EMAIL_INVOICE_SUBJECT,
  DEFAULT_EMAIL_QUOTE_BODY,
  DEFAULT_EMAIL_QUOTE_SUBJECT,
  DEFAULT_WHATSAPP_QUOTE,
} from '../lib/templates'
import { companyNameOf, companyBrandOf } from '../lib/companyIdentity'

/**
 * renderMode: the AI connector's PDF renderer (/render-pdf/...). Same page and
 * same Download PDF code; it makes the PDF once, saves it to the private
 * generated-pdfs bucket and reports back through window.__HM_PDF_DONE.
 */
export default function DocumentPage({ renderMode = false }: { renderMode?: boolean } = {}) {
  const { type = 'quote', id = '' } = useParams<{ type: string; id: string }>()
  const docType: PrintableDocType = parseDocumentType(type)
  const { t } = useI18n()
  const { settings, loading: settingsLoading } = useSettings()
  const { showToast } = useToast()
  const { user, userRole, appUserId, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const sheetRef = useRef<HTMLDivElement>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [quote, setQuote] = useState<Quotation | null>(null)
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [deliveryNote, setDeliveryNote] = useState<DeliveryNote | null>(null)
  /** The delivery note's invoice still bills it (not archived, cancelled or gone). */
  const [dnBilled, setDnBilled] = useState(false)
  const [dnPo, setDnPo] = useState<PoDeliveryContext | null>(null)
  const [items, setItems] = useState<LineItem[]>([])
  const [einvOpen, setEinvOpen] = useState(false)
  const [client, setClient] = useState<Client | null>(null)
  const [emailContacts, setEmailContacts] = useState<CrmContact[]>([])
  const [pdfBusy, setPdfBusy] = useState(false)
  /** Compress blank vertical space so PDFs prefer one A4; else uniform 2-page split. */
  const [pageLayout, setPageLayoutState] = useState<PdfPageLayout>(readPdfPageLayout)
  // Arabic bilingual PDFs: fixed labels print in English and Arabic (docs/modules/arabic-bilingual-pdfs.md).
  const [bilingual, setBilingualState] = useState<boolean>(readBilingualPreference)
  const setBilingual = (on: boolean) => {
    setBilingualState(on)
    saveBilingualPreference(on)
  }
  const fitToPage = pageLayout === 'fit'
  const setPageLayout = (layout: PdfPageLayout) => {
    setPageLayoutState(layout)
    savePdfPageLayout(layout)
  }
  const [dnBusy, setDnBusy] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [signedAttachments, setSignedAttachments] = useState<Attachment[]>([])
  const [signedBusy, setSignedBusy] = useState(false)
  const [crmRecord, setCrmRecord] = useState<CrmEntry | null>(null)
  const [driveLinks, setDriveLinks] = useState<CustomerDocument[]>([])
  const [linkMode, setLinkMode] = useState<'signed' | 'communication' | null>(null)
  const [savePrompt, setSavePrompt] = useState<'email' | 'whatsapp' | null>(null)
  const [acceptOpen, setAcceptOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      async function attachClient(company: string) {
        if (!company) {
          setClient(null)
          setEmailContacts([])
          return
        }
        const c = await findClientByCompany(company)
        setClient(c)
        const crm = await findCrmByCompany(company)
        const fromCrm = crm ? hydrateContacts(crm) : []
        if (fromCrm.length) setEmailContacts(fromCrm)
        else if (c) {
          setEmailContacts(
            hydrateContacts({
              primary_contact: c.primary_contact,
              email_phone: c.email,
              mobile_number: c.mobile,
              contacts: c.contacts,
            }),
          )
        } else setEmailContacts([])
      }

      setQuote(null)
      setInvoice(null)
      setDeliveryNote(null)

      if (docType === 'quote') {
        const { data, error: err } = await db.from('quotations').select('*').eq('id', id).maybeSingle()
        if (err) throw err
        if (!data) throw new Error('Quotation not found')
        const q = data as Quotation
        setQuote(q)
        const lines = await loadLineItems('Quote', q.quote_id)
        setItems(lines)
        await attachClient(q.client)
        setSignedAttachments([])
        setDriveLinks([])
        const crm = await findCrmByCompany(q.client)
        setCrmRecord(crm)
        try {
          const docs = await loadCustomerDocuments(q.client)
          setDriveLinks(
            docs.filter(
              (d) =>
                d.category === 'signed_quotation' &&
                (d.related_ref === (q.reference_number || q.quote_id) ||
                  d.title.includes(q.reference_number || '')),
            ),
          )
        } catch {
          setDriveLinks([])
        }
      } else if (docType === 'delivery-note') {
        const note = await getDeliveryNote(id)
        if (!note) throw new Error('Delivery note not found')
        setDeliveryNote(note)
        setDnBilled(Boolean(note.invoice_ref))
        if (note.invoice_ref) {
          void liveInvoiceExists(note.invoice_ref).then(setDnBilled).catch(() => undefined)
        }
        const lines = await loadDeliveryNoteLineItems(note.reference_number)
        setItems(lines)
        // The client PO it delivers against: PO quantity and what earlier notes delivered (best effort).
        setDnPo(null)
        if (note.client_po_id) {
          void loadPoDeliveryContext(note.client_po_id, note.reference_number)
            .then((ctx) => {
              setDnPo(ctx)
              // Lines saved without a description print their PO line's text (the item code).
              if (ctx?.lines.length) setItems((cur) => fillDescriptionsFromPo(cur, ctx.lines))
            })
            .catch(() => setDnPo(null))
        }
        await attachClient(note.client)
        const crm = await findCrmByCompany(note.client)
        setCrmRecord(crm)
        try {
          const signed = await loadSignedDeliveryNoteAttachments(note)
          setSignedAttachments(signed)
        } catch {
          setSignedAttachments([])
        }
        try {
          const docs = await loadCustomerDocuments(note.client)
          setDriveLinks(
            docs.filter(
              (d) =>
                d.category === 'signed_delivery_note' &&
                (d.related_ref === note.reference_number ||
                  d.title.includes(note.reference_number || '')),
            ),
          )
        } catch {
          setDriveLinks([])
        }
      } else {
        const { data, error: err } = await db.from('invoices').select('*').eq('id', id).maybeSingle()
        if (err) throw err
        if (!data) throw new Error('Invoice not found')
        const inv = data as Invoice
        setInvoice(inv)
        const lines = await loadLineItems('Invoice', inv.reference_number)
        setItems(lines)
        await attachClient(inv.client)
        setSignedAttachments([])
        const crm = await findCrmByCompany(inv.client)
        setCrmRecord(crm)
        try {
          const docs = await loadCustomerDocuments(inv.client)
          setDriveLinks(
            docs.filter(
              (d) =>
                d.category === 'signed_invoice' &&
                (d.related_ref === inv.reference_number ||
                  d.title.includes(inv.reference_number || '')),
            ),
          )
        } catch {
          setDriveLinks([])
        }
      }
    } catch (e) {
      setError(errorMessage(e, 'Failed to load document'))
    } finally {
      setLoading(false)
    }
  }, [docType, id])

  useEffect(() => {
    void load()
  }, [load])

  const [viewerTheme, setViewerTheme] = useState<ViewerTheme>(() => loadViewerTheme())
  const switchViewerTheme = useCallback(() => {
    setViewerTheme((current) => {
      const next = toggleViewerTheme(current)
      saveViewerTheme(next)
      return next
    })
  }, [])

  // Contract invoices: due date = invoice date + the contract's payment days.
  const [contractPaymentDays, setContractPaymentDays] = useState<number | null>(null)
  const invoiceContractId = invoice?.service_contract_id || ''
  useEffect(() => {
    if (!invoiceContractId) {
      setContractPaymentDays(null)
      return
    }
    let live = true
    void db
      .from('service_contracts')
      .select('payment_days')
      .eq('id', invoiceContractId)
      .maybeSingle()
      .then(({ data }: { data: unknown }) => {
        if (live) setContractPaymentDays((data as { payment_days?: number | null } | null)?.payment_days ?? null)
      })
    return () => {
      live = false
    }
  }, [invoiceContractId])
  const invoiceDueDate = invoice?.date ? contractDueDate(invoice.date, contractPaymentDays) : null

  const doc = quote || invoice || deliveryNote
  const billTo = useMemo(
    () => resolveBillToParty(doc?.client || '', client, crmRecord),
    [doc?.client, client, crmRecord],
  )
  const isDeliveryNote = docType === 'delivery-note'
  const displayRef = displayDocumentReference({
    referenceNumber: quote?.reference_number || invoice?.reference_number || deliveryNote?.reference_number,
    fallbackId: quote?.quote_id,
    status: doc?.status,
  })
  const docDivisionCode = resolveDivisionCode(
    docType === 'quote'
      ? {
          divisionCode: quote?.division_code,
          vertical: quote?.vertical,
          referenceNumber: quote?.reference_number,
        }
      : docType === 'delivery-note'
        ? {
            divisionCode: deliveryNote?.division_code,
            vertical: deliveryNote?.vertical,
            referenceNumber: deliveryNote?.reference_number,
          }
        : {
            // Invoices store brand in `vertical` (no division_code column).
            vertical: invoice?.vertical,
            referenceNumber: invoice?.reference_number,
          },
  )
  const title =
    docType === 'quote'
      ? getDivisionQuoteFormat(docDivisionCode, settings).documentTitle
      : docType === 'delivery-note'
        ? 'DELIVERY NOTE'
        : invoice?.document_kind === 'credit_note'
          ? 'TAX CREDIT NOTE'
          : invoiceDocumentTitle(invoice?.reference_number)
  const quoteFormat = getDivisionQuoteFormat(docDivisionCode, settings)
  const lineColumns = isDeliveryNote ? DELIVERY_NOTE_COLUMNS : quoteFormat.columns
  const backTo =
    docType === 'quote' ? '/quotations' : docType === 'delivery-note' ? '/delivery-notes' : '/invoices'
  // A proforma invoice shows its title only: no DRAFT reference line on the sheet.
  const isProformaInvoice = docType === 'invoice' && invoiceKind(invoice?.reference_number) === 'proforma'
  const isDraft = printsDraftBanner(
    docType,
    displayRef === 'DRAFT' ||
    (quote
      ? !quote.reference_number || quote.status === 'Draft'
      : deliveryNote
        ? deliveryNote.status === 'Draft'
        : invoice?.status === 'Draft'),
  )
  /** Import CSV only when the document is still a draft / temp (proforma) reference. */
  const canImportLines = useMemo(() => {
    if (docType === 'quote' && quote) {
      return (
        quote.status === 'Draft' ||
        !String(quote.reference_number || '').trim() ||
        isTempDocumentRef(quote.reference_number)
      )
    }
    if (docType === 'delivery-note' && deliveryNote) {
      return (
        deliveryNote.status === 'Draft' || isTempDocumentRef(deliveryNote.reference_number)
      )
    }
    if (docType === 'invoice' && invoice) {
      return invoice.status === 'Draft' || isTempDocumentRef(invoice.reference_number)
    }
    return false
  }, [docType, quote, deliveryNote, invoice])
  const division =
    DIVISIONS.find((d) => d.code === docDivisionCode)?.brand ||
    quote?.vertical ||
    invoice?.vertical ||
    deliveryNote?.vertical ||
    ''

  const validityDays = Number(settings.quoteValidityDays || 14) || 14
  const validUntil =
    quote?.valid_until ||
    (quote?.date && quote.status !== 'Draft'
      ? quoteValidUntil(quote.date, validityDays)
      : quote?.date
        ? quoteValidUntil(quote.date, validityDays)
        : null)

  const vatRate = Number(settings.vatRate || VAT_RATE) || VAT_RATE
  const isWandersQuote = docType === 'quote' && isWandersDivision(quote?.division_code)
  const wandersVatEnabled = (settings.wandersApplyVat || 'no').toLowerCase() === 'yes'
  const effectiveVatRate =
    isWandersQuote && !wandersVatEnabled
      ? 0
      : isWandersQuote && settings.wandersVatRate && settings.wandersVatRate !== 'TBC'
        ? Number(settings.wandersVatRate) || 0
        : docType === 'invoice'
          ? savedVatRate(items, vatRate)
          : vatRate
  const docCurrency = (
    (quote && (quote.quotation_currency || quote.currency)) ||
    BASE_CURRENCY
  ).toUpperCase()
  const money = (n: number) => {
    if (docType !== 'quote') return formatAED(n)
    if (docCurrency === 'TBC') {
      return `TBC ${n.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    }
    return formatMoneyAmount(n, docCurrency)
  }
  const goodsQtyLabel = `${deliveryNoteTotalQty(items)} pcs as listed (not an invoice)`
  const dnPoRows = useMemo(
    () =>
      dnPo && deliveryNote
        ? printedPoSummary(
            dnPoLineBalances(dnPo.lines, deliveredBeforeNote(dnPo.delivered, deliveryNote.created_at), items),
          )
        : [],
    [dnPo, deliveryNote, items],
  )
  const wandersLegalReady =
    Boolean(settings.wandersLegalEntityName) &&
    settings.wandersLegalEntityName !== 'TBC' &&
    settings.wandersGoverningLaw &&
    settings.wandersGoverningLaw !== 'TBC'
  const wandersTermsBlock =
    isWandersQuote && quote
      ? buildWandersTermsText({
          includeFlightsClause: true,
          depositPercent: Number(settings.wandersDepositPercent) || 50,
          holdBusinessDays: Number(settings.wandersHoldBusinessDays) || 3,
          balanceDaysBefore: settings.wandersBalanceDaysBefore || '30-45',
          version: settings.wandersTermsVersion,
          governingLaw: settings.wandersGoverningLaw || 'TBC',
          disputeJurisdiction: settings.wandersDisputeJurisdiction || 'TBC',
        })
      : ''
  const summary = useMemo(() => {
    const quote = docType === 'quote' ? (doc as Quotation | null) : null
    const offsetVat = quoteOffsetsVat(quote, settings)
    const discountOpts = {
      discountPercent: offsetVat ? 0 : Number(quote?.discount_percent) || 0,
      discountAmount: offsetVat ? 0 : Number(quote?.discount_amount) || 0,
      offsetVat,
    }
    if (items.length) {
      if (isWandersQuote && !wandersVatEnabled) {
        const subtotal = items.reduce((s, i) => s + Number(i.amount || 0), 0)
        const { discount, taxable } = applyDiscount(subtotal, discountOpts)
        return { subtotal, discount, taxable, vat: 0, total: taxable, offsetVat: false }
      }
      const totals = calcTotals(toDraftItems(items), effectiveVatRate, discountOpts)
      return { ...totals, offsetVat }
    }
    const total = Number(doc && 'amount' in doc ? doc.amount : 0)
    if (effectiveVatRate <= 0) {
      return { subtotal: total, discount: 0, taxable: total, vat: 0, total, offsetVat: false }
    }
    // Back-calc when no line items: amount is already after discount+VAT
    const taxable = total / (1 + effectiveVatRate)
    return {
      subtotal: taxable,
      discount: 0,
      taxable,
      vat: total - taxable,
      total,
      offsetVat: false,
    }
  }, [items, doc, docType, effectiveVatRate, isWandersQuote, wandersVatEnabled, settings])

  async function importLinesCsv(file: File) {
    if (!canImportLines) {
      showToast('Line import is only available on draft documents', 'error')
      return
    }
    setImporting(true)
    try {
      const text = await file.text()
      const { headers, rows } = parseCsv(text)
      const objects = csvRowsToObjects(headers, rows).map((row) => {
        const normalized: Record<string, string> = {}
        for (const c of DOCUMENT_LINES_CSV_COLUMNS) {
          normalized[c.key] = String(row[c.label] ?? row[c.key] ?? '').trim()
        }
        return normalized
      })
      const { ok, errors } = parseListIoRows(objects, DOCUMENT_LINES_CSV_COLUMNS)
      if (!ok.length) {
        showToast(errors[0] || 'No valid line item rows', 'error')
        return
      }
      const drafts = ok.map(documentLineRowToDraft)
      if (!drafts.length) {
        showToast('No valid line item rows', 'error')
        return
      }

      const offsetVat = quoteOffsetsVat(quote, settings)
      const discountOpts = {
        discountPercent: offsetVat ? 0 : Number(quote?.discount_percent) || 0,
        discountAmount: offsetVat ? 0 : Number(quote?.discount_amount) || 0,
        offsetVat,
      }
      const lineVat =
        docType === 'delivery-note'
          ? 0
          : isWandersQuote && !wandersVatEnabled
            ? 0
            : effectiveVatRate
      const totals = calcTotals(drafts, lineVat, discountOpts)
      const who = user?.email || ''

      if (docType === 'quote' && quote) {
        const ref = quote.quote_id
        if (!ref) {
          showToast('Quotation has no draft id for line items', 'error')
          return
        }
        await saveLineItems('Quote', ref, drafts, lineVat)
        const { error } = await db
          .from('quotations')
          .update({
            amount: totals.total,
            updated_by: who,
            updated_at: new Date().toISOString(),
          })
          .eq('id', quote.id)
        if (error) throw error
      } else if (docType === 'invoice' && invoice) {
        const ref = String(invoice.reference_number || '').trim()
        if (!ref) {
          showToast('Invoice has no reference for line items', 'error')
          return
        }
        await saveLineItems('Invoice', ref, drafts, lineVat)
        const { error } = await db
          .from('invoices')
          .update({
            amount: totals.total,
            updated_by: who,
            updated_at: new Date().toISOString(),
          })
          .eq('id', invoice.id)
        if (error) throw error
      } else if (docType === 'delivery-note' && deliveryNote) {
        const ref = String(deliveryNote.reference_number || '').trim()
        if (!ref) {
          showToast('Delivery note has no reference for line items', 'error')
          return
        }
        await saveDeliveryNoteLineItems(ref, drafts)
      } else {
        showToast('Document not loaded', 'error')
        return
      }

      const skipNote = errors.length ? ` · ${errors.length} row(s) skipped` : ''
      showToast(`Imported ${drafts.length} line item(s) into draft${skipNote}`, 'success')
      await load()
    } catch (e) {
      showToast(errorMessage(e, 'Line item CSV import failed'), 'error')
    } finally {
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  /** Where this document's Download PDF copy is kept (generated-pdfs bucket). */
  function pdfCopyTarget(): { kind: PrintableDocType; number: string; tenantId: string | null } | null {
    const tenantOf = (row: unknown) => {
      const t = (row as { tenant_id?: unknown } | null)?.tenant_id
      return typeof t === 'string' ? t : null
    }
    if (docType === 'quote' && quote) return { kind: 'quote', number: quotePdfNumber(quote), tenantId: tenantOf(quote) }
    if (docType === 'invoice' && invoice) return { kind: 'invoice', number: String(invoice.reference_number || ''), tenantId: tenantOf(invoice) }
    if (docType === 'delivery-note' && deliveryNote) return { kind: 'delivery-note', number: String(deliveryNote.reference_number || ''), tenantId: tenantOf(deliveryNote) }
    return null
  }

  function pdfFilenameKind(): DocumentPdfKind {
    if (docType === 'quote') return 'quotation'
    if (docType === 'delivery-note') return 'delivery-note'
    if (invoice?.document_kind === 'credit_note') return 'credit-note'
    return 'invoice'
  }

  function pdfDocumentMeta() {
    return {
      kind: pdfFilenameKind(),
      reference: displayRef,
      company: doc?.client || '',
    }
  }

  function pdfFilenameHint() {
    return documentPdfFilename(pdfDocumentMeta())
  }

  /** The Download PDF file. The AI connector's renderer uses this same function (renderMode). */
  function makeDownloadPdf(sheet: HTMLElement) {
    return elementToPdfBlob(sheet, {
      document: pdfDocumentMeta(),
      fitToPage,
    })
  }

  async function downloadPdf() {
    if (!sheetRef.current) return
    setPdfBusy(true)
    try {
      const { blob, filename } = await makeDownloadPdf(sheetRef.current)
      downloadBlob(blob, filename)
      // Keep this exact file for the AI connector's get_*_pdf tools (private bucket, never blocks the download).
      const copy = pdfCopyTarget()
      if (copy) void trySaveGeneratedPdf(copy.kind, copy.number, blob, copy.tenantId)
      showToast(
        pageLayout === 'split'
          ? 'PDF downloaded (2 pages)'
          : fitToPage
            ? 'PDF downloaded (fit to page)'
            : 'PDF downloaded',
        'success',
      )
    } catch (e) {
      showToast(errorMessage(e, 'PDF failed'), 'error')
    } finally {
      setPdfBusy(false)
    }
  }

  async function savePdfToDrive() {
    if (!sheetRef.current || !doc?.client) return
    let crmId = crmRecord?.id || ''
    if (!crmId) {
      try {
        const found = await findCrmByCompany(doc.client)
        crmId = found?.id || ''
        if (found) setCrmRecord(found)
      } catch {
        /* optional */
      }
    }
    // Quote bill-to may not match CRM yet (or CRM was never created). Ensure the
    // company exists, then look up again — Drive filing needs a CRM row.
    if (!crmId) {
      try {
        const ensured = await ensureCompanyFromDocument({
          company: doc.client,
          address: billTo.address,
          trn: billTo.trn,
          contactName: billTo.primaryContact,
          contactEmail: billTo.email,
          contactPhone: billTo.phone,
          owner: user?.email?.split('@')[0] || '',
          userEmail: user?.email || '',
          source: docType === 'quote' ? 'quotation' : docType === 'invoice' ? 'invoice' : 'delivery_note',
          ensureDriveFolder: true,
        })
        crmId = ensured.crmId || ''
        if (crmId) {
          const found = await findCrmByCompany(doc.client)
          if (found) setCrmRecord(found)
        }
      } catch (e) {
        showToast(errorMessage(e, 'Could not save this company in CRM'), 'error')
        return
      }
    }
    if (!crmId) {
      showToast('Could not find or create this company in CRM', 'error')
      return
    }
    setPdfBusy(true)
    try {
      const { blob, filename } = await elementToPdfBlob(sheetRef.current, {
        document: pdfDocumentMeta(),
        fitToPage,
      })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const category =
        docType === 'quote' ? 'quotation' : docType === 'invoice' ? 'invoice' : 'delivery_note'
      await uploadPdfToCustomerDrive({
        company: doc.client,
        crmId,
        category,
        title: pdfFilenameHint(),
        filename,
        bytes,
        relatedRef: displayRef,
        uploadedBy: user?.email || '',
      })
      await refreshDriveLinks()
      showToast('PDF saved to Google Drive', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not save PDF to Google Drive'), 'error')
    } finally {
      setPdfBusy(false)
    }
  }

  async function refreshDriveLinks() {
    const clientName = doc?.client || ''
    if (!clientName) return
    try {
      const docs = await loadCustomerDocuments(clientName)
      const cat =
        docType === 'quote'
          ? 'signed_quotation'
          : docType === 'invoice'
            ? 'signed_invoice'
            : 'signed_delivery_note'
      setDriveLinks(
        docs.filter(
          (d) =>
            d.category === cat &&
            (d.related_ref === displayRef || d.title.includes(displayRef)),
        ),
      )
    } catch {
      /* optional until SQL */
    }
  }

  async function removeSignedCopy(attachmentId: string) {
    if (!deliveryNote) return
    setSignedBusy(true)
    try {
      await deleteSignedDeliveryNoteAttachment(attachmentId)
      setSignedAttachments((prev) => prev.filter((a) => a.id !== attachmentId))
      showToast('Legacy signed copy removed', 'success')
    } catch (e) {
      showToast(errorMessage(e, 'Could not remove signed copy'), 'error')
    } finally {
      setSignedBusy(false)
    }
  }

  // The email window makes the PDF itself: attached when sent from the person's
  // own mailbox, or a Download button when it falls back to Zoho settings / mail app.
  function prepareEmail() {
    setEmailOpen(true)
  }

  async function makeEmailPdf(): Promise<{ blob: Blob; filename: string }> {
    if (!sheetRef.current) throw new Error('The document is still loading')
    const { blob, filename } = await elementToPdfBlob(sheetRef.current, {
      document: pdfDocumentMeta(),
      fitToPage,
    })
    return { blob, filename }
  }

  async function shareWhatsApp() {
    const p = primaryContact(emailContacts)
    const contactName = quote?.contact_name || p?.name || client?.primary_contact || ''
    const phone = quote?.contact_phone || p?.phone || client?.mobile || ''
    const company = companyNameOf(settings)
    const text = applyMessageTemplate(settings.whatsappQuoteMessage || DEFAULT_WHATSAPP_QUOTE, {
      contactGreeting: contactName ? ` ${contactName}` : '',
      titleLower: title.toLowerCase(),
      ref: displayRef,
      amount: isDeliveryNote ? goodsQtyLabel : money(summary.total),
      company,
      client: doc?.client || '',
      contact: contactName || 'team',
      validUntil: validUntil ? format(new Date(validUntil), 'dd MMM yyyy') : '',
    })
    const url = buildWhatsAppUrl(phone, text, settings.whatsappCountryCode || '971')
    window.open(url, '_blank', 'noopener,noreferrer')
    const clientName = doc?.client || ''
    // Phase 4C: the share also lands on the client timeline as a WhatsApp touchpoint.
    void logWaMeTouchpoint({
      phone,
      body: text,
      clientId: client?.id || null,
      clientName,
      docType: docType === 'invoice' ? 'invoice' : docType === 'delivery-note' ? 'delivery_note' : 'quotation',
      docRef: displayRef,
      userId: appUserId,
      countryCode: settings.whatsappCountryCode || '971',
    })
    const crm = crmRecord || (clientName ? await findCrmByCompany(clientName) : null)
    await logActivity(
      'whatsapp_document',
      docType === 'invoice' ? 'invoice' : docType === 'delivery-note' ? 'delivery_note' : 'quotation',
      displayRef,
      clientName,
      user?.email || '',
      crm?.id || null,
    )
    setSavePrompt('whatsapp')
  }

  async function createDnFromQuote() {
    if (!quote || !canCreateDeliveryNoteFromQuote(quote)) {
      showToast('Finalize this quotation before creating a delivery note', 'error')
      return
    }
    setDnBusy(true)
    try {
      const note = await createDeliveryNoteFromQuote({
        quote,
        who: user?.email || '',
        prefix: settings.deliveryNotePrefix || 'DN',
      })
      showToast(`Delivery note ${note.reference_number} created`, 'success')
      navigate(`/document/delivery-note/${note.id}`)
    } catch (e) {
      showToast(errorMessage(e, 'Could not create delivery note'), 'error')
    } finally {
      setDnBusy(false)
    }
  }

  async function markQuoteSent() {
    if (docType !== 'quote' || !quote) return
    if (!['Finalized', 'Draft'].includes(quote.status)) return
    if (quote.status === 'Sent') return
    // Only promote Finalized → Sent (Draft stays draft until finalized)
    if (quote.status !== 'Finalized') return
    const { error: err } = await db
      .from('quotations')
      .update({
        status: 'Sent',
        updated_at: new Date().toISOString(),
      })
      .eq('id', quote.id)
    if (!err) {
      setQuote({ ...quote, status: 'Sent' })
      await syncCrmFromQuote({
        client: quote.client,
        quoteRef: quote.reference_number,
        quoteStatus: 'Sent',
      })
    }
  }

  async function onEmailSent() {
    const clientName = doc?.client || ''
    const crm = crmRecord || (clientName ? await findCrmByCompany(clientName) : null)
    await logActivity(
      docType === 'invoice' ? 'email_invoice' : 'email_quote',
      docType === 'invoice' ? 'invoice' : 'quotation',
      displayRef,
      `Emailed ${title.toLowerCase()} to ${clientName || 'client'}`,
      user?.email || '',
      crm?.id || null,
    )
    await markQuoteSent()
    setSavePrompt('email')
  }

  const emailVars = {
    title,
    titleLower: title.toLowerCase(),
    ref: displayRef,
    company: companyNameOf(settings),
    client: doc?.client || '',
    contact:
      quote?.contact_name || primaryContact(emailContacts)?.name || client?.primary_contact || 'team',
    amount: isDeliveryNote ? goodsQtyLabel : money(summary.total),
    validUntil: validUntil ? format(new Date(validUntil), 'dd MMM yyyy') : '',
    validUntilLine: validUntil && docType === 'quote' ? `\nValid until: ${format(new Date(validUntil), 'dd MMM yyyy')}` : '',
  }

  const renderStarted = useRef(false)
  // Render mode: say what the page is waiting on, and give up with a reason
  // instead of leaving the renderer to time out with no explanation.
  useEffect(() => {
    if (!renderMode || renderStarted.current) return
    setPdfRenderStage(pdfRenderStage({ authLoading, docLoading: loading, settingsLoading }))
  }, [renderMode, authLoading, loading, settingsLoading])
  useEffect(() => {
    if (!renderMode) return
    const timer = window.setTimeout(() => {
      reportPdfRender({ ok: false, error: pdfRenderWatchdogError(window.__HM_PDF_STAGE) })
    }, PDF_RENDER_WATCHDOG_MS)
    return () => window.clearTimeout(timer)
  }, [renderMode])

  // Render mode: once the document and letterhead settings are loaded, make the PDF once.
  useEffect(() => {
    if (!renderMode || loading || settingsLoading || renderStarted.current) return
    renderStarted.current = true
    void (async () => {
      try {
        if (error || !doc) throw new Error(error || 'Document not found')
        const target = pdfCopyTarget()
        if (!target || !target.number) throw new Error('This document has no number a PDF can be filed under')
        setPdfRenderStage('drawing the PDF')
        if (typeof document !== 'undefined' && document.fonts?.ready) await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        if (!sheetRef.current) throw new Error('The document sheet did not draw')
        const { blob } = await makeDownloadPdf(sheetRef.current)
        setPdfRenderStage('saving the PDF')
        const saved = await saveGeneratedPdf(target.kind, target.number, blob, target.tenantId)
        if (!saved) throw new Error('PDF storage is not set up')
        reportPdfRender({ ok: true, ...saved })
      } catch (e) {
        reportPdfRender({ ok: false, error: errorMessage(e, 'PDF failed') })
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderMode, loading, settingsLoading, error, doc])

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', background: '#f0f0f0', color: '#333', padding: 40 }}>
        {t('page.document.loading')}
      </div>
    )
  }

  if (error || !doc) {
    return (
      <div style={{ minHeight: '100vh', background: '#f0f0f0', color: '#333', padding: 40 }}>
        <p style={{ color: '#b91c1c' }}>{error || t('page.document.notFound')}</p>
        <Link to={backTo}>{t('page.document.back')}</Link>
      </div>
    )
  }

  // Letterhead pieces, shared by the one-sheet and two-page (terms on page 2) layouts.
  const letterheadHeader = (
    <>
      {isDraft && (
        <div className={styles.draftBanner}>DRAFT - reference not finalized</div>
      )}

      <div className={styles.top}>
        <div>
          <img
            src={resolveLogoUrl(settings.logoUrl, settings.companyName)}
            alt={companyBrandOf(settings)}
            className={styles.logo}
          />
          <div className={styles.company}>
            <div style={{ fontWeight: 700, color: '#111' }}>
              {companyNameOf(settings)}
            </div>
            {settings.address}
            <br />
            {settings.email}
            {settings.phone ? ` · ${settings.phone}` : ''}
            {settings.trn ? (
              <>
                <br />
                <Bi en="TRN" />: {settings.trn}
              </>
            ) : null}
          </div>
          {division ? (
            <span className={styles.divisionPill}>
              {quoteFormat.introEyebrow || division}
            </span>
          ) : null}
        </div>
        <div className={styles.docMeta}>
          <div className={styles.docLabel}><Bi en={title} /></div>
          {isProformaInvoice ? null : <h1>{displayRef}</h1>}
          <div className={styles.metaGrid}>
            <div>
              <span style={{ color: '#555' }}><Bi en="Date" />: </span>
              {doc.date ? format(new Date(doc.date), 'dd MMM yyyy') : '-'}
            </div>
            {docType === 'quote' && validUntil ? (
              <div>
                <span style={{ color: '#555' }}><Bi en="Valid until" />: </span>
                {format(new Date(validUntil), 'dd MMM yyyy')}
              </div>
            ) : null}
            {isDeliveryNote && deliveryNote?.quote_ref ? (
              <div>
                <span style={{ color: '#555' }}><Bi en="Quotation" />: </span>
                {deliveryNote.quote_ref}
              </div>
            ) : null}
            {isDeliveryNote && dnPo?.po_number ? (
              <div>
                <span style={{ color: '#555' }}><Bi en="Client PO" />: </span>
                {dnPo.po_number}
              </div>
            ) : null}
            {isDeliveryNote && deliveryNote?.delivery_date ? (
              <div>
                <span style={{ color: '#555' }}><Bi en="Delivery" />: </span>
                {format(new Date(deliveryNote.delivery_date), 'dd MMM yyyy')}
              </div>
            ) : null}
            {'payment_status' in doc && (
              <div>
                <span style={{ color: '#555' }}><Bi en="Payment" />: </span>
                {doc.payment_status}
              </div>
            )}
            {'status' in doc && (
              <div>
                <span style={{ color: '#555' }}><Bi en="Status" />: </span>
                {doc.status}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  )

  const pageOneBody = (
    <>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 24,
          margin: '24px 0 16px',
        }}
      >
        <div>
          <h3
            style={{
              margin: '0 0 8px',
              fontSize: 11,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#555',
            }}
          >
            <Bi en={isDeliveryNote ? 'Deliver to' : quoteFormat.sectionHeadings.billTo} />
          </h3>
          <p style={{ margin: 0, lineHeight: 1.5, fontSize: 14 }}>
            <strong>{billTo.companyName || doc.client}</strong>
            {quote?.contact_name ? (
              <span>
                <br />
                Attn: {quote.contact_name}
                {quote.contact_email ? ` · ${quote.contact_email}` : ''}
                {quote.contact_phone ? ` · ${quote.contact_phone}` : ''}
              </span>
            ) : null}
            {billToLines(billTo, {
              // Quotation already shows the chosen contact as Attn — don't also
              // print the client's other primary contact underneath.
              includeContact: !quote?.contact_name,
            }).map((line, i) => (
              <span key={`${line.kind}-${i}`}>
                <br />
                {line.text}
              </span>
            ))}
          </p>
        </div>
        <div>
          <h3
            style={{
              margin: '0 0 8px',
              fontSize: 11,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#555',
            }}
          >
            <Bi en={isDeliveryNote ? 'Against quotation' : quoteFormat.sectionHeadings.scope} />
          </h3>
          <p style={{ margin: 0, lineHeight: 1.5, fontSize: 14 }}>{doc.description || '-'}</p>
          {isDeliveryNote && deliveryNote?.quote_ref ? (
            <p style={{ margin: '10px 0 0', fontSize: 12.5, color: '#444', lineHeight: 1.45 }}>
              <strong>Quotation:</strong> {deliveryNote.quote_ref}
              {deliveryNote.ship_to ? (
                <>
                  <br />
                  <strong>Ship to:</strong> {deliveryNote.ship_to}
                </>
              ) : null}
            </p>
          ) : null}
          {docType === 'quote' && quoteFormat.showPartnerFulfillment ? (
            <p style={{ margin: '10px 0 0', fontSize: 12.5, color: '#444', lineHeight: 1.45 }}>
              <strong>Fulfilment partner:</strong> {quoteFormat.partnerName || CONNECT_PARTNER.name}{' '}
              ({CONNECT_PARTNER.location}). {CONNECT_PARTNER.billingNote}
            </p>
          ) : null}
          {docType === 'quote' && quoteFormat.showTripSummary && quote ? (
            <p style={{ margin: '10px 0 0', fontSize: 12.5, color: '#444', lineHeight: 1.45 }}>
              Travel proposal format - passenger counts, dates and inclusions as listed below.
              Flights and visa assistance only when stated.
            </p>
          ) : null}
        </div>
      </div>

      <h3
        style={{
          margin: '18px 0 8px',
          fontSize: 11,
          letterSpacing: '0.12em',
          textTransform: 'uppercase',
          color: '#555',
        }}
      >
        <Bi en={isDeliveryNote ? 'Goods delivered' : quoteFormat.sectionHeadings.lines} />
      </h3>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8, fontSize: 13.5 }}>
        <thead>
          <tr>
            {lineColumns.map((h) => (
              <th
                key={h}
                style={{
                  padding: '10px 8px',
                  borderBottom: '2px solid #222',
                  textAlign:
                    h === 'line' || h === 'sku' || h === 'description' || h === 'sizes'
                      ? 'left'
                      : 'right',
                  fontSize: 11,
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: '#555',
                }}
              >
                <Bi en={columnLabel(h)} stack />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td
                colSpan={lineColumns.length}
                style={{ padding: 12, color: '#555' }}
              >
                <Bi en="No line items" />
              </td>
            </tr>
          ) : (
            items.map((it) => (
              <tr key={it.id}>
                {lineColumns.map((col) => (
                  <td
                    key={col}
                    style={{
                      ...cell,
                      textAlign:
                        col === 'line' ||
                        col === 'sku' ||
                        col === 'description' ||
                        col === 'sizes'
                          ? 'left'
                          : 'right',
                    }}
                  >
                    {renderLineCell(col, it, quoteFormat.showInventorySku)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>

      {isDeliveryNote ? (
        <div style={{ width: 280, margin: '18px 0 0 auto', fontSize: 14 }}>
          <div
            style={{
              ...totalRow,
              marginTop: 6,
              paddingTop: 10,
              borderTop: '2px solid #222',
              fontWeight: 800,
              fontSize: 16,
            }}
          >
            <span><Bi en="Total qty" /></span>
            <span>{deliveryNoteTotalQty(items)}</span>
          </div>
        </div>
      ) : null}
      {isDeliveryNote && dnPoRows.length ? (
        <div style={{ marginTop: 18 }} data-testid="dn-po-summary">
          <h3
            style={{
              margin: '0 0 4px',
              fontSize: 12,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#555',
            }}
          >
            <Bi en={`Against client PO ${dnPo?.po_number || ''}`} />
          </h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr>
                {['Item', 'PO qty', 'Delivered before', 'This delivery', 'Balance on PO'].map((h, i) => (
                  <th
                    key={h}
                    style={{
                      padding: '6px 8px',
                      borderBottom: '1px solid #222',
                      textAlign: i === 0 ? 'left' : 'right',
                      fontSize: 10.5,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: '#555',
                    }}
                  >
                    <Bi en={h} stack />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dnPoRows.map((b) => (
                <tr key={b.line.id}>
                  <td style={{ ...cell, textAlign: 'left' }}>{b.line.description || 'PO line'}</td>
                  <td style={{ ...cell, textAlign: 'right' }}>{b.ordered}</td>
                  <td style={{ ...cell, textAlign: 'right' }}>{b.deliveredBefore}</td>
                  <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{b.thisDelivery}</td>
                  <td style={{ ...cell, textAlign: 'right' }}>{b.leftAfter}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {isDeliveryNote ? null : (
      <div style={{ width: 280, margin: '18px 0 0 auto', fontSize: 14 }}>
        <div style={totalRow}>
          <span><Bi en="Subtotal" /></span>
          <span>{money(summary.subtotal)}</span>
        </div>
        {summary.offsetVat ? (
          <>
            <div style={totalRow}>
              <span><Bi en={`VAT (${vatRateToPercent(effectiveVatRate)}%)`} /></span>
              <span>{money(summary.vat)}</span>
            </div>
            {summary.discount > 0 ? (
              <div style={totalRow}>
                <span>Discount (VAT)</span>
                <span>−{money(summary.discount)}</span>
              </div>
            ) : null}
          </>
        ) : (
          <>
            {summary.discount > 0 ? (
              <div style={totalRow}>
                <span>
                  <Bi en="Discount" />
                  {docType === 'quote' && Number((doc as Quotation).discount_percent) > 0
                    ? ` (${Number((doc as Quotation).discount_percent)}%)`
                    : ''}
                  {docType === 'quote' &&
                  Number((doc as Quotation).discount_amount) > 0 &&
                  !(Number((doc as Quotation).discount_percent) > 0)
                    ? ' (fixed)'
                    : ''}
                </span>
                <span>−{money(summary.discount)}</span>
              </div>
            ) : null}
            <div style={totalRow}>
              <span><Bi en={`VAT (${vatRateToPercent(effectiveVatRate)}%)`} /></span>
              <span>{money(summary.vat)}</span>
            </div>
          </>
        )}
        <div
          style={{
            ...totalRow,
            marginTop: 6,
            paddingTop: 10,
            borderTop: '2px solid #222',
            fontWeight: 800,
            fontSize: 16,
          }}
        >
          <span><Bi en={`Total (${docType === 'quote' ? docCurrency : 'AED'})`} /></span>
          <span>{money(summary.total)}</span>
        </div>
      </div>
      )}
    </>
  )

  const pageTwoBody = (
    <>
      <div style={{ marginTop: 28, fontSize: 12.5, lineHeight: 1.55, color: '#333' }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 13, color: '#c1121f' }}>
          <Bi en={isDeliveryNote ? 'Delivery' : quoteFormat.sectionHeadings.commercial} />
        </h3>
        {isDeliveryNote ? (
          <>
            <div>This document is a delivery note, not a tax invoice.</div>
            <div><Bi en="Delivery" />: {doc.delivery_terms || settings.deliveryTerms || '-'}</div>
            {deliveryNote?.vehicle_notes ? (
              <div>Vehicle / driver: {deliveryNote.vehicle_notes}</div>
            ) : null}
            {deliveryNote?.received_by ? (
              <div>Received by: {deliveryNote.received_by}</div>
            ) : null}
          </>
        ) : (
          <>
        <div>
          <Bi en="Payment terms" />:{' '}
          {'payment_terms' in doc
            ? doc.payment_terms || quoteFormat.defaultPaymentTerms || settings.paymentTerms || '-'
            : quoteFormat.defaultPaymentTerms || settings.paymentTerms || '-'}
        </div>
        {invoiceDueDate ? (
          <div>
            <Bi en="Due date" />: {contractLongDate(invoiceDueDate)}
          </div>
        ) : null}
        {quoteFormat.showDelivery ? (
          <div><Bi en="Delivery" />: {doc.delivery_terms || settings.deliveryTerms || '-'}</div>
        ) : null}
        {quoteFormat.showMoq &&
        'moq' in doc &&
        shouldPrintMoq(doc.moq, settings.moqDefault) ? (
          <div>
            <Bi en="MOQ" />: {effectiveMoq(doc.moq, settings.moqDefault)}
          </div>
        ) : null}
        {docType === 'quote' && quoteFormat.showHoursBilling ? (
          <div style={{ marginTop: 8 }}>
            Hours and rates are as listed. Unused hours policy is editable per client engagement.
          </div>
        ) : null}
        {docType === 'quote' && quote ? (
          <div style={{ marginTop: 10 }}>
            <strong>Quotation currency:</strong> {docCurrency}
            <br />
            <strong>Other payment currencies accepted:</strong>{' '}
            {quote.accept_other_payment_currency === false ? 'No' : 'Yes'}
            {quote.payment_currency && quote.payment_currency !== docCurrency
              ? ` (preferred: ${quote.payment_currency})`
              : ''}
            <br />
            {quote.fx_rate && quote.fx_rate !== 1 ? (
              <>
                <strong>Exchange rate used:</strong> 1 {docCurrency} = {quote.fx_rate}{' '}
                {quote.booking_currency || BASE_CURRENCY}
                {quote.fx_rate_date ? ` (as of ${quote.fx_rate_date})` : ''}
                <br />
              </>
            ) : null}
            {quote.rate_valid_until ? (
              <>
                <strong>Rate valid until:</strong> {quote.rate_valid_until}
                <br />
              </>
            ) : null}
            <strong>Bank / conversion charges borne by:</strong>{' '}
            {quote.charges_borne_by || 'Customer'}
            <br />
            {quote.net_amount_required ? (
              <>
                <strong>Net amount required:</strong> {quote.net_amount_required}
                <br />
              </>
            ) : null}
            {quote.payment_instructions ? (
              <div style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>
                <strong>Payment instructions ({quote.payment_currency || docCurrency}):</strong>
                <br />
                {quote.payment_instructions}
              </div>
            ) : null}
          </div>
        ) : null}
        {settings.accountName && (
          <div style={{ marginTop: 10 }}>
            <strong>Bank:</strong> {settings.bankName} · {settings.accountName}
            <br />
            A/C {settings.bankAccount} · IBAN {settings.iban}
          </div>
        )}
          </>
        )}
      </div>

      {isWandersQuote && (
        <div style={{ marginTop: 18, fontSize: 12.5, lineHeight: 1.55, color: '#333' }}>
          {wandersLegalReady ? (
            <div style={{ marginBottom: 10 }}>
              <strong>Contracting entity:</strong> {settings.wandersLegalEntityName}
              <br />
              {settings.wandersRegisteredAddress}
            </div>
          ) : (
            <div style={{ marginBottom: 10, fontStyle: 'italic', color: '#666' }}>
              Contracting legal-entity details will appear here once confirmed (currently TBC -
              not published as UAE or any assumed jurisdiction).
            </div>
          )}
        </div>
      )}

      {(() => {
        const scopeNotes = isDeliveryNote
          ? ''
          : isWandersQuote
            ? ''
            : resolveMoqAwareScopeNotes({
                showMoq: quoteFormat.showMoq,
                moq: 'moq' in doc ? doc.moq : '',
                moqFallback: settings.moqDefault,
                defaultScopeNotes: quoteFormat.defaultScopeNotes,
                quoteTerms: settings.quoteTerms,
              })
        const blocks = (
          isDeliveryNote
            ? [doc.notes]
            : isWandersQuote
              ? [doc.notes, wandersTermsBlock]
              : [doc.notes, scopeNotes]
        )
          .map((part) =>
            String(part || '')
              .replace(/\n{2,}/g, '\n')
              .trim(),
          )
          .filter(Boolean)
        if (!blocks.length) return null
        return (
          <div style={{ marginTop: 14, fontSize: 12.5, lineHeight: 1.45, color: '#333' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 13, color: '#c1121f' }}>
              <Bi en={quoteFormat.sectionHeadings.terms} />
            </h3>
            <div>
              {blocks.map((block, i) => (
                <p
                  key={`note-block-${i}`}
                  style={{
                    margin: i === 0 ? 0 : '4px 0 0',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {block}
                </p>
              ))}
            </div>
          </div>
        )
      })()}

      {docType === 'quote' ? (
        <p style={{ marginTop: 12, fontSize: 13 }}>
          {isWandersQuote
            ? null
            : quoteFormat.closingNote || settings.quoteClosing || null}
        </p>
      ) : null}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 24,
          margin: '18px 0 10px',
          fontSize: 13,
          fontWeight: 700,
        }}
      >
        <div style={{ borderTop: '1px solid #bbb', paddingTop: 8, marginTop: 12 }}>
          {isDeliveryNote
            ? `Delivered by ${companyNameOf(settings)}`
            : `For ${companyNameOf(settings)}`}
          {isDeliveryNote ? (
            <div style={{ fontWeight: 400, marginTop: 20, color: '#555', fontSize: 12 }}>
              Name / date
            </div>
          ) : null}
        </div>
        <div style={{ borderTop: '1px solid #bbb', paddingTop: 8, marginTop: 12 }}>
          {isDeliveryNote ? 'Received by (goods in good order)' : 'Client acceptance'}
          {isDeliveryNote ? (
            <div style={{ fontWeight: 400, marginTop: 20, color: '#555', fontSize: 12 }}>
              {deliveryNote?.received_by || 'Name / signature / date'}
            </div>
          ) : null}
        </div>
      </div>
    </>
  )

  const letterheadFooter = (
    <div className={styles.footerBar} data-pdf-footer>
      <div>
        {settings.tagline || 'Multi-division commerce · UAE'}
        {settings.website ? ` · ${settings.website}` : ''}
      </div>
      <div className={styles.footerPowered}>{PRODUCT.poweredBy}</div>
    </div>
  )

  return (
    <div
      data-viewer-theme={viewerTheme}
      style={{ minHeight: '100vh', background: VIEWER_BACKDROP[viewerTheme], color: '#111', transition: 'background 0.2s ease' }}
    >
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 8,
          flexWrap: 'wrap',
          padding: '12px 20px',
          background: 'rgba(22, 22, 24, 0.86)',
          backdropFilter: 'saturate(180%) blur(20px)',
          WebkitBackdropFilter: 'saturate(180%) blur(20px)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        }}
      >
        <Link
          to={backTo}
          style={{
            marginRight: 'auto',
            color: 'rgba(255,255,255,0.8)',
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
          }}
        >
          <ArrowLeft size={16} /> {t('page.document.back')}
        </Link>
        <ToolbarBtn onClick={switchViewerTheme}>
          {viewerTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          {viewerTheme === 'dark' ? t('page.document.lightView') : t('page.document.darkView')}
        </ToolbarBtn>
        <ToolbarBtn onClick={() => window.print()}>
          <Printer size={14} /> {t('page.document.print')}
        </ToolbarBtn>
        <label
          title="Choose how the PDF is laid out. Every page keeps the letterhead header and footer."
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 6px 6px 12px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.14)',
            color: '#fff',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {t('page.document.pages')}
          <select
            value={pageLayout}
            onChange={(e) => setPageLayout(e.target.value as PdfPageLayout)}
            aria-label="PDF page layout"
            style={{
              border: 0,
              borderRadius: 999,
              padding: '4px 8px',
              fontSize: 13,
              fontWeight: 600,
              color: '#111',
              background: '#fff',
              cursor: 'pointer',
            }}
          >
            {PDF_PAGE_LAYOUTS.map((option) => (
              <option key={option.value} value={option.value} title={option.hint}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label
          title="Print fixed labels (title, headings, columns, totals) in English and Arabic"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '6px 12px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.14)',
            color: '#fff',
            fontSize: 13,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          <input type="checkbox" checked={bilingual} onChange={(e) => setBilingual(e.target.checked)} />
          {t('page.document.bilingual')}
        </label>
        <input
          ref={importInputRef}
          type="file"
          accept=".csv,text/csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importLinesCsv(file)
          }}
        />
        {canImportLines ? (
          <ToolbarBtn
            onClick={() => importInputRef.current?.click()}
            disabled={importing || loading}
          >
            <FileUp size={14} /> {importing ? 'Importing…' : 'Import CSV'}
          </ToolbarBtn>
        ) : null}
        <ToolbarBtn
          onClick={() => {
            if (!items.length) {
              showToast('No line items to export', 'info')
              return
            }
            const ref =
              (doc && 'reference_number' in doc && doc.reference_number) ||
              (doc && 'reference' in doc && (doc as { reference?: string }).reference) ||
              id
            exportListCsv(
              `${docType}-${String(ref).replace(/\s+/g, '-')}-lines.csv`,
              DOCUMENT_LINES_CSV_HEADERS,
              items.map((it) => ({
                line_no: it.line_no,
                description: it.description,
                sku: it.sku || '',
                qty: it.qty,
                unit_price: it.unit_price,
                unit_cost: it.unit_cost,
                vat_rate: it.vat_rate,
                amount: it.amount,
                vat_amount: it.vat_amount,
                line_total: it.line_total,
                remarks: it.remarks || '',
              })),
            )
            showToast('Line items CSV downloaded', 'success')
          }}
          disabled={!items.length}
        >
          <Download size={14} /> Export CSV
        </ToolbarBtn>
        <ToolbarBtn onClick={() => void downloadPdf()} disabled={pdfBusy}>
          <Download size={14} />{' '}
          {pdfBusy ? t('page.document.preparing') : t('page.document.download')}
        </ToolbarBtn>
        {docType === 'invoice' && invoice ? (
          <ToolbarBtn onClick={() => setEinvOpen((v) => !v)}>
            <Download size={14} /> XML
          </ToolbarBtn>
        ) : null}
        {docType === 'invoice' && invoice && canGenerateInvoiceReceipt(invoice) ? (
          <Link
            to={`/document/receipt/${invoice.id}`}
            style={{
              appearance: 'none',
              border: 0,
              borderRadius: 999,
              padding: '10px 14px',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'rgba(255, 255, 255, 0.14)',
              color: '#fff',
              textDecoration: 'none',
            }}
          >
            <Receipt size={14} /> {t('page.document.receipt')}
          </Link>
        ) : null}
        <ToolbarBtn onClick={() => void savePdfToDrive()} disabled={pdfBusy}>
          <CloudUpload size={14} />{' '}
          {pdfBusy ? t('page.document.saving') : t('page.document.saveToDrive')}
        </ToolbarBtn>
        <ToolbarBtn onClick={prepareEmail} disabled={pdfBusy}>
          <Mail size={14} /> {t('page.document.emailPdf')}
        </ToolbarBtn>
        <ToolbarBtn onClick={() => void shareWhatsApp()} accent>
          <MessageCircle size={14} /> {t('page.document.whatsapp')}
        </ToolbarBtn>
        <ToolbarBtn onClick={() => setLinkMode('signed')}>
          <Link2 size={14} /> {t('page.document.linkSigned')}
        </ToolbarBtn>
        <ToolbarBtn onClick={() => setLinkMode('communication')}>
          <FileUp size={14} /> {t('page.document.linkChat')}
        </ToolbarBtn>
        {docType === 'quote' && quote && canManageAcceptLinks(userRole) && (canHaveAcceptLink(quote) || quote.status === 'Accepted') ? (
          <ToolbarBtn onClick={() => setAcceptOpen(true)}>
            <Link2 size={14} /> {t('page.document.acceptLink')}
          </ToolbarBtn>
        ) : null}
        {docType === 'delivery-note' && deliveryNote ? (
          <ToolbarBtn onClick={() => navigate(`/delivery-notes?edit=${encodeURIComponent(deliveryNote.id)}`)}>
            <Truck size={14} /> Edit quantities
          </ToolbarBtn>
        ) : null}
        {docType === 'delivery-note' && deliveryNote && !dnBilled ? (
          <ToolbarBtn onClick={() => navigate(`/invoices?fromDn=${encodeURIComponent(deliveryNote.id)}`)}>
            <Truck size={14} /> Invoice this delivery
          </ToolbarBtn>
        ) : null}
        {docType === 'quote' && quote && canCreateDeliveryNoteFromQuote(quote) ? (
          <ToolbarBtn onClick={() => void createDnFromQuote()} disabled={dnBusy}>
            <Truck size={14} />{' '}
            {dnBusy ? t('page.document.creating') : t('page.document.deliveryNote')}
          </ToolbarBtn>
        ) : null}
      </div>

      {docType === 'invoice' && invoice ? (
        <EInvoicePanel
          invoice={invoice}
          open={einvOpen}
          items={items}
          seller={{ name: settings.companyName || '', trn: settings.trn || '', address: settings.address || '' }}
          buyer={{ name: billTo.companyName || invoice.client, trn: billTo.trn || '', address: billTo.address || '' }}
          dueDate={invoiceDueDate}
          userRole={userRole}
          onChanged={() => load()}
        />
      ) : null}

      {doc ? (
        <div
          className="no-print"
          style={{
            width: 'min(900px, calc(100% - 24px))',
            margin: '16px auto 0',
            background: '#fff',
            borderRadius: 12,
            padding: '14px 18px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontWeight: 700,
              fontSize: 14,
              marginBottom: 8,
            }}
          >
            <Link2 size={16} /> Customer folder · Google Drive
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: '#555', lineHeight: 1.45 }}>
            Keep signed copies and chat exports on Google Drive. Paste the share link here - the CRM
            only stores the URL (not file bytes).
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <button
              type="button"
              onClick={() => setLinkMode('signed')}
              style={{
                appearance: 'none',
                border: 0,
                borderRadius: 8,
                padding: '8px 12px',
                fontWeight: 600,
                cursor: 'pointer',
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                fontSize: 13,
              }}
            >
              Link signed {isDeliveryNote ? 'delivery note' : title.toLowerCase()}
            </button>
            <button
              type="button"
              onClick={() => setLinkMode('communication')}
              style={{
                appearance: 'none',
                border: '1px solid #ddd',
                borderRadius: 8,
                padding: '8px 12px',
                fontWeight: 600,
                cursor: 'pointer',
                background: '#fff',
                color: '#333',
                fontSize: 13,
              }}
            >
              Link email / WhatsApp
            </button>
            {doc.client ? (
              <Link
                to={`/customer-files?company=${encodeURIComponent(doc.client)}`}
                style={{
                  border: '1px solid #ddd',
                  borderRadius: 8,
                  padding: '8px 12px',
                  fontWeight: 600,
                  textDecoration: 'none',
                  background: '#fff',
                  color: '#333',
                  fontSize: 13,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                Open customer folder
              </Link>
            ) : null}
          </div>
          {driveLinks.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {driveLinks.map((d) => (
                <li key={d.id} style={{ marginBottom: 4 }}>
                  <a href={d.drive_url} target="_blank" rel="noreferrer" style={{ color: '#c1121f' }}>
                    <ExternalLink size={12} style={{ verticalAlign: -1, marginRight: 4 }} />
                    {d.title || 'Google Drive file'}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ margin: 0, fontSize: 12, color: '#888' }}>No Google Drive link for this document yet.</p>
          )}
          {isDeliveryNote && signedAttachments.length > 0 ? (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #eee' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontWeight: 600,
                  fontSize: 13,
                  marginBottom: 6,
                  color: '#888',
                }}
              >
                <Paperclip size={14} /> Legacy copies stored in CRM (prefer Google Drive above)
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {signedAttachments.map((a) => (
                  <li key={a.id} style={{ marginBottom: 4 }}>
                    <a href={a.url} target="_blank" rel="noreferrer" style={{ color: '#888' }}>
                      {a.file_name || 'Signed delivery note'}
                    </a>{' '}
                    <button
                      type="button"
                      disabled={signedBusy}
                      style={{
                        appearance: 'none',
                        border: 0,
                        background: 'transparent',
                        color: '#888',
                        cursor: 'pointer',
                        textDecoration: 'underline',
                        fontSize: 12,
                        padding: 0,
                      }}
                      onClick={() => void removeSignedCopy(a.id)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {docType === 'invoice' && invoice && missingBillToFields(billTo).length > 0 ? (
        <div
          className="no-print"
          role="status"
          style={{
            width: 'min(210mm, calc(100% - 24px))',
            margin: '16px auto 0',
            padding: '10px 14px',
            borderRadius: 10,
            background: '#fff3cd',
            color: '#7a5b00',
            fontSize: 13,
            boxSizing: 'border-box',
          }}
        >
          This client has no {missingBillToFields(billTo).join(' or ')} on file, so it is left off the invoice.{' '}
          <Link to="/invoices" style={{ color: '#7a5b00', fontWeight: 600 }}>
            Edit the invoice
          </Link>{' '}
          and fill in Client address and Client TRN under the client name.
        </div>
      ) : null}

      <BilingualContext.Provider value={bilingual}>
      <div className={styles.preview}>
        {pageLayout === 'split' ? (
          <div ref={sheetRef} className={styles.pageStack} data-pdf-split>
            <div className={`${styles.frame} ${styles.splitPage}`} data-pdf-page>
              <div className={styles.sheet}>
                {letterheadHeader}
                {pageOneBody}
              </div>
              {letterheadFooter}
            </div>
            <div className={`${styles.frame} ${styles.splitPage}`} data-pdf-page>
              <div className={styles.sheet}>
                {letterheadHeader}
                <div className={styles.continuedBody}>{pageTwoBody}</div>
              </div>
              {letterheadFooter}
            </div>
          </div>
        ) : (
          <div ref={sheetRef} className={styles.frame} data-pdf-root>
            <div className={styles.sheet}>
              {letterheadHeader}
              {pageOneBody}
              {pageTwoBody}
            </div>
            {letterheadFooter}
          </div>
        )}
      </div>
      </BilingualContext.Provider>

      {docType === 'quote' && quote ? (
        <QuoteAcceptLinksModal
          open={acceptOpen}
          onClose={() => setAcceptOpen(false)}
          quote={quote}
          makePdfBase64={async () => {
            if (!sheetRef.current) return ''
            const { dataUrl } = await elementToPdfBlob(sheetRef.current, {
              document: pdfDocumentMeta(),
              fitToPage,
            })
            return pdfBase64FromDataUrl(dataUrl)
          }}
        />
      ) : null}
      <EmailComposeModal
        open={emailOpen}
        companyName={doc.client || ''}
        contacts={
          quote?.contact_name || quote?.contact_email
            ? [
                {
                  id: 'quote-contact',
                  name: quote.contact_name || 'Contact',
                  email: quote.contact_email || '',
                  phone: quote.contact_phone || '',
                  role: 'Primary',
                },
                ...emailContacts.filter(
                  (c) =>
                    c.email.toLowerCase() !== String(quote.contact_email || '').toLowerCase() &&
                    c.name.toLowerCase() !== String(quote.contact_name || '').toLowerCase(),
                ),
              ]
            : emailContacts
        }
        defaultSubject={applyMessageTemplate(
          docType === 'invoice'
            ? settings.emailInvoiceSubject || DEFAULT_EMAIL_INVOICE_SUBJECT
            : settings.emailQuoteSubject || DEFAULT_EMAIL_QUOTE_SUBJECT,
          emailVars,
        )}
        defaultBody={applyMessageTemplate(
          docType === 'invoice'
            ? settings.emailInvoiceBody || DEFAULT_EMAIL_INVOICE_BODY
            : settings.emailQuoteBody || DEFAULT_EMAIL_QUOTE_BODY,
          emailVars,
        )}
        zohoEnabled={isZohoMailEnabled(settings)}
        onClose={() => setEmailOpen(false)}
        onSent={() => void onEmailSent()}
        attachPdf={makeEmailPdf}
        attachLabel={`${pdfFilenameHint()}.pdf`}
        linkTo={
          docType === 'quote' && quote?.id
            ? { targetType: 'quotation', targetId: quote.id }
            : docType === 'invoice' && invoice?.id
              ? { targetType: 'invoice', targetId: invoice.id }
              : undefined
        }
      />

      <LinkDriveFileModal
        open={linkMode === 'signed'}
        onClose={() => setLinkMode(null)}
        onSaved={() => refreshDriveLinks()}
        company={doc.client || ''}
        crmId={crmRecord?.id || null}
        uploadedBy={user?.email || ''}
        mode="signed"
        category={
          docType === 'quote'
            ? 'signed_quotation'
            : docType === 'invoice'
              ? 'signed_invoice'
              : 'signed_delivery_note'
        }
        defaultRelatedRef={displayRef}
        relatedRefOptions={displayRef ? [{ value: displayRef, label: displayRef }] : []}
      />

      <LinkDriveFileModal
        open={linkMode === 'communication'}
        onClose={() => setLinkMode(null)}
        onSaved={() => refreshDriveLinks()}
        company={doc.client || ''}
        crmId={crmRecord?.id || null}
        uploadedBy={user?.email || ''}
        mode="communication"
        defaultCategory={savePrompt === 'whatsapp' ? 'whatsapp' : 'email'}
        defaultRelatedRef={displayRef}
        relatedRefOptions={displayRef ? [{ value: displayRef, label: displayRef }] : []}
      />

      <SaveToFolderPrompt
        open={!!savePrompt}
        company={doc.client || ''}
        channel={savePrompt || 'email'}
        onClose={() => setSavePrompt(null)}
        onFileNow={() => setLinkMode('communication')}
      />

      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          html, body { background: #fff !important; margin: 0 !important; }
          a, button { display: none !important; }
          .no-print { display: none !important; }
        }
      `}</style>
    </div>
  )
}

const cell: CSSProperties = {
  padding: '10px 8px',
  borderBottom: '1px solid #e2e2e2',
  textAlign: 'left',
}

const totalRow: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 16,
  padding: '6px 0',
}

function formatSizes(raw: LineItem['sizes_json']): string {
  if (!raw) return '-'
  try {
    const obj = typeof raw === 'string' ? (JSON.parse(raw) as Record<string, number>) : raw
    const parts = Object.entries(obj || {})
      .filter(([, n]) => Number(n) > 0)
      .map(([k, n]) => `${k}:${n}`)
    return parts.length ? parts.join(' ') : '-'
  } catch {
    return '-'
  }
}

function renderLineCell(col: QuoteColumnId, it: LineItem, showSku: boolean): ReactNode {
  switch (col) {
    case 'line':
      return it.line_no
    case 'sku':
      return showSku ? it.sku || '-' : '-'
    case 'description': {
      const image = String(it.image_data || '').trim()
      if (!image) return it.description
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
          }}
        >
          <img
            src={image}
            alt=""
            width={48}
            height={48}
            decoding="sync"
            data-line-image="1"
            style={{
              width: 48,
              height: 48,
              objectFit: 'cover',
              borderRadius: 3,
              border: '1px solid #ddd',
              flexShrink: 0,
              background: '#fff',
            }}
          />
          <span style={{ minWidth: 0 }}>{it.description}</span>
        </div>
      )
    }
    case 'sizes':
      return formatSizes(it.sizes_json)
    case 'qty':
    case 'hours':
      return it.qty
    case 'unit':
      return '-'
    case 'unit_price':
    case 'rate':
      return amountText(it.unit_price)
    case 'amount':
      return amountText(it.amount)
    case 'vat':
      return amountText(it.vat_amount)
    case 'total':
      return amountText(it.line_total)
    case 'period':
      return '-'
    default:
      return '-'
  }
}

function ToolbarBtn({
  children,
  onClick,
  disabled,
  accent,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  accent?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        appearance: 'none',
        border: 0,
        borderRadius: 999,
        padding: '10px 14px',
        fontWeight: 600,
        cursor: disabled ? 'wait' : 'pointer',
        background: accent ? '#25D366' : '#fff',
        // Dark green text on WhatsApp green: white there fails contrast.
        color: accent ? '#063d1d' : '#111',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        opacity: disabled ? 0.6 : 1,
        fontSize: 13,
      }}
    >
      {children}
    </button>
  )
}
