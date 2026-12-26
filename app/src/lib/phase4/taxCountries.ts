/**
 * Phase 4F: tax profiles for 196 countries (193 UN members, the Holy See,
 * Palestine and Taiwan). Version 1 is the reference set; the migration seeds
 * public.country_tax_profiles from this same table (scripts/gen-tax-seed.mjs).
 *
 * Rates are the headline rates known when this was written. They are a
 * starting point, not tax advice: Finance or an admin checks the home country
 * before go-live, and a tax provider (Stripe Tax, Avalara, TaxJar) can be
 * plugged in for live rates.
 */

export type EInvoicingStandard = 'PINT_AE' | 'ZATCA_SA' | 'NIC_GST_IN' | 'PEPPOL_BIS_3' | 'BIR_EIS_PH' | 'UBL_2_1'

export type CountryTaxProfile = {
  country_code: string
  country_name: string
  default_currency: string
  tax_system_name: string
  /** Percent, e.g. 5 for 5%. */
  standard_rate: number
  /** Named reduced rates in percent. */
  reduced_rates: Record<string, number>
  tax_id_label: string
  /** Source of a RegExp (anchored). */
  tax_id_regex: string
  einvoicing_standard: EInvoicingStandard
  export_zero_rate_note: string
  effective_from: string
  version: number
}

export const TAX_PROFILE_VERSION = 1
export const TAX_PROFILE_EFFECTIVE_FROM = '2026-01-01'

const EINV: Record<string, EInvoicingStandard> = { AE: 'PINT_AE', SA: 'ZATCA_SA', IN: 'NIC_GST_IN', PH: 'BIR_EIS_PH', P: 'PEPPOL_BIS_3', U: 'UBL_2_1' }

/**
 * code|name|currency|tax system|standard %|reduced % (comma list)|tax id label|e-invoicing (AE, SA, IN, PH, P = Peppol BIS 3, U = UBL 2.1)
 */
