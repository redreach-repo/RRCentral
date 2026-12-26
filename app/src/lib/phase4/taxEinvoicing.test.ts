import { describe, expect, it } from 'vitest'
import { COUNTRY_TAX_PROFILES, countryCodeFrom, profileProblems, taxProfileFor } from './taxCountries'
import { computeTax, taxLabel } from './taxEngine'
import { blocking, buildPeppolBis3Xml, buildPintAeXml, FORMAT_ADAPTERS, peppolIdFor, tinFromTrn, validatePintAe, type EDocument } from './einvoice'
import { nextEInvoiceStatus, readProviderReply, safeEndpoint, transmit } from './aspAdapters'

const line = (description: string, qty: number, unitPrice: number) => ({ description, qty, unitPrice })

describe('country tax profiles', () => {
  it('seeds 196 unique countries with valid fields', () => {
    expect(COUNTRY_TAX_PROFILES).toHaveLength(196)
    expect(new Set(COUNTRY_TAX_PROFILES.map((p) => p.country_code)).size).toBe(196)
    expect(COUNTRY_TAX_PROFILES.flatMap(profileProblems)).toEqual([])
    expect(COUNTRY_TAX_PROFILES.every((p) => p.version === 1)).toBe(true)
  })
  it('has the headline rates and e-invoicing standards', () => {
    expect(taxProfileFor('AE')).toMatchObject({ standard_rate: 5, einvoicing_standard: 'PINT_AE', default_currency: 'AED' })
    expect(taxProfileFor('SA')).toMatchObject({ standard_rate: 15, einvoicing_standard: 'ZATCA_SA' })
    expect(taxProfileFor('GB')?.standard_rate).toBe(20)
    expect(taxProfileFor('IN')?.einvoicing_standard).toBe('NIC_GST_IN')
    expect(taxProfileFor('PH')).toMatchObject({ standard_rate: 12, einvoicing_standard: 'BIR_EIS_PH' })
    expect(taxProfileFor('DE')?.einvoicing_standard).toBe('PEPPOL_BIS_3')
  })
  it('reads country names from client records', () => {
    expect(countryCodeFrom('United Arab Emirates')).toBe('AE')
    expect(countryCodeFrom('KSA')).toBe('SA')
    expect(countryCodeFrom('uk')).toBe('GB')
    expect(countryCodeFrom('Atlantis')).toBeNull()
  })
})

describe('tax engine', () => {
  it('domestic VAT for the UAE, KSA, UK and the Philippines', () => {
    const lines = [line('Item', 2, 100)]
    expect(computeTax(lines, { seller: { country: 'AE' }, buyer: { country: 'AE' }, currency: 'AED' })).toMatchObject({ scheme: 'domestic', taxTotal: 10, grossTotal: 210 })
    expect(computeTax(lines, { seller: { country: 'SA' }, buyer: { country: 'SA' }, currency: 'SAR' }).taxTotal).toBe(30)
    expect(computeTax(lines, { seller: { country: 'GB' }, buyer: { country: 'GB' }, currency: 'GBP' }).taxTotal).toBe(40)
    expect(computeTax(lines, { seller: { country: 'PH' }, buyer: { country: 'PH' }, currency: 'PHP' }).taxTotal).toBe(24)
  })
  it('India splits CGST and SGST within a state and uses IGST between states', () => {
    const intra = computeTax([line('Service', 1, 1000)], { seller: { country: 'IN', taxId: '27AAPFU0939F1ZV' }, buyer: { country: 'IN', region: '27' }, currency: 'INR' })
    expect(intra.components.map((c) => [c.code, c.ratePercent, c.amount])).toEqual([['CGST', 9, 90], ['SGST', 9, 90]])
    expect(taxLabel(intra)).toBe('CGST 9% + SGST 9%')
    const inter = computeTax([line('Service', 1, 1000)], { seller: { country: 'IN', taxId: '27AAPFU0939F1ZV' }, buyer: { country: 'IN', taxId: '29AAGCB7383J1Z4' }, currency: 'INR' })
    expect(inter.components.map((c) => [c.code, c.amount])).toEqual([['IGST', 180]])
  })
  it('Canada uses HST, GST plus QST or PST by province', () => {
    const on = computeTax([line('x', 1, 100)], { seller: { country: 'CA' }, buyer: { country: 'CA', region: 'ON' }, currency: 'CAD' })
    expect(on.components).toEqual([{ code: 'HST', ratePercent: 13, base: 100, amount: 13 }])
    const qc = computeTax([line('x', 1, 100)], { seller: { country: 'CA' }, buyer: { country: 'CA', region: 'QC' }, currency: 'CAD' })
    expect(qc.components.map((c) => c.code)).toEqual(['GST', 'QST'])
    expect(qc.taxTotal).toBe(14.98)
    expect(computeTax([line('x', 1, 100)], { seller: { country: 'CA' }, buyer: { country: 'CA', region: 'AB' }, currency: 'CAD' }).taxTotal).toBe(5)
  })
  it('US uses the state rate Finance set, or asks for a provider', () => {
    expect(computeTax([line('x', 1, 100)], { seller: { country: 'US' }, buyer: { country: 'US' }, currency: 'USD', usRatePercent: 8.25 }).taxTotal).toBe(8.25)
    const none = computeTax([line('x', 1, 100)], { seller: { country: 'US' }, buyer: { country: 'US' }, currency: 'USD' })
    expect(none.scheme).toBe('provider_required')
    expect(none.taxTotal).toBe(0)
  })
  it('cross-border is zero-rated export or reverse charge, with the editable footnote', () => {
    const exp = computeTax([line('Goods', 1, 500)], { seller: { country: 'AE' }, buyer: { country: 'GB' }, currency: 'AED' })
    expect(exp).toMatchObject({ scheme: 'export_zero', taxTotal: 0 })
    expect(exp.categories[0].category).toBe('Z')
    expect(exp.note).toContain('Article 45')
    const edited = computeTax([line('Goods', 1, 500)], { seller: { country: 'AE' }, buyer: { country: 'OM' }, currency: 'AED', exportNote: 'Our export note' })
    expect(edited.note).toBe('Our export note')
    const rc = computeTax([line('Consulting', 1, 500)], { seller: { country: 'DE' }, buyer: { country: 'FR', taxId: 'FR12345678901' }, currency: 'EUR', supply: 'services' })
    expect(rc).toMatchObject({ scheme: 'reverse_charge', taxTotal: 0 })
  })
  it('rounds with decimals, not floats', () => {
    const b = computeTax([line('a', 3, 0.1), line('b', 1, 0.2)], { seller: { country: 'AE' }, buyer: { country: 'AE' }, currency: 'AED' })
    expect(b.netTotal).toBe(0.5)
    expect(b.taxTotal).toBe(0.03)
  })
})

