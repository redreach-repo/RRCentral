/**
 * Phase 4F: e-invoice documents. Builds UBL 2.1 XML for the UAE (PINT AE) and
 * Peppol BIS Billing 3.0, adapter payloads for ZATCA, India NIC GST (IRN JSON)
 * and the Philippines BIR EIS, and the pre-flight validator.
 *
 * Nothing here sends anything. Transmission is a separate, human-confirmed
 * step through an Accredited Service Provider (aspAdapters.ts).
 *
 * References: UAE MoF "Electronic Invoice Mandatory Field Requirements" and
 * docs.peppol.eu/poac/ae/pint-ae (PINT AE); docs.peppol.eu/poacc/billing/3.0.
 */
import { add, decMul, money, multiply, sum, toNumber, zero } from '../money/index'
import type { TaxBreakdown, VatCategory } from './taxEngine'

export type EAddress = { street?: string; city?: string; region?: string; postcode?: string; country: string }
export type EParty = { name: string; legalName?: string; taxId?: string; address: EAddress; email?: string }

export type CreditReasonCode = 'price_correction' | 'returned_goods' | 'service_not_delivered' | 'discount_after_sale' | 'duplicate_invoice' | 'cancelled_supply' | 'other'

export const CREDIT_REASONS: { code: CreditReasonCode; label: string }[] = [
  { code: 'price_correction', label: 'Price or quantity correction' },
  { code: 'returned_goods', label: 'Goods returned' },
  { code: 'service_not_delivered', label: 'Service not delivered in full' },
  { code: 'discount_after_sale', label: 'Discount agreed after the sale' },
  { code: 'duplicate_invoice', label: 'Duplicate invoice' },
  { code: 'cancelled_supply', label: 'Supply cancelled' },
  { code: 'other', label: 'Other (explained in the reason)' },
]

export const isCreditReasonCode = (v: unknown): v is CreditReasonCode => CREDIT_REASONS.some((r) => r.code === v)

export type EDocument = {
  kind: 'invoice' | 'credit_note'
  number: string
  issueDate: string
  dueDate?: string | null
  currency: string
  /** Units of AED for one unit of the document currency (needed when the currency is not AED). */
  aedRate?: number | null
  uuid: string
  seller: EParty
  buyer: EParty
  breakdown: TaxBreakdown
  note?: string
  paymentTerms?: string
  /** Credit notes: the invoice it corrects. */
  original?: { number: string; issueDate?: string | null; uuid?: string | null }
  reasonCode?: CreditReasonCode | null
  reasonText?: string | null
}

export const PINT_AE_CUSTOMIZATION = 'urn:peppol:pint:billing-1@ae-1'
export const PINT_PROFILE = 'urn:peppol:bis:billing'
export const PEPPOL_BIS3_CUSTOMIZATION = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0'
export const PEPPOL_BIS3_PROFILE = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0'

export const UAE_TRN = /^1\d{12}03$/
export const UAE_TIN = /^\d{10}$/
export const UAE_PEPPOL_ID = /^0235:\d{10}$/

/** The 10-digit TIN is the first 10 digits of the 15-digit TRN. */
export function tinFromTrn(trn: string | null | undefined): string {
  const t = String(trn || '').replace(/\s/g, '')
  return UAE_TRN.test(t) ? t.slice(0, 10) : ''
}

export const peppolIdFor = (tin: string) => `0235:${tin}`

const ISO_CURRENCIES = new Set(
  'AED AFN ALL AMD AOA ARS AUD AZN BAM BBD BDT BHD BIF BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD GBP GEL GHS GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF YER ZAR ZMW ZWG'.split(' '),
)
export const isIsoCurrency = (c: string) => ISO_CURRENCIES.has(String(c || '').toUpperCase())