const ROWS = `
AF|Afghanistan|AFN|Business receipts tax|10||TIN|U
AL|Albania|ALL|VAT|20|6|NIPT|U
DZ|Algeria|DZD|TVA|19|9|NIF|U
AD|Andorra|EUR|IGI|4.5|1,2.5,9.5|NRT|U
AO|Angola|AOA|IVA|14|5,7|NIF|U
AG|Antigua and Barbuda|XCD|ABST|17||TIN|U
AR|Argentina|ARS|IVA|21|10.5,27|CUIT|U
AM|Armenia|AMD|VAT|20||TIN|U
AU|Australia|AUD|GST|10||ABN|P
AT|Austria|EUR|USt|20|10,13|UID|P
AZ|Azerbaijan|AZN|VAT|18||VOEN|U
BS|Bahamas|BSD|VAT|10||TIN|U
BH|Bahrain|BHD|VAT|10||VAT account number|U
BD|Bangladesh|BDT|VAT|15|5,7.5,10|BIN|U
BB|Barbados|BBD|VAT|17.5|7.5|TIN|U
BY|Belarus|BYN|VAT|20|10|UNP|U
BE|Belgium|EUR|BTW / TVA|21|6,12|VAT number|P
BZ|Belize|BZD|GST|12.5||TIN|U
BJ|Benin|XOF|TVA|18||IFU|U
BT|Bhutan|BTN|GST|5||TPN|U
BO|Bolivia|BOB|IVA|13||NIT|U
BA|Bosnia and Herzegovina|BAM|PDV|17||PDV number|U
BW|Botswana|BWP|VAT|14||TIN|U
BR|Brazil|BRL|ICMS, IPI, PIS and COFINS|17||CNPJ|U
BN|Brunei Darussalam|BND|No VAT|0||TIN|U
BG|Bulgaria|EUR|DDS|20|9|VAT number|P
BF|Burkina Faso|XOF|TVA|18||IFU|U
BI|Burundi|BIF|TVA|18||NIF|U
CV|Cabo Verde|CVE|IVA|15||NIF|U
KH|Cambodia|KHR|VAT|10||TIN|U
CM|Cameroon|XAF|TVA|19.25||NIU|U
CA|Canada|CAD|GST / HST / QST / PST|5|13,14,15|Business number|U
CF|Central African Republic|XAF|TVA|19||NIF|U
TD|Chad|XAF|TVA|18||NIF|U
CL|Chile|CLP|IVA|19||RUT|U
CN|China|CNY|VAT|13|6,9|Unified social credit code|U
CO|Colombia|COP|IVA|19|5|NIT|U
KM|Comoros|KMF|TCA|10||NIF|U
CG|Congo|XAF|TVA|18||NIU|U
CD|Democratic Republic of the Congo|CDF|TVA|16||NIF|U
CR|Costa Rica|CRC|IVA|13|1,2,4|Cedula juridica|U
CI|Cote d'Ivoire|XOF|TVA|18|9|NCC|U
HR|Croatia|EUR|PDV|25|5,13|OIB|P
CU|Cuba|CUP|Sales tax|10||NIT|U
CY|Cyprus|EUR|VAT|19|5,9|VAT number|P
CZ|Czechia|CZK|DPH|21|12|DIC|P
DK|Denmark|DKK|Moms|25||CVR|P
DJ|Djibouti|DJF|TVA|10||NIF|U
DM|Dominica|XCD|VAT|15|10|TIN|U
DO|Dominican Republic|DOP|ITBIS|18|16|RNC|U
EC|Ecuador|USD|IVA|15|5|RUC|U
EG|Egypt|EGP|VAT|14||Tax registration number|U
SV|El Salvador|USD|IVA|13||NIT|U
GQ|Equatorial Guinea|XAF|IVA|15|6|NIF|U
ER|Eritrea|ERN|Sales tax|5||TIN|U
EE|Estonia|EUR|KM|24|9,13|KMKR|P
SZ|Eswatini|SZL|VAT|15||TIN|U
ET|Ethiopia|ETB|VAT|15||TIN|U
FJ|Fiji|FJD|VAT|12.5||TIN|U
FI|Finland|EUR|ALV|25.5|10,14|ALV number|P
FR|France|EUR|TVA|20|2.1,5.5,10|Numero de TVA|P
GA|Gabon|XAF|TVA|18|10|NIF|U
GM|Gambia|GMD|VAT|15||TIN|U
GE|Georgia|GEL|VAT|18||TIN|U
DE|Germany|EUR|USt|19|7|USt-IdNr|P
GH|Ghana|GHS|VAT|15||TIN|U
GR|Greece|EUR|FPA|24|6,13|AFM|P
GD|Grenada|XCD|VAT|15|10|TIN|U
GT|Guatemala|GTQ|IVA|12||NIT|U
GN|Guinea|GNF|TVA|18||NIF|U
GW|Guinea-Bissau|XOF|IVA|19|10|NIF|U
GY|Guyana|GYD|VAT|14||TIN|U
HT|Haiti|HTG|TCA|10||NIF|U
HN|Honduras|HNL|ISV|15|18|RTN|U
HU|Hungary|HUF|AFA|27|5,18|Adoszam|P
IS|Iceland|ISK|VSK|24|11|VSK number|P
IN|India|INR|GST (CGST + SGST / IGST)|18|5,40|GSTIN|IN
ID|Indonesia|IDR|PPN|12|11|NPWP|U
IR|Iran|IRR|VAT|10||Economic code|U
IQ|Iraq|IQD|Sales tax|0||TIN|U
IE|Ireland|EUR|VAT|23|9,13.5|VAT number|P
IL|Israel|ILS|VAT|18||Osek number|U
IT|Italy|EUR|IVA|22|4,5,10|Partita IVA|P
JM|Jamaica|JMD|GCT|15||TRN|U
JP|Japan|JPY|Consumption tax|10|8|Qualified invoice number|P
JO|Jordan|JOD|GST|16|4,8|Tax number|U
KZ|Kazakhstan|KZT|VAT|16||BIN|U
KE|Kenya|KES|VAT|16|8|KRA PIN|U
KI|Kiribati|AUD|VAT|12.5||TIN|U
KP|Democratic People's Republic of Korea|KPW|No VAT|0||TIN|U
KR|Republic of Korea|KRW|VAT|10||Business registration number|U
KW|Kuwait|KWD|No VAT|0||Civil ID|U
KG|Kyrgyzstan|KGS|VAT|12||INN|U
LA|Lao People's Democratic Republic|LAK|VAT|10||TIN|U
LV|Latvia|EUR|PVN|21|5,12|PVN number|P
LB|Lebanon|LBP|VAT|11||MOF number|U
LS|Lesotho|LSL|VAT|15||TIN|U
LR|Liberia|LRD|GST|10||TIN|U
LY|Libya|LYD|No VAT|0||TIN|U
LI|Liechtenstein|CHF|MWST|8.1|2.6,3.8|MWST number|P
LT|Lithuania|EUR|PVM|21|5,9|PVM number|P
LU|Luxembourg|EUR|TVA|17|3,8,14|Numero TVA|P
MG|Madagascar|MGA|TVA|20||NIF|U
MW|Malawi|MWK|VAT|16.5||TPIN|U
MY|Malaysia|MYR|SST|10|5,6,8|SST number|U
MV|Maldives|MVR|GST|8|17|TIN|U
ML|Mali|XOF|TVA|18|5|NIF|U
MT|Malta|EUR|VAT|18|5,7|VAT number|P
MH|Marshall Islands|USD|No VAT|0||TIN|U
MR|Mauritania|MRU|TVA|16||NIF|U
MU|Mauritius|MUR|VAT|15||VAT registration number|U
MX|Mexico|MXN|IVA|16|8|RFC|U
FM|Micronesia|USD|No VAT|0||TIN|U
MD|Moldova|MDL|TVA|20|8,12|IDNO|U
MC|Monaco|EUR|TVA|20|5.5,10|Numero TVA|P
MN|Mongolia|MNT|VAT|10||TIN|U
ME|Montenegro|EUR|PDV|21|7,15|PIB|U
MA|Morocco|MAD|TVA|20|7,10,14|ICE|U
MZ|Mozambique|MZN|IVA|16||NUIT|U
MM|Myanmar|MMK|Commercial tax|5||TIN|U
NA|Namibia|NAD|VAT|15||TIN|U
NR|Nauru|AUD|No VAT|0||TIN|U
NP|Nepal|NPR|VAT|13||PAN|U
NL|Netherlands|EUR|BTW|21|9|BTW-id|P
NZ|New Zealand|NZD|GST|15||GST number|P
NI|Nicaragua|NIO|IVA|15||RUC|U
NE|Niger|XOF|TVA|19|10|NIF|U
NG|Nigeria|NGN|VAT|7.5||TIN|U
MK|North Macedonia|MKD|DDV|18|5,10|EDB|U
NO|Norway|NOK|MVA|25|12,15|MVA number|P
OM|Oman|OMR|VAT|5||VATIN|U
PK|Pakistan|PKR|GST|18||NTN|U
PW|Palau|USD|PGST|10||TIN|U
PA|Panama|USD|ITBMS|7|10,15|RUC|U
PG|Papua New Guinea|PGK|GST|10||TIN|U
PY|Paraguay|PYG|IVA|10|5|RUC|U
PE|Peru|PEN|IGV|18||RUC|U
PH|Philippines|PHP|VAT|12||TIN|PH
PL|Poland|PLN|VAT|23|5,8|NIP|P
PT|Portugal|EUR|IVA|23|6,13|NIF|P
QA|Qatar|QAR|No VAT|0||Tax card number|U
RO|Romania|RON|TVA|21|11|CIF|P
RU|Russian Federation|RUB|NDS|22|10|INN|U
RW|Rwanda|RWF|VAT|18||TIN|U
KN|Saint Kitts and Nevis|XCD|VAT|17|10|TIN|U
LC|Saint Lucia|XCD|VAT|12.5|10|TIN|U
VC|Saint Vincent and the Grenadines|XCD|VAT|16|11|TIN|U
WS|Samoa|WST|VAGST|15||TIN|U
SM|San Marino|EUR|IGR|17||COE|U
ST|Sao Tome and Principe|STN|IVA|15|7.5|NIF|U
SA|Saudi Arabia|SAR|VAT|15||VAT registration number|SA
SN|Senegal|XOF|TVA|18|10|NINEA|U
RS|Serbia|RSD|PDV|20|10|PIB|U
SC|Seychelles|SCR|VAT|15||TIN|U
SL|Sierra Leone|SLE|GST|15||TIN|U
SG|Singapore|SGD|GST|9||UEN|P
SK|Slovakia|EUR|DPH|23|5,19|IC DPH|P
SI|Slovenia|EUR|DDV|22|5,9.5|ID za DDV|P
SB|Solomon Islands|SBD|Goods tax|10||TIN|U
SO|Somalia|SOS|Sales tax|5||TIN|U
ZA|South Africa|ZAR|VAT|15||VAT number|U
SS|South Sudan|SSP|Sales tax|18||TIN|U
ES|Spain|EUR|IVA|21|4,10|NIF-IVA|P
LK|Sri Lanka|LKR|VAT|18||TIN|U
SD|Sudan|SDG|VAT|17||TIN|U
SR|Suriname|SRD|VAT|10|5|CRIB|U
SE|Sweden|SEK|Moms|25|6,12|Momsregistreringsnummer|P
CH|Switzerland|CHF|MWST / TVA|8.1|2.6,3.8|UID|U
SY|Syrian Arab Republic|SYP|Consumption tax|0||TIN|U
TJ|Tajikistan|TJS|VAT|14||INN|U
TZ|United Republic of Tanzania|TZS|VAT|18||TIN|U
TH|Thailand|THB|VAT|7||TIN|U
TL|Timor-Leste|USD|Sales tax|2.5||TIN|U
TG|Togo|XOF|TVA|18|10|NIF|U
TO|Tonga|TOP|Consumption tax|15||TIN|U
TT|Trinidad and Tobago|TTD|VAT|12.5||BIR number|U
TN|Tunisia|TND|TVA|19|7,13|Matricule fiscal|U
TR|Turkiye|TRY|KDV|20|1,10|VKN|U
TM|Turkmenistan|TMT|VAT|15||TIN|U
TV|Tuvalu|AUD|Consumption tax|7||TIN|U
UG|Uganda|UGX|VAT|18||TIN|U
UA|Ukraine|UAH|PDV|20|7,14|IPN|U
AE|United Arab Emirates|AED|VAT|5||TRN|AE
GB|United Kingdom|GBP|VAT|20|5|VAT registration number|P
US|United States of America|USD|Sales and use tax (by state)|0||EIN|U
UY|Uruguay|UYU|IVA|22|10|RUT|U
UZ|Uzbekistan|UZS|VAT|12||STIR|U
VU|Vanuatu|VUV|VAT|15||TIN|U
VE|Venezuela|VES|IVA|16|8|RIF|U
VN|Viet Nam|VND|VAT|10|5,8|MST|U
YE|Yemen|YER|GST|5||TIN|U
ZM|Zambia|ZMW|VAT|16||TPIN|U
ZW|Zimbabwe|ZWG|VAT|15.5||BP number|U
VA|Holy See|EUR|No VAT|0||Tax code|U
PS|State of Palestine|ILS|VAT|16||Tax number|U
TW|Taiwan|TWD|Business tax (VAT)|5||Unified business number|U
`

