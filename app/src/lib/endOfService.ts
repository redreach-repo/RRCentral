/**
 * Days worked and end of service gratuity for an HR employee, by the labour
 * law of the country the company is registered in (Settings > Company >
 * Registered country; blank means the UAE, which Alfred confirmed on
 * 2026-11-29: UAE mainland or an ordinary free zone, not DIFC or ADGM).
 *
 * UAE rule used (Federal Decree-Law 33 of 2021, Article 51):
 *  - no gratuity with less than one year of continuous service;
 *  - 21 days' basic wage for each of the first five years, 30 days' basic
 *    wage for each year after that;
 *  - parts of a year count pro rata;
 *  - days of unpaid absence are not counted as service;
 *  - the total cannot be more than two years' wage;
 *  - worked out on the last basic wage (allowances are not included).
 * Under this law resignation and termination give the same gratuity (the old
 * 1980 law cut it for resignations), and every contract is fixed term
 * ("limited"); old unlimited contracts had to be converted.
 *
 * Assumptions that HR or a lawyer should confirm are returned in `checks`.
 * Planning figure, not legal advice. Pure functions, exact money maths.
 */
import { compare, divide, min, moneyOrZero, multiply, toDecimalString, toNumber, type Money } from './money/index'

export const EXIT_REASONS = [
  'resignation',
  'termination',
  'end_of_contract',
  'gross_misconduct',
  'retirement',
  'death_or_disability',
] as const
export type ExitReason = (typeof EXIT_REASONS)[number]

export const EXIT_REASON_LABELS: Record<ExitReason, string> = {
  resignation: 'Resignation',
  termination: 'Termination by the company',
  end_of_contract: 'End of fixed-term contract',
  gross_misconduct: 'Dismissal without notice (Article 44)',
  retirement: 'Retirement',
  death_or_disability: 'Death or disability',
}

export const CONTRACT_TYPES = ['limited', 'unlimited'] as const
export type ContractType = (typeof CONTRACT_TYPES)[number]

const DAY_MS = 86_400_000

