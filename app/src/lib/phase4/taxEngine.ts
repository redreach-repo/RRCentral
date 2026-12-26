/**
 * Phase 4F: tax engine. Works out the tax on a document from the seller's and
 * the buyer's country (and state or province where it matters), using the
 * versioned country profile. Pure functions; the result is what gets
 * snapshotted on an issued invoice (tax_breakdown) so a later rate change never
 * rewrites an issued document.
 *
 * Amounts use the decimal money helpers (no float rounding). Tax is worked out
 * per VAT category on the summed net, as EN 16931 and PINT AE expect.
 */
import { add, decMul, money, multiply, sum, toNumber, zero, type Money } from '../money/index'
import { taxProfileFor, type CountryTaxProfile } from './taxCountries'

export type VatCategory = 'S' | 'Z' | 'E' | 'O' | 'AE'
export type TaxScheme = 'domestic' | 'export_zero' | 'reverse_charge' | 'no_tax' | 'provider_required'

export type TaxParty = {
  country: string
  /** State or province code: India state code ("27"), Canadian province ("ON"), US state ("CA"). */
  region?: string | null
  taxId?: string | null
}

export type TaxLineInput = {
  description: string
  qty: number | string
  unitPrice: number | string
  /** Override the category for this line (exempt, out of scope, zero-rated). */
  category?: VatCategory
  /** Override the rate in percent (a reduced rate). */
  ratePercent?: number
}

export type TaxContext = {
  seller: TaxParty
  buyer: TaxParty
  currency: string
  supply?: 'goods' | 'services'
  /** US: combined state and local rate in percent set by Finance, or null to ask a provider. */
  usRatePercent?: number | null
  /** The export footnote Finance or an admin edited, if any. */
  exportNote?: string | null
  /** Profile override (tests, or a newer version loaded from the database). */
  profile?: CountryTaxProfile | null
}

export type TaxComponent = { code: string; ratePercent: number; base: number; amount: number }

export type TaxLineResult = {
  description: string
  qty: number
  unitPrice: number
  net: number
  category: VatCategory
  ratePercent: number
}

export type TaxCategoryTotal = { category: VatCategory; ratePercent: number; base: number; tax: number; exemptionReason?: string }

export type TaxBreakdown = {
  country: string
  profileVersion: number
  scheme: TaxScheme
  currency: string
  lines: TaxLineResult[]
  categories: TaxCategoryTotal[]
  components: TaxComponent[]
  netTotal: number
  taxTotal: number
  grossTotal: number
  note: string
}

// Canada: provincial tax in percent on top of (or instead of) the 5% GST.
const CA_HST: Record<string, number> = { ON: 13, NB: 15, NL: 15, NS: 14, PE: 15 }
const CA_PST: Record<string, { code: string; rate: number }> = {
  QC: { code: 'QST', rate: 9.975 },
  BC: { code: 'PST', rate: 7 },
  MB: { code: 'RST', rate: 7 },
  SK: { code: 'PST', rate: 6 },
}

const pct = (p: number | string) => decMul(p, '0.01')
const n = (m: Money) => toNumber(m)

/** India: the two-digit state code from a GSTIN, or the region given. */
export function indiaState(party: TaxParty): string {
  const fromId = String(party.taxId || '').trim().slice(0, 2)
  if (/^\d{2}$/.test(fromId)) return fromId
  return String(party.region || '').trim()
}

function exemptionReason(category: VatCategory, scheme: TaxScheme): string | undefined {
  if (category === 'Z') return scheme === 'export_zero' ? 'Export, zero-rated' : 'Zero-rated supply'
  if (category === 'E') return 'Exempt supply'
  if (category === 'O') return 'Outside the scope of tax'
  if (category === 'AE') return 'Reverse charge: the customer accounts for the tax'
  return undefined
}