/** Anchored patterns for the countries the engine checks closely; others accept 5 to 20 letters, digits or dashes. */
const TAX_ID_REGEX: Record<string, string> = {
  AE: '^1\\d{12}03$',
  SA: '^3\\d{13}3$',
  IN: '^\\d{2}[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$',
  PH: '^\\d{9}(\\d{3}|\\d{5})?$',
  GB: '^(GB)?(\\d{9}|\\d{12})$',
  US: '^\\d{2}-?\\d{7}$',
  CA: '^\\d{9}(RT\\d{4})?$',
  AU: '^\\d{11}$',
  NZ: '^\\d{8,9}$',
  SG: '^(\\d{8}[A-Z]|\\d{9}[A-Z]|[TSR]\\d{2}[A-Z]{2}\\d{4}[A-Z])$',
  OM: '^OM\\d{10}$',
  BH: '^\\d{15}$',
  EG: '^\\d{9}$',
  DE: '^DE\\d{9}$',
  FR: '^FR[0-9A-Z]{2}\\d{9}$',
  NL: '^NL\\d{9}B\\d{2}$',
  IT: '^IT\\d{11}$',
  ES: '^ES[0-9A-Z]\\d{7}[0-9A-Z]$',
  CH: '^CHE-?\\d{3}\\.?\\d{3}\\.?\\d{3}( ?(MWST|TVA|IVA))?$',
  JP: '^T\\d{13}$',
  MX: '^[A-Z&]{3,4}\\d{6}[A-Z0-9]{3}$',
  BR: '^\\d{2}\\.?\\d{3}\\.?\\d{3}/?\\d{4}-?\\d{2}$',
}
const EU = new Set('AT BE BG HR CY CZ DK EE FI GR HU IE LV LT LU MT PL PT RO SK SI SE'.split(' '))
const GENERIC_TAX_ID = '^[A-Z0-9][A-Z0-9 .\\/-]{3,19}$'