function utc(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** Calendar days from start to end, both counted (1 Jan to 1 Jan = 1). 0 if end is before start. */
export function calendarDays(startIso: string, endIso: string): number {
  const n = Math.trunc((utc(endIso) - utc(startIso)) / DAY_MS) + 1
  return n > 0 ? n : 0
}

export type UnpaidLeave = { starts_on: string; ends_on: string; leave_type: string; status: string }
export type AttendanceDay = { work_date: string; status: string }

/**
 * Days of unpaid absence inside the service period: every calendar day of
 * approved unpaid leave, plus days marked absent on attendance, each date
 * counted once.
 */
export function unpaidDays(
  startIso: string,
  endIso: string,
  leave: UnpaidLeave[],
  attendance: AttendanceDay[] = [],
): number {
  const from = utc(startIso)
  const to = utc(endIso)
  if (to < from) return 0
  const dates = new Set<string>()
  for (const l of leave) {
    if (l.leave_type !== 'unpaid' || l.status !== 'approved') continue
    const a = Math.max(utc(l.starts_on), from)
    const b = Math.min(utc(l.ends_on), to)
    for (let t = a; t <= b; t += DAY_MS) dates.add(iso(t))
  }
  for (const d of attendance) {
    if (d.status !== 'absent') continue
    const t = utc(d.work_date)
    if (t >= from && t <= to) dates.add(iso(t))
  }
  return dates.size
}

export type CountryRule = { code: string; name: string; supported: boolean }

/** The registered country from Settings; blank means the UAE. */
export function countryRule(setting: string | null | undefined): CountryRule {
  const v = (setting || '').trim().toUpperCase()
  if (!v || v === 'AE' || v === 'UAE' || v === 'UNITED ARAB EMIRATES') return { code: 'AE', name: 'United Arab Emirates', supported: true }
  return { code: v.slice(0, 40), name: v, supported: false }
}

export type GratuityInput = {
  startDate: string
  /** Last working day, or today for "if they left today". */
  endDate: string
  /** Last basic monthly wage, AED. */
  basicMonthly: number | null | undefined
  unpaidDays: number
  reason?: ExitReason | ''
  contractType?: ContractType | ''
}

export type GratuityResult = {
  /** Calendar days from the start date to the last day. */
  calendarDays: number
  unpaidDays: number
  /** Days that count as service (calendar days less unpaid absence). */
  serviceDays: number
  /** Service in years, two decimals, for display. */
  serviceYears: string
  eligible: boolean
  /** Days of basic wage earned: 21 a year for the first 5, then 30 (pro rata). */
  wageDays: string
  dailyWage: Money
  /** Before the two year cap. */
  uncapped: Money
  cap: Money
  capped: boolean
  amount: Money
  /** Plain-language lines on how the figure was reached. */
  steps: string[]
  /** Points HR or a lawyer should confirm for this case. */
  checks: string[]
}

const FIVE_YEARS = 5 * 365

function twoDp(numer: number, denom: number): string {
  // Whole numbers only, so no float rounding: hundredths, half up.
  const h = Math.trunc((numer * 200 + denom) / (2 * denom))
  return `${Math.trunc(h / 100)}.${String(h % 100).padStart(2, '0')}`
}

/** UAE end of service gratuity (see the file comment for the rule). */
export function uaeGratuity(input: GratuityInput): GratuityResult {
  const cal = calendarDays(input.startDate, input.endDate)
  const unpaid = Math.min(Math.max(0, Math.trunc(input.unpaidDays || 0)), cal)
  const service = cal - unpaid
  const basic = moneyOrZero(input.basicMonthly, 'AED')
  const dailyWage = divide(basic, 30)
  // Wage days x 365: 21 per year for the first 5 years, 30 per year after.
  const wageDays365 = 21 * Math.min(service, FIVE_YEARS) + 30 * Math.max(service - FIVE_YEARS, 0)
  const eligible = service >= 365
  // basic / 30 x wageDays, with wageDays = wageDays365 / 365: one division at the end.
  const uncapped = eligible ? divide(multiply(basic, wageDays365), 365 * 30) : moneyOrZero(0, 'AED')
  const cap = multiply(basic, 24)
  const capped = compare(uncapped, cap) > 0
  const amount = eligible ? min(uncapped, cap) : moneyOrZero(0, 'AED')
  const reason = input.reason || ''
  const contractType = input.contractType || ''

  const steps = [
    `Service: ${cal} calendar days from ${input.startDate} to ${input.endDate}` +
      (unpaid ? `, less ${unpaid} unpaid days = ${service} days` : '') +
      ` (${twoDp(service, 365)} years).`,
  ]
  if (!eligible) {
    steps.push('Less than one year of service, so no gratuity is due.')
  } else {
    const first = Math.min(service, FIVE_YEARS)
    const after = Math.max(service - FIVE_YEARS, 0)
    steps.push(
      `21 days for ${twoDp(first, 365)} years` +
        (after ? ` + 30 days for ${twoDp(after, 365)} years` : '') +
        ` = ${twoDp(wageDays365, 365)} days of basic wage.`,
    )
    steps.push(`Daily basic wage: AED ${toDecimalString(basic)} / 30 = AED ${toDecimalString(dailyWage)}.`)
    steps.push(
      capped
        ? `Capped at two years' basic wage (24 x AED ${toDecimalString(basic)} = AED ${toDecimalString(cap)}).`
        : `Under the two year cap of AED ${toDecimalString(cap)}.`,
    )
  }

  const checks: string[] = []
  if (!(toNumber(basic) > 0)) checks.push('No basic salary is on file, so the amount is 0. Add the last basic wage on the person.')
  checks.push('Daily wage is basic / 30, as the MOHRE calculator does. Some read the law as basic x 12 / 365 (about 1.4% less). HR to confirm.')
  if (reason === 'gross_misconduct')
    checks.push('Dismissal without notice under Article 44: the 2021 law does not take gratuity away for this, unlike the old law. Legal to confirm before paying or withholding.')
  if (reason === 'resignation' && eligible)
    checks.push('Resignation: under the 2021 law it pays the same as termination. The old 1980 law cut it to a third or two thirds for short service; that no longer applies.')
  if (contractType === 'unlimited')
    checks.push('Unlimited contract on file: unlimited contracts had to be converted to fixed term. Check the converted contract and that service runs from the original start date.')
  if (unpaid) checks.push(`${unpaid} unpaid days were taken off (approved unpaid leave and days marked absent). Check the leave and attendance records are complete.`)
  checks.push('Not included: unused annual leave, notice pay, last month salary, ticket, and any amount the employee owes the company (which may be deducted).')
  checks.push('Planning figure only, not legal advice. Free zones with their own law (DIFC, ADGM) use different rules.')

  return {
    calendarDays: cal,
    unpaidDays: unpaid,
    serviceDays: service,
    serviceYears: twoDp(service, 365),
    eligible,
    wageDays: twoDp(wageDays365, 365),
    dailyWage,
    uncapped,
    cap,
    capped,
    amount,
    steps,
    checks,
  }
}