const doc = (over: Partial<EDocument> = {}): EDocument => ({
  kind: 'invoice',
  number: 'RR-INV-26001',
  issueDate: '2026-12-20',
  currency: 'AED',
  uuid: '6f1c1f8e-2a3b-4c5d-8e9f-001122334455',
  seller: { name: 'Seller & Co', taxId: '100123456700003', address: { street: '1 Road', city: 'Dubai', country: 'AE' } },
  buyer: { name: 'Buyer <LLC>', taxId: '100987654300003', address: { city: 'Abu Dhabi', country: 'AE' } },
  breakdown: computeTax([line('Widget', 2, 100)], { seller: { country: 'AE' }, buyer: { country: 'AE' }, currency: 'AED' }),
  ...over,
})

describe('PINT AE XML and the validator', () => {
  it('builds a PINT AE invoice with the TIN endpoint and escaped text', () => {
    const xml = buildPintAeXml(doc())
    expect(xml).toContain('<cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>')
    expect(xml).toContain('<cbc:EndpointID schemeID="0235">1001234567</cbc:EndpointID>')
    expect(xml).toContain('<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>')
    expect(xml).toContain('<cbc:TaxAmount currencyID="AED">10.00</cbc:TaxAmount>')
    expect(xml).toContain('Buyer &lt;LLC&gt;')
    expect(xml).toContain('Seller &amp; Co')
    expect(xml).not.toContain('<LLC>')
  })
  it('builds a credit note that references the original and its UUID', () => {
    const xml = buildPintAeXml(doc({ kind: 'credit_note', number: 'CN-2026-0001', original: { number: 'RR-INV-26001', issueDate: '2026-12-20', uuid: 'orig-uuid' }, reasonCode: 'returned_goods', reasonText: 'Two returned' }))
    expect(xml).toContain('<CreditNote ')
    expect(xml).toContain('<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>')
    expect(xml).toContain('<cbc:UUID>orig-uuid</cbc:UUID>')
    expect(xml).toContain('<cbc:ResponseCode>returned_goods</cbc:ResponseCode>')
    expect(xml).toContain('<cbc:CreditedQuantity unitCode="C62">2</cbc:CreditedQuantity>')
  })
  it('adds the AED VAT total for another currency', () => {
    const b = computeTax([line('x', 1, 100)], { seller: { country: 'AE' }, buyer: { country: 'AE' }, currency: 'USD' })
    const xml = buildPintAeXml(doc({ currency: 'USD', aedRate: 3.6725, breakdown: b }))
    expect(xml).toContain('<cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>')
    expect(xml).toContain('<cbc:TaxAmount currencyID="AED">18.36</cbc:TaxAmount>')
  })
  it('passes a valid invoice', () => {
    expect(blocking(validatePintAe(doc()))).toEqual([])
    expect(tinFromTrn('100123456700003')).toBe('1001234567')
    expect(peppolIdFor('1001234567')).toBe('0235:1001234567')
  })
  it('rejects a bad TRN, a bad currency, a missing AED rate and wrong categories', () => {
    const bad = validatePintAe(doc({ seller: { name: 'S', taxId: '200123456700003', address: { country: 'AE' } } }))
    expect(bad.map((p) => p.field)).toEqual(expect.arrayContaining(['seller.taxId', 'seller.tin']))
    expect(validatePintAe(doc({ seller: { name: 'S', taxId: '10012345670003', address: { country: 'AE' } } })).some((p) => p.field === 'seller.taxId')).toBe(true)
    expect(validatePintAe(doc({ currency: 'XYZ' })).some((p) => p.field === 'currency')).toBe(true)
    const usd = computeTax([line('x', 1, 100)], { seller: { country: 'AE' }, buyer: { country: 'AE' }, currency: 'USD' })
    expect(validatePintAe(doc({ currency: 'USD', breakdown: usd })).some((p) => p.field === 'aedRate')).toBe(true)
    const wrong = doc()
    wrong.breakdown = { ...wrong.breakdown, categories: [{ category: 'S', ratePercent: 15, base: 200, tax: 30 }] }
    expect(blocking(validatePintAe(wrong)).length).toBeGreaterThan(0)
  })
  it('catches line rounding errors', () => {
    const d = doc()
    d.breakdown = { ...d.breakdown, lines: [{ ...d.breakdown.lines[0], net: 199.99 }] }
    expect(validatePintAe(d).some((p) => p.field === 'lines.1')).toBe(true)
  })
  it('a credit note needs the original and a reason code', () => {
    const p = validatePintAe(doc({ kind: 'credit_note' }))
    expect(p.map((x) => x.field)).toEqual(expect.arrayContaining(['original', 'reasonCode']))
  })
  it('exports Peppol BIS 3 and the other adapter formats', () => {
    expect(buildPeppolBis3Xml(doc())).toContain('poacc:billing:3.0')
    const nic = JSON.parse(FORMAT_ADAPTERS.NIC_GST_IN.build(doc()).body)
    expect(nic.DocDtls).toMatchObject({ Typ: 'INV', Dt: '20/12/2026' })
    expect(JSON.parse(FORMAT_ADAPTERS.BIR_EIS_PH.build(doc()).body).DocType).toBe('SI')
    expect(FORMAT_ADAPTERS.ZATCA_SA.build(doc()).body).toContain('zatca')
  })
})