const SPECIAL_EXPORT_NOTE: Record<string, string> = {
  AE: 'Export of goods or services outside the UAE: zero-rated (0%) under Article 45 of Federal Decree-Law No. 8 of 2017 on VAT, subject to the export evidence conditions.',
  SA: 'Export of goods or services outside the GCC VAT area: zero-rated (0%) under the KSA VAT Implementing Regulations, subject to the export evidence conditions.',
  GB: 'Export of goods: zero-rated (0%). Services to a business customer outside the UK: outside the scope of UK VAT; the customer accounts for any tax (reverse charge).',
  IN: 'Export of goods or services: zero-rated supply under section 16 of the IGST Act (under LUT or with IGST refund).',
}

function exportNote(code: string, name: string): string {
  return (
    SPECIAL_EXPORT_NOTE[code] ||
    `Export of goods or services outside ${name}: zero-rated (0%), or reverse charge where the business customer accounts for the tax. Check the local conditions before relying on this.`
  )
}

function parseRows(): CountryTaxProfile[] {
  return ROWS.trim()
    .split('\n')
    .map((line) => {
      const [code, name, currency, system, rate, reduced, idLabel, einv] = line.split('|')
      const reducedList = reduced ? reduced.split(',').map(Number) : []
      const reduced_rates: Record<string, number> = {}
      reducedList.forEach((r, i) => {
        reduced_rates[reducedList.length === 1 ? 'reduced' : `reduced_${i + 1}`] = r
      })
      if (code === 'GB' || code === 'IE' || code === 'CA' || code === 'AU' || code === 'AE' || code === 'SA') reduced_rates.zero = 0
      const regex = TAX_ID_REGEX[code] || (EU.has(code) ? `^(${code === 'GR' ? 'EL' : code})?[0-9A-Z]{8,12}$` : GENERIC_TAX_ID)
      return {
        country_code: code,
        country_name: name,
        default_currency: currency,
        tax_system_name: system,
        standard_rate: Number(rate),
        reduced_rates,
        tax_id_label: idLabel,
        tax_id_regex: regex,
        einvoicing_standard: EINV[einv] || 'UBL_2_1',
        export_zero_rate_note: exportNote(code, name),
        effective_from: TAX_PROFILE_EFFECTIVE_FROM,
        version: TAX_PROFILE_VERSION,
      }
    })
}