export function computeTax(lines: TaxLineInput[], ctx: TaxContext): TaxBreakdown {
  const sellerCode = String(ctx.seller.country || '').toUpperCase()
  const buyerCode = String(ctx.buyer.country || sellerCode).toUpperCase()
  const profile = ctx.profile || taxProfileFor(sellerCode)
  const currency = ctx.currency || profile?.default_currency || 'AED'
  if (!profile) throw new Error(`No tax profile for country "${sellerCode}"`)

  const crossBorder = buyerCode !== sellerCode
  let scheme: TaxScheme = 'domestic'
  let defaultCategory: VatCategory = 'S'
  let note = ''
  if (crossBorder) {
    const servicesB2B = ctx.supply === 'services' && !!String(ctx.buyer.taxId || '').trim()
    const zeroRatesAll = sellerCode === 'AE' || sellerCode === 'SA' || sellerCode === 'IN'
    if (servicesB2B && !zeroRatesAll) {
      scheme = 'reverse_charge'
      defaultCategory = 'AE'
    } else {
      scheme = 'export_zero'
      defaultCategory = 'Z'
    }
    note = (ctx.exportNote || '').trim() || profile.export_zero_rate_note
  } else if (sellerCode === 'US') {
    if (ctx.usRatePercent == null) {
      scheme = 'provider_required'
      note = 'US sales tax depends on the state and city. Set the state rate in Settings > Tax or connect a tax provider.'
    }
  } else if (!(profile.standard_rate > 0)) {
    scheme = 'no_tax'
    defaultCategory = 'O'
    note = `${profile.country_name} has no general sales tax or VAT in this profile.`
  }

  let domesticRate = profile.standard_rate
  const components: TaxComponent[] = []
  if (sellerCode === 'US' && ctx.usRatePercent != null) domesticRate = ctx.usRatePercent
  if (sellerCode === 'CA' && scheme === 'domestic') {
    const prov = String(ctx.buyer.region || ctx.seller.region || '').toUpperCase()
    if (CA_HST[prov]) domesticRate = CA_HST[prov]
    else if (CA_PST[prov]) domesticRate = 5 + CA_PST[prov].rate
    else domesticRate = 5
  }

  const lineResults: TaxLineResult[] = lines
    .filter((l) => String(l.description || '').trim() || Number(l.qty) || Number(l.unitPrice))
    .map((l) => {
      const net = money(decMul(l.qty || 0, l.unitPrice || 0), currency)
      let category: VatCategory = l.category || defaultCategory
      if (scheme !== 'domestic' && category === 'S') category = defaultCategory
      if (scheme === 'provider_required') category = 'S'
      const rate = category === 'S' ? (l.ratePercent ?? domesticRate) : 0
      return { description: l.description, qty: Number(l.qty) || 0, unitPrice: Number(l.unitPrice) || 0, net: n(net), category, ratePercent: scheme === 'provider_required' ? 0 : rate }
    })

  // Per category and rate on the summed net.
  const groups = new Map<string, { category: VatCategory; ratePercent: number; base: Money }>()
  for (const l of lineResults) {
    const key = `${l.category}:${l.ratePercent}`
    const g = groups.get(key) || { category: l.category, ratePercent: l.ratePercent, base: zero(currency) }
    g.base = add(g.base, money(l.net, currency))
    groups.set(key, g)
  }
  const categories: TaxCategoryTotal[] = []
  for (const g of groups.values()) {
    let tax = zero(currency)
    if (g.category === 'S' && g.ratePercent > 0) {
      if (sellerCode === 'IN') {
        const intra = indiaState(ctx.seller) !== '' && indiaState(ctx.seller) === indiaState(ctx.buyer)
        if (intra) {
          const half = g.ratePercent / 2 // money-guard: not money (a rate)
          const c = multiply(g.base, pct(half))
          components.push({ code: 'CGST', ratePercent: half, base: n(g.base), amount: n(c) })
          components.push({ code: 'SGST', ratePercent: half, base: n(g.base), amount: n(c) })
          tax = add(c, c)
        } else {
          tax = multiply(g.base, pct(g.ratePercent))
          components.push({ code: 'IGST', ratePercent: g.ratePercent, base: n(g.base), amount: n(tax) })
        }
      } else if (sellerCode === 'CA') {
        const prov = String(ctx.buyer.region || ctx.seller.region || '').toUpperCase()
        if (CA_HST[prov]) {
          tax = multiply(g.base, pct(g.ratePercent))
          components.push({ code: 'HST', ratePercent: g.ratePercent, base: n(g.base), amount: n(tax) })
        } else {
          const gst = multiply(g.base, pct(5))
          components.push({ code: 'GST', ratePercent: 5, base: n(g.base), amount: n(gst) })
          tax = gst
          if (CA_PST[prov]) {
            const pst = multiply(g.base, pct(CA_PST[prov].rate))
            components.push({ code: CA_PST[prov].code, ratePercent: CA_PST[prov].rate, base: n(g.base), amount: n(pst) })
            tax = add(tax, pst)
          }
        }
      } else {
        tax = multiply(g.base, pct(g.ratePercent))
        components.push({ code: sellerCode === 'US' ? 'SALES_TAX' : profile.tax_system_name.startsWith('GST') ? 'GST' : 'VAT', ratePercent: g.ratePercent, base: n(g.base), amount: n(tax) })
      }
    }
    categories.push({ category: g.category, ratePercent: g.ratePercent, base: n(g.base), tax: n(tax), exemptionReason: exemptionReason(g.category, scheme) })
  }

  const netTotal = sum(lineResults.map((l) => money(l.net, currency)), currency)
  const taxTotal = sum(categories.map((c) => money(c.tax, currency)), currency)
  return {
    country: sellerCode,
    profileVersion: profile.version,
    scheme,
    currency,
    lines: lineResults,
    categories,
    components,
    netTotal: n(netTotal),
    taxTotal: n(taxTotal),
    grossTotal: n(add(netTotal, taxTotal)),
    note,
  }
}

/** The short label shown on a document, e.g. "VAT 5%", "CGST 9% + SGST 9%", "Zero-rated export". */
export function taxLabel(b: TaxBreakdown): string {
  if (b.scheme === 'export_zero') return 'Zero-rated export (0%)'
  if (b.scheme === 'reverse_charge') return 'Reverse charge (0%)'
  if (b.scheme === 'no_tax') return 'No tax'
  if (b.scheme === 'provider_required') return 'Sales tax to be calculated'
  if (!b.components.length) return 'No tax'
  return b.components.map((c) => `${c.code} ${c.ratePercent}%`).join(' + ')
}