describe('ASP adapters (mocked)', () => {
  const xml = buildPintAeXml(doc())
  it('a dry run sends nothing', async () => {
    let called = 0
    const r = await transmit({ provider: 'storecove', documentNumber: 'X', documentUuid: 'u', xml, credentials: { apiKey: 'k_test_1234' }, sandbox: true, dryRun: true, fetchImpl: (async () => { called++; return new Response('{}') }) as typeof fetch })
    expect(r.status).toBe('validated')
    expect(called).toBe(0)
  })
  it('round trip: transmitted, then rejected, with the key redacted from the log', async () => {
    const ok = await transmit({ provider: 'peppol_webhook', documentNumber: 'X', documentUuid: 'u', xml, credentials: { apiKey: 'secret_key_abc', endpoint: 'https://ap.example.com/send' }, sandbox: true, dryRun: false, fetchImpl: (async (_u: string, init: RequestInit) => { expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('u'); return new Response(JSON.stringify({ id: 'ref-1', status: 'queued' }), { status: 202 }) }) as unknown as typeof fetch })
    expect(ok).toMatchObject({ status: 'transmitted', providerReference: 'ref-1' })
    const bad = await transmit({ provider: 'peppol_webhook', documentNumber: 'X', documentUuid: 'u', xml, credentials: { apiKey: 'secret_key_abc', endpoint: 'https://ap.example.com/send' }, sandbox: true, dryRun: false, fetchImpl: (async () => new Response(JSON.stringify({ status: 'rejected', message: 'bad key secret_key_abc' }), { status: 400 })) as unknown as typeof fetch })
    expect(bad.status).toBe('rejected')
    expect(bad.log.body).not.toContain('secret_key_abc')
    expect(bad.message).not.toContain('secret_key_abc')
  })
  it('refuses private or plain http endpoints', async () => {
    expect(safeEndpoint('http://ap.example.com')).toBeNull()
    expect(safeEndpoint('https://192.168.1.4/x')).toBeNull()
    expect(safeEndpoint('https://localhost/x')).toBeNull()
    const r = await transmit({ provider: 'pagero', documentNumber: 'X', documentUuid: 'u', xml, credentials: { apiKey: 'k1234', endpoint: 'https://10.0.0.1/x' }, sandbox: true, dryRun: false })
    expect(r.status).toBe('rejected')
  })
  it('reads cleared replies and keeps statuses moving forward', () => {
    expect(readProviderReply(200, JSON.stringify({ uuid: 'z', status: 'CLEARED' }))).toMatchObject({ status: 'cleared', reference: 'z' })
    expect(nextEInvoiceStatus('cleared', 'not_sent')).toBe(false)
    expect(nextEInvoiceStatus('transmitted', 'cleared')).toBe(true)
  })
})