export const COUNTRY_TAX_PROFILES: readonly CountryTaxProfile[] = parseRows()

const BY_CODE = new Map(COUNTRY_TAX_PROFILES.map((p) => [p.country_code, p]))

export function taxProfileFor(code: string | null | undefined): CountryTaxProfile | null {
  return BY_CODE.get(String(code || '').trim().toUpperCase()) || null
}

/** Country names as written on client records ("United Arab Emirates", "UAE", "KSA") to ISO codes. */
const ALIASES: Record<string, string> = { UAE: 'AE', KSA: 'SA', UK: 'GB', 'GREAT BRITAIN': 'GB', ENGLAND: 'GB', USA: 'US', 'UNITED STATES': 'US', 'SOUTH KOREA': 'KR', KOREA: 'KR', RUSSIA: 'RU', VIETNAM: 'VN', TURKEY: 'TR', TANZANIA: 'TZ', SYRIA: 'SY', IRAN: 'IR', LAOS: 'LA', PALESTINE: 'PS', 'IVORY COAST': 'CI', 'CZECH REPUBLIC': 'CZ', SWAZILAND: 'SZ', 'CAPE VERDE': 'CV', 'VATICAN': 'VA', BRUNEI: 'BN', MOLDOVA: 'MD', BOLIVIA: 'BO', VENEZUELA: 'VE' }

export function countryCodeFrom(text: string | null | undefined): string | null {
  const t = String(text || '').trim().toUpperCase()
  if (!t) return null
  if (t.length === 2 && BY_CODE.has(t)) return t
  if (ALIASES[t]) return ALIASES[t]
  const hit = COUNTRY_TAX_PROFILES.find((p) => p.country_name.toUpperCase() === t)
  return hit ? hit.country_code : null
}

/** Sanity rules the seed must meet (used by the unit test and the generator). */
export function profileProblems(p: CountryTaxProfile): string[] {
  const out: string[] = []
  if (!/^[A-Z]{2}$/.test(p.country_code)) out.push(`${p.country_code}: code`)
  if (!/^[A-Z]{3}$/.test(p.default_currency)) out.push(`${p.country_code}: currency`)
  if (!(p.standard_rate >= 0 && p.standard_rate < 50)) out.push(`${p.country_code}: rate`)
  try {
    new RegExp(p.tax_id_regex)
  } catch {
    out.push(`${p.country_code}: regex`)
  }
  if (!p.tax_id_regex.startsWith('^') || !p.tax_id_regex.endsWith('$')) out.push(`${p.country_code}: regex anchors`)
  if (!p.export_zero_rate_note) out.push(`${p.country_code}: export note`)
  return out
}