/** XML text escape (all five characters). */
export function xmlEscape(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

const amt = (v: number, currency: string) => toNumber(money(v, currency)).toFixed(currency === 'BHD' || currency === 'KWD' || currency === 'OMR' || currency === 'JOD' ? 3 : 2) // money-guard: not money (XML text of an already rounded amount)

/** PINT AE and Peppol use S, Z, E, O and AE; PINT AE accepts S, Z, E and O only. */
const ublCategory = (c: VatCategory) => c

function partyXml(tag: 'AccountingSupplierParty' | 'AccountingCustomerParty', p: EParty, endpoint: { scheme: string; id: string } | null): string {
  const a = p.address
  return `<cac:${tag}><cac:Party>${endpoint ? `<cbc:EndpointID schemeID="${xmlEscape(endpoint.scheme)}">${xmlEscape(endpoint.id)}</cbc:EndpointID>` : ''}<cac:PartyName><cbc:Name>${xmlEscape(p.name)}</cbc:Name></cac:PartyName><cac:PostalAddress>${a.street ? `<cbc:StreetName>${xmlEscape(a.street)}</cbc:StreetName>` : ''}${a.city ? `<cbc:CityName>${xmlEscape(a.city)}</cbc:CityName>` : ''}${a.postcode ? `<cbc:PostalZone>${xmlEscape(a.postcode)}</cbc:PostalZone>` : ''}${a.region ? `<cbc:CountrySubentity>${xmlEscape(a.region)}</cbc:CountrySubentity>` : ''}<cac:Country><cbc:IdentificationCode>${xmlEscape(a.country)}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>${p.taxId ? `<cac:PartyTaxScheme><cbc:CompanyID>${xmlEscape(p.taxId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}<cac:PartyLegalEntity><cbc:RegistrationName>${xmlEscape(p.legalName || p.name)}</cbc:RegistrationName></cac:PartyLegalEntity>${p.email ? `<cac:Contact><cbc:ElectronicMail>${xmlEscape(p.email)}</cbc:ElectronicMail></cac:Contact>` : ''}</cac:Party></cac:${tag}>`
}

type UblFlavour = { customization: string; profile: string; uae: boolean }

function buildUbl(doc: EDocument, flavour: UblFlavour): string {
  const c = doc.currency
  const b = doc.breakdown
  const credit = doc.kind === 'credit_note'
  const root = credit ? 'CreditNote' : 'Invoice'
  const ns = credit ? 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2' : 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'
  const qtyTag = credit ? 'CreditedQuantity' : 'InvoicedQuantity'
  const lineTag = credit ? 'CreditNoteLine' : 'InvoiceLine'
  // Amounts on a credit note are positive in UBL (the document type carries the sign).
  const abs = (v: number) => Math.abs(v)
  const sellerTin = flavour.uae ? tinFromTrn(doc.seller.taxId) : ''
  const buyerTin = flavour.uae ? tinFromTrn(doc.buyer.taxId) : ''
  const sellerEndpoint = flavour.uae ? (sellerTin ? { scheme: '0235', id: sellerTin } : null) : doc.seller.taxId ? { scheme: '9925', id: doc.seller.taxId } : null
  const buyerEndpoint = flavour.uae ? (buyerTin ? { scheme: '0235', id: buyerTin } : null) : doc.buyer.taxId ? { scheme: '9925', id: doc.buyer.taxId } : null

  const subtotals = b.categories
    .map(
      (cat) =>
        `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="${c}">${amt(abs(cat.base), c)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="${c}">${amt(abs(cat.tax), c)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>${ublCategory(cat.category)}</cbc:ID><cbc:Percent>${cat.ratePercent}</cbc:Percent>${cat.category !== 'S' && cat.exemptionReason ? `<cbc:TaxExemptionReason>${xmlEscape(cat.exemptionReason)}</cbc:TaxExemptionReason>` : ''}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`,
    )
    .join('')
  let aedTax = ''
  if (flavour.uae && c !== 'AED' && doc.aedRate && doc.aedRate > 0) {
    const inAed = multiply(money(abs(b.taxTotal), c), String(doc.aedRate))
    aedTax = `<cac:TaxTotal><cbc:TaxAmount currencyID="AED">${amt(toNumber(money(toNumber(inAed), 'AED')), 'AED')}</cbc:TaxAmount></cac:TaxTotal>`
  }
  const lines = b.lines
    .map(
      (l, i) =>
        `<cac:${lineTag}><cbc:ID>${i + 1}</cbc:ID><cbc:${qtyTag} unitCode="C62">${abs(l.qty)}</cbc:${qtyTag}><cbc:LineExtensionAmount currencyID="${c}">${amt(abs(l.net), c)}</cbc:LineExtensionAmount><cac:Item><cbc:Name>${xmlEscape(l.description || `Line ${i + 1}`)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>${ublCategory(l.category)}</cbc:ID><cbc:Percent>${l.ratePercent}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount currencyID="${c}">${abs(l.unitPrice)}</cbc:PriceAmount></cac:Price></cac:${lineTag}>`,
    )
    .join('')
  const reason = credit && doc.reasonCode ? `<cac:DiscrepancyResponse><cbc:ResponseCode>${xmlEscape(doc.reasonCode)}</cbc:ResponseCode>${doc.reasonText ? `<cbc:Description>${xmlEscape(doc.reasonText)}</cbc:Description>` : ''}</cac:DiscrepancyResponse>` : ''
  const billingRef = credit && doc.original ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${xmlEscape(doc.original.number)}</cbc:ID>${doc.original.uuid ? `<cbc:UUID>${xmlEscape(doc.original.uuid)}</cbc:UUID>` : ''}${doc.original.issueDate ? `<cbc:IssueDate>${xmlEscape(doc.original.issueDate)}</cbc:IssueDate>` : ''}</cac:InvoiceDocumentReference></cac:BillingReference>` : ''
  const notes = [doc.note, b.note].filter((x) => String(x || '').trim()).map((x) => `<cbc:Note>${xmlEscape(x)}</cbc:Note>`).join('')

  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="${ns}" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:CustomizationID>${flavour.customization}</cbc:CustomizationID>
<cbc:ProfileID>${flavour.profile}</cbc:ProfileID>
<cbc:ID>${xmlEscape(doc.number)}</cbc:ID>
<cbc:UUID>${xmlEscape(doc.uuid)}</cbc:UUID>
<cbc:IssueDate>${xmlEscape(doc.issueDate)}</cbc:IssueDate>
${!credit && doc.dueDate ? `<cbc:DueDate>${xmlEscape(doc.dueDate)}</cbc:DueDate>\n` : ''}<cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${credit ? '381' : '380'}</cbc:${credit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>
${notes}
<cbc:DocumentCurrencyCode>${c}</cbc:DocumentCurrencyCode>
${flavour.uae && c !== 'AED' ? '<cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>\n' : ''}${reason}${billingRef}
${partyXml('AccountingSupplierParty', doc.seller, sellerEndpoint)}
${partyXml('AccountingCustomerParty', doc.buyer, buyerEndpoint)}
${doc.paymentTerms ? `<cac:PaymentTerms><cbc:Note>${xmlEscape(doc.paymentTerms)}</cbc:Note></cac:PaymentTerms>\n` : ''}<cac:TaxTotal><cbc:TaxAmount currencyID="${c}">${amt(abs(b.taxTotal), c)}</cbc:TaxAmount>${subtotals}</cac:TaxTotal>${aedTax}
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="${c}">${amt(abs(b.netTotal), c)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="${c}">${amt(abs(b.netTotal), c)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="${c}">${amt(abs(b.grossTotal), c)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="${c}">${amt(abs(b.grossTotal), c)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${lines}
</${root}>
`
}

/** UAE PINT AE (Peppol International, UAE specialisation) UBL 2.1 invoice or credit note. */
export const buildPintAeXml = (doc: EDocument) => buildUbl(doc, { customization: PINT_AE_CUSTOMIZATION, profile: PINT_PROFILE, uae: true })

/** Peppol BIS Billing 3.0 (EN 16931) UBL 2.1 invoice or credit note. */
export const buildPeppolBis3Xml = (doc: EDocument) => buildUbl(doc, { customization: PEPPOL_BIS3_CUSTOMIZATION, profile: PEPPOL_BIS3_PROFILE, uae: false })

export type Problem = { field: string; message: string; severity: 'error' | 'warning' }

/** Pre-flight checks before a UAE e-invoice is downloaded as final or sent to an ASP. */
export function validatePintAe(doc: EDocument): Problem[] {
  const out: Problem[] = []
  const err = (field: string, message: string) => out.push({ field, message, severity: 'error' })
  const warn = (field: string, message: string) => out.push({ field, message, severity: 'warning' })
  const c = String(doc.currency || '').toUpperCase()
  const sellerTrn = String(doc.seller.taxId || '').replace(/\s/g, '')

  if (!doc.number.trim()) err('number', 'The document has no number yet.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.issueDate)) err('issueDate', 'The issue date must be a date (YYYY-MM-DD).')
  if (!UAE_TRN.test(sellerTrn)) err('seller.taxId', 'Your TRN must be 15 digits, starting with 1 and ending with 03.')
  const tin = tinFromTrn(sellerTrn)
  if (!UAE_TIN.test(tin)) err('seller.tin', 'Your 10-digit TIN (the first 10 digits of the TRN) could not be read.')
  else if (!UAE_PEPPOL_ID.test(peppolIdFor(tin))) err('seller.endpoint', 'Your Peppol ID must be 0235 followed by your 10-digit TIN.')
  if (!doc.seller.name.trim()) err('seller.name', 'Your company name is missing.')
  if (!doc.buyer.name.trim()) err('buyer.name', 'The customer name is missing.')
  const buyerTrn = String(doc.buyer.taxId || '').replace(/\s/g, '')
  if (doc.buyer.address.country === 'AE') {
    if (buyerTrn && !UAE_TRN.test(buyerTrn)) err('buyer.taxId', "The customer's TRN must be 15 digits, starting with 1 and ending with 03.")
    if (!buyerTrn) warn('buyer.taxId', 'No customer TRN. Fine for a customer that is not VAT registered; a registered business customer needs it.')
  }
  if (!isIsoCurrency(c)) err('currency', `"${doc.currency}" is not an ISO 4217 currency code.`)
  if (c && c !== 'AED' && !(Number(doc.aedRate) > 0)) err('aedRate', 'A document in another currency must also show the VAT total in AED: add the AED exchange rate.')

  const b = doc.breakdown
  if (!b.lines.length) err('lines', 'The document has no lines.')
  for (const cat of b.categories) {
    if (!['S', 'Z', 'E', 'O'].includes(cat.category)) err('categories', `VAT category ${cat.category} is not allowed in PINT AE (use S, Z, E or O).`)
    if (cat.category === 'S' && cat.ratePercent !== 5) err('categories', `Standard-rated lines in the UAE are 5%, not ${cat.ratePercent}%.`)
    if (cat.category !== 'S' && cat.ratePercent !== 0) err('categories', `Category ${cat.category} must be 0%.`)
    if (cat.category !== 'S' && !cat.exemptionReason) err('categories', `Category ${cat.category} needs an exemption reason.`)
  }

  // Rounding: each line, each category and the totals add up to the fils.
  let lineSum = zero(c || 'AED')
  b.lines.forEach((l, i) => {
    const expected = money(decMul(l.qty, l.unitPrice), c || 'AED')
    if (toNumber(expected) !== l.net) err(`lines.${i + 1}`, `Line ${i + 1}: quantity x price is ${toNumber(expected)}, the line says ${l.net}.`)
    lineSum = add(lineSum, money(l.net, c || 'AED'))
  })
  if (toNumber(lineSum) !== b.netTotal) err('netTotal', 'The lines do not add up to the net total.')
  for (const cat of b.categories) {
    const expectedTax = multiply(money(cat.base, c || 'AED'), decMul(cat.ratePercent, '0.01'))
    if (toNumber(expectedTax) !== cat.tax) err('taxTotal', `VAT on the ${cat.category} ${cat.ratePercent}% group should be ${toNumber(expectedTax)}, not ${cat.tax}.`)
  }
  const taxSum = sum(b.categories.map((x) => money(x.tax, c || 'AED')), c || 'AED')
  if (toNumber(taxSum) !== b.taxTotal) err('taxTotal', 'The VAT groups do not add up to the VAT total.')
  if (toNumber(add(money(b.netTotal, c || 'AED'), taxSum)) !== b.grossTotal) err('grossTotal', 'Net plus VAT does not equal the total.')

  if (doc.kind === 'credit_note') {
    if (!doc.original?.number) err('original', 'A credit note must name the invoice it corrects.')
    if (!doc.reasonCode || !isCreditReasonCode(doc.reasonCode)) err('reasonCode', 'A credit note needs a reason code.')
    if (doc.original && !doc.original.uuid) warn('original.uuid', 'The original invoice was never sent as an e-invoice, so it has no e-invoice UUID to reference.')
  }
  return out
}

export const blocking = (problems: Problem[]) => problems.filter((p) => p.severity === 'error')

// ---------------------------------------------------------------------------
// Adapter payloads for other clearance and reporting regimes. These build the
// document only; each regime also needs onboarding with the tax authority or an
// ASP (ZATCA CSID and cryptographic stamp, NIC IRP credentials, BIR EIS
// accreditation) which is done by the provider, never in the browser.
// ---------------------------------------------------------------------------

export type FormatPayload = { standard: string; contentType: string; body: string }

export interface EInvoiceFormatAdapter {
  standard: 'PINT_AE' | 'PEPPOL_BIS_3' | 'UBL_2_1' | 'ZATCA_SA' | 'NIC_GST_IN' | 'BIR_EIS_PH'
  build(doc: EDocument): FormatPayload
}

const ddmmyyyy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso)

export const FORMAT_ADAPTERS: Record<EInvoiceFormatAdapter['standard'], EInvoiceFormatAdapter> = {
  PINT_AE: { standard: 'PINT_AE', build: (d) => ({ standard: 'PINT_AE', contentType: 'application/xml', body: buildPintAeXml(d) }) },
  PEPPOL_BIS_3: { standard: 'PEPPOL_BIS_3', build: (d) => ({ standard: 'PEPPOL_BIS_3', contentType: 'application/xml', body: buildPeppolBis3Xml(d) }) },
  UBL_2_1: { standard: 'UBL_2_1', build: (d) => ({ standard: 'UBL_2_1', contentType: 'application/xml', body: buildPeppolBis3Xml(d) }) },
  ZATCA_SA: {
    standard: 'ZATCA_SA',
    // ZATCA UBL 2.1; the ASP adds the QR code, hash chain and cryptographic stamp.
    build: (d) => ({ standard: 'ZATCA_SA', contentType: 'application/xml', body: buildUbl(d, { customization: 'urn:sa:zatca:einvoicing:reporting:1.0', profile: 'reporting:1.0', uae: false }) }),
  },
  NIC_GST_IN: {
    standard: 'NIC_GST_IN',
    build: (d) => {
      const comps = d.breakdown.components
      const val = (code: string) => comps.filter((x) => x.code === code).reduce((s, x) => s + x.amount, 0) // money-guard: not money (already rounded component amounts for the JSON)
      const body = {
        Version: '1.1',
        TranDtls: { TaxSch: 'GST', SupTyp: d.breakdown.scheme === 'export_zero' ? 'EXPWOP' : 'B2B' },
        DocDtls: { Typ: d.kind === 'credit_note' ? 'CRN' : 'INV', No: d.number, Dt: ddmmyyyy(d.issueDate) },
        SellerDtls: { Gstin: d.seller.taxId || '', LglNm: d.seller.legalName || d.seller.name, Addr1: d.seller.address.street || '', Loc: d.seller.address.city || '', Pin: Number(d.seller.address.postcode) || 0, Stcd: String(d.seller.taxId || '').slice(0, 2) },
        BuyerDtls: { Gstin: d.buyer.taxId || 'URP', LglNm: d.buyer.legalName || d.buyer.name, Pos: String(d.buyer.taxId || d.buyer.address.region || '').slice(0, 2), Addr1: d.buyer.address.street || '', Loc: d.buyer.address.city || '', Pin: Number(d.buyer.address.postcode) || 0, Stcd: String(d.buyer.taxId || d.buyer.address.region || '').slice(0, 2) },
        ItemList: d.breakdown.lines.map((l, i) => ({ SlNo: String(i + 1), PrdDesc: l.description, IsServc: 'N', HsnCd: '', Qty: l.qty, UnitPrice: l.unitPrice, TotAmt: l.net, AssAmt: l.net, GstRt: l.ratePercent, TotItemVal: l.net })),
        ValDtls: { AssVal: d.breakdown.netTotal, CgstVal: val('CGST'), SgstVal: val('SGST'), IgstVal: val('IGST'), TotInvVal: d.breakdown.grossTotal },
        ...(d.kind === 'credit_note' && d.original ? { RefDtls: { PrecDocDtls: [{ InvNo: d.original.number, InvDt: ddmmyyyy(d.original.issueDate || '') }] } } : {}),
      }
      return { standard: 'NIC_GST_IN', contentType: 'application/json', body: JSON.stringify(body, null, 2) }
    },
  },
  BIR_EIS_PH: {
    standard: 'BIR_EIS_PH',
    build: (d) => {
      const body = {
        DocType: d.kind === 'credit_note' ? 'CM' : 'SI',
        DocNo: d.number,
        IssueDate: d.issueDate,
        Currency: d.currency,
        Seller: { TIN: d.seller.taxId || '', RegisteredName: d.seller.legalName || d.seller.name, Address: [d.seller.address.street, d.seller.address.city].filter(Boolean).join(', ') },
        Buyer: { TIN: d.buyer.taxId || '', RegisteredName: d.buyer.legalName || d.buyer.name, Address: [d.buyer.address.street, d.buyer.address.city].filter(Boolean).join(', ') },
        Items: d.breakdown.lines.map((l) => ({ Description: l.description, Qty: l.qty, UnitCost: l.unitPrice, Amount: l.net, VatType: l.category === 'S' ? 'V' : l.category === 'Z' ? 'Z' : 'E' })),
        Totals: { VatableSales: d.breakdown.categories.filter((c) => c.category === 'S').reduce((s, c) => s + c.base, 0), Vat: d.breakdown.taxTotal, TotalAmount: d.breakdown.grossTotal }, // money-guard: not money (already rounded group bases for the JSON)
        ...(d.original ? { RefDocNo: d.original.number } : {}),
      }
      return { standard: 'BIR_EIS_PH', contentType: 'application/json', body: JSON.stringify(body, null, 2) }
    },
  },
}
