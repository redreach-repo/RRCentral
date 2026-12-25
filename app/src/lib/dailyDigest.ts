/**
 * The daily digest: what needs attention today, sent each morning by email
 * and WhatsApp. Shared by the app (preview) and the daily-digest Edge
 * Function (bundled by app/scripts/build-support-function.mjs), so the
 * preview and the message never disagree. Only pure modules are imported.
 *
 * Four lists, the same rules as the dashboard:
 *  1. Tickets near or past their reply time (sla.ts).
 *  2. AI CRM contracts that renew in the next 60 days or have ended (delivery.ts).
 *  3. CTRM Next deals whose next action date has passed (ctrm.ts).
 *  4. AI CRM clients over their hours two months running (delivery.ts).
 * On Fridays it also names clients with no hours logged this week.
 * From the 07:30 watchdog (watchdog.ts) it adds stale deals and late invoices.
 * It also says how many contract invoices the 06:00 run drafted today,
 * lists the new leads from the website, WhatsApp and the landing page,
 * and which quotes have waited 3 days for a reply (quoteNudges.ts).
 * It lists open CTRM Next client issues, oldest first (ctrmIssues.ts),
 * and CTRM Next renewals at 90, 60 and 30 days (ctrmRenewals.ts).
 * And employee documents (Emirates ID, passport, visa, labour card...) on
 * their 60, 30 and 14 day marks, the last week, and weekly once expired
 * (hrDocuments.ts). Names and dates only, never document numbers.
 * And company papers, client contracts and NDAs, and service contracts that
 * end or expire, at 90, 60, 30 and 14 days, the last week and weekly once
 * past (vaultRenewals.ts). Again names and dates only, no numbers.
 */
import { format, isFriday, parseISO } from 'date-fns'
import { PRODUCT } from './product'
import { isOverdue } from './ctrm'
import { issueDetail, needsClientUpdate, openIssues, type IssueRow } from './ctrmIssues'
import { digestRenewals, isUrgentRenewal, renewalText } from './ctrmRenewals'
import { digestDue, expiringDocs, expiryText } from './hrDocuments'
import { companyDocCategoryLabel } from './companyDocCategories'
import { legalDocLabel } from './legalDocuments'
import { buildRenewals, renewalText as vaultRenewalText, vaultDigestDue } from './vaultRenewals'
import { newLeads, type IntakeRow } from './leadIntake'
import { quoteNudges, type NudgeDeal, type NudgeQuote } from './quoteNudges'
import { currentContract, hoursAlert, renewalFlag, renewalLabel } from './delivery'
import { slaState } from './sla'
import { isOpenTicket } from './support'
import { clientsWithoutHoursThisWeek } from './timeTracking'
import { phoneDigits } from './usageImport'
import type { Account, Contract, CtrmClientTerms, CtrmDeal, DeliveryPackage, Ticket, TimeEntry } from './types'

export type DigestItem = {
  name: string
  detail: string
  /** App path, e.g. /accounts/<id>. */
  path: string
  urgent: boolean
}

export type Digest = {
  /** YYYY-MM-DD the digest is for. */
  date: string
  tickets: DigestItem[]
  renewals: DigestItem[]
  overdueActions: DigestItem[]
  overHours: DigestItem[]
  /** Fridays only: clients with no hours since Monday. Null on other days. */
  noHours: DigestItem[] | null
  /** App errors reported in the last 24 hours, one line per distinct message. */
  appErrors: DigestItem[]
  /** Open watchdog items: deals nobody has touched for a while. */
  staleDeals: DigestItem[]
  /** Open watchdog items: invoices 3, 7 or 14 days late. */
  lateInvoices: DigestItem[]
  /** Contract invoices drafted by today's run: one line while there are any to finalise. */
  contractDrafts: DigestItem[]
  /** Leads from the lead intake in the last 24 hours. */
  newLeads: DigestItem[]
  /** Quotes sent 3 or more days ago with no follow up since. */
  quoteNudges: DigestItem[]
  /** Open CTRM Next client issues, oldest first. */
  ctrmIssues?: DigestItem[]
  /** CTRM Next renewals on their 90, 60 and 30 day marks, the last 14 days and the notice week. */
  ctrmRenewals?: DigestItem[]
  /** Recent activity from the event outbox (HubSpot/digest handlers). */
  outboxSignals?: DigestItem[]
  /** Employee documents on a reminder day (hrDocuments.ts digestDue). */
  hrDocuments?: DigestItem[]
  /** Company papers and client contracts on a reminder day (vaultRenewals.ts vaultDigestDue). */
  vaultDocuments?: DigestItem[]
}

/** An open watch_items row, as much as the digest needs. */
export type DigestWatchItem = {
  kind: string
  severity: string
  title: string
  reason: string
  link: string
  owner_label: string
}

export type DigestInput = {
  now: Date
  accounts: Pick<Account, 'id' | 'name' | 'type'>[]
  contracts: Contract[]
  packages: Pick<DeliveryPackage, 'id' | 'target_hours'>[]
  /** Time entries from at least the start of the month two months back. */
  entries: Pick<TimeEntry, 'account_id' | 'date' | 'hours'>[]
  tickets: Pick<Ticket, 'id' | 'subject' | 'account_id' | 'status' | 'created_at' | 'sla_due_at' | 'first_response_at'>[]
  deals: Pick<CtrmDeal, 'id' | 'account_id' | 'stage' | 'next_action' | 'next_action_date'>[]
  /** app_errors rows from the last 24 hours (optional). */
  errors?: { message: string; created_at: string }[]
  /** Open watch_items rows from the watchdog (optional). */
  watch?: DigestWatchItem[]
  /** Contract invoices drafted in the last 24 hours (optional). */
  contractDrafts?: number
  /** website_inquiries rows from the last 24 hours (optional). */
  leads?: IntakeRow[]
  /** Sent quotes and AI CRM deals at Quote sent (optional). */
  sentQuotes?: NudgeQuote[]
  quoteDeals?: NudgeDeal[]
  /** CTRM Next issues (tickets with channel ctrm_next) that are open (optional). */
  ctrmIssues?: IssueRow[]
  /** ctrm_client_terms rows (optional). */
  ctrmTerms?: Pick<CtrmClientTerms, 'account_id' | 'renewal_date' | 'notice_days'>[]
  /**
   * Raw `app_settings.digest_attention_signal` JSON from the outbox worker
   * (`{ at, events: [{ event_type, aggregate_type, aggregate_id }] }`).
   */
  outboxSignalJson?: string | null
  /** hr_employee_documents rows with an expiry date, and the HR employees (optional). */
  hrDocs?: { employee_id: string; doc_type: string; title: string; expires_on: string | null }[]
  hrEmployees?: { id: string; full_name: string; employment_status?: string; deleted_at?: string | null }[]
  /** company_documents with an expiry date (optional). */
  companyDocs?: { id: string; category: string; title: string; expires_on: string | null; deleted_at?: string | null }[]
  /** legal_documents with an end date (optional; needs 20261362090000). */
  legalDocs?: {
    id: string
    doc_type: string
    title: string
    company_name: string
    party_company?: string
    status: string
    end_date?: string | null
    crm_id?: string
    deleted_at?: string | null
  }[]
  /** service_contracts with an end date, and their client names (optional). */
  serviceContracts?: { id: string; title: string; status: string; end_date: string | null; client_id: string; deleted_at?: string | null }[]
  clientNames?: Record<string, string>
}

const day = (iso: string) => format(parseISO(iso.slice(0, 10)), 'd MMM')

const OUTBOX_LABELS: Record<string, string> = {
  finalize_quote: 'Quote finalized',
  revise_quote: 'Quote revised',
  mark_paid: 'Invoice marked paid',
  pay_link: 'Payment link sent',
  convert_invoice: 'Quote converted to invoice',
  save_invoice: 'Invoice saved',
  snooze_followup: 'Follow-up snoozed',
  clear_followup: 'Follow-up cleared',
  call_crm: 'CRM call logged',
  call_logged: 'Call logged',
  update_delivery_note: 'Delivery note updated',
}

function outboxPath(eventType: string, aggregateType: string, aggregateId: string): string {
  const id = (aggregateId || '').trim()
  if (aggregateType === 'quotation' || /quote/.test(eventType)) return id ? `/quotations` : '/quotations'
  if (aggregateType === 'invoice' || /invoice|paid|pay_link/.test(eventType)) return '/invoices'
  if (aggregateType === 'delivery_note' || /delivery/.test(eventType)) return '/delivery-notes'
  if (aggregateType === 'crm' || /followup|call_crm|call_logged/.test(eventType)) return '/follow-ups'
  return '/app'
}

/** Turn the outbox worker's attention JSON into digest lines (at most 8). */
export function parseDigestAttentionSignal(raw: string | null | undefined, now = new Date()): DigestItem[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as {
      at?: unknown
      events?: unknown
    }
    const at = typeof parsed.at === 'string' ? Date.parse(parsed.at) : NaN
    // Ignore stale signals older than 36 hours so a stuck setting does not linger.
    if (Number.isFinite(at) && now.getTime() - at > 36 * 60 * 60 * 1000) return []
    const events = Array.isArray(parsed.events) ? parsed.events : []
    const lines: DigestItem[] = []
    const seen = new Set<string>()
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue
      const row = ev as Record<string, unknown>
      const eventType = typeof row.event_type === 'string' ? row.event_type.trim() : ''
      if (!eventType) continue
      const aggregateType = typeof row.aggregate_type === 'string' ? row.aggregate_type.trim() : ''
      const aggregateId = typeof row.aggregate_id === 'string' ? row.aggregate_id.trim() : ''
      const key = `${eventType}:${aggregateType}:${aggregateId}`
      if (seen.has(key)) continue
      seen.add(key)
      const label = OUTBOX_LABELS[eventType] || eventType.replace(/_/g, ' ')
      const detail = [aggregateType, aggregateId].filter(Boolean).join(' · ') || 'Recent CRM activity'
      lines.push({
        name: label,
        detail,
        path: outboxPath(eventType, aggregateType, aggregateId),
        urgent: eventType === 'mark_paid' || eventType === 'finalize_quote',
      })
      if (lines.length >= 8) break
    }
    return lines
  } catch {
    return []
  }
}

export function buildDigest(input: DigestInput): Digest {
  const { now } = input
  const nameOf = new Map(input.accounts.map((a) => [a.id, a.name]))
  const clients = input.accounts.filter((a) => a.type === 'ai_crm_client').sort((a, b) => a.name.localeCompare(b.name))

  const tickets: DigestItem[] = input.tickets
    .filter(isOpenTicket)
    .map((t) => ({ t, state: slaState(t, now) }))
    .filter(({ state }) => state === 'breached' || state === 'warning')
    .sort((x, y) => String(x.t.sla_due_at).localeCompare(String(y.t.sla_due_at)))
    .map(({ t, state }) => ({
      name: t.subject || 'No subject',
      detail: `${t.account_id ? nameOf.get(t.account_id) ?? 'Account' : 'Unknown sender'}, ${
        state === 'breached' ? 'past its reply time' : 'reply due soon'
      }`,
      path: `/support/${t.id}`,
      urgent: state === 'breached',
    }))

  const renewals: { item: DigestItem; days: number }[] = []
  const overHours: DigestItem[] = []
  for (const a of clients) {
    const contracts = input.contracts.filter((c) => c.account_id === a.id)
    const contract = currentContract(contracts)
    const renewal = renewalFlag(contract, now)
    if (renewal) {
      renewals.push({
        days: renewal.days,
        item: {
          name: a.name,
          detail: `${renewalLabel(renewal).toLowerCase()} (${day(renewal.termEnd)})`,
          path: `/accounts/${a.id}`,
          urgent: renewal.kind === 'ended',
        },
      })
    }
    const pkg = input.packages.find((p) => p.id === contract?.package_id)
    if (pkg) {
      const alert = hoursAlert(
        input.entries.filter((e) => e.account_id === a.id),
        pkg.target_hours,
        now,
      )
      if (alert.flagged) {
        const [thisMonth, lastMonth] = alert.months
        overHours.push({
          name: a.name,
          detail: `${lastMonth.hours}h last month and ${thisMonth.hours}h so far this month, target ${pkg.target_hours}h`,
          path: `/accounts/${a.id}`,
          urgent: true,
        })
      }
    }
  }

  const overdueActions: DigestItem[] = input.deals
    .filter((d) => isOverdue(d, now))
    .sort((x, y) => String(x.next_action_date).localeCompare(String(y.next_action_date)))
    .map((d) => ({
      name: nameOf.get(d.account_id) ?? 'Prospect',
      detail: `${d.next_action || 'next action'}, due ${d.next_action_date ? day(d.next_action_date) : ''}`,
      path: `/accounts/${d.account_id}`,
      urgent: true,
    }))

  const noHours = isFriday(now)
    ? clientsWithoutHoursThisWeek({ accounts: input.accounts, contracts: input.contracts, entries: input.entries, today: now }).map(
        (a) => ({ name: a.name, detail: 'no hours logged since Monday', path: `/accounts/${a.id}`, urgent: false }),
      )
    : null

  return {
    date: format(now, 'yyyy-MM-dd'),
    tickets,
    renewals: renewals.sort((x, y) => x.days - y.days).map((r) => r.item),
    overdueActions,
    overHours,
    noHours,
    appErrors: digestErrors(input.errors || []),
    staleDeals: watchLines(input.watch || [], 'stale_deal'),
    lateInvoices: watchLines(input.watch || [], 'invoice_overdue'),
    contractDrafts: contractDraftItems(input.contractDrafts ?? 0),
    newLeads: newLeads(input.leads || [], new Date(now.getTime() - 24 * 60 * 60 * 1000)).map((l) => ({
      name: l.name,
      detail: l.detail,
      path: l.link,
      urgent: false,
    })),
    quoteNudges: quoteNudges({ quotes: input.sentQuotes || [], deals: input.quoteDeals || [], accountNames: nameOf, now }).map((n) => ({
      name: n.account || n.quote_number,
      detail: `${n.quote_number}, ${n.amount}, ${n.days} days without a reply`,
      path: n.kind === 'quote' ? '/crm?follow=Due' : n.path,
      urgent: false,
    })),
    ctrmIssues: openIssues(input.ctrmIssues || []).map((t) => ({
      name: t.subject || 'No subject',
      detail: issueDetail(t, t.account_id ? nameOf.get(t.account_id) ?? 'Account' : 'No client', now),
      path: `/support/${t.id}`,
      urgent: needsClientUpdate(t, now),
    })),
    ctrmRenewals: digestRenewals(input.ctrmTerms || [], now).map((r) => ({
      name: nameOf.get(r.accountId) ?? 'CTRM Next client',
      detail: renewalText(r),
      path: `/accounts/${r.accountId}`,
      urgent: isUrgentRenewal(r),
    })),
    outboxSignals: parseDigestAttentionSignal(input.outboxSignalJson, now),
    hrDocuments: hrDocumentItems(input.hrDocs || [], input.hrEmployees || [], now),
    vaultDocuments: vaultDocumentItems(input, now),
  }
}

/** Company papers and client contracts due a reminder today: names and dates only. */
export function vaultDocumentItems(
  input: Pick<DigestInput, 'companyDocs' | 'legalDocs' | 'serviceContracts' | 'clientNames'>,
  now: Date,
): DigestItem[] {
  return buildRenewals(
    {
      company: input.companyDocs || [],
      companyLabel: companyDocCategoryLabel,
      legal: (input.legalDocs || []).map((d) => ({ ...d, drive_url: '' })),
      legalLabel: legalDocLabel,
      contracts: input.serviceContracts || [],
      clientNames: input.clientNames || {},
    },
    now,
  )
    .filter((x) => vaultDigestDue(x.days))
    .map((x) => ({
      name: x.name,
      detail: `${x.kind}, ${vaultRenewalText(x.days).toLowerCase()}`,
      path: x.scope === 'company' ? '/vault?tab=company' : x.href,
      urgent: x.days <= 14,
    }))
}

/** Employee documents due a reminder today: names and dates only, never numbers. */
export function hrDocumentItems(
  docs: NonNullable<DigestInput['hrDocs']>,
  employees: NonNullable<DigestInput['hrEmployees']>,
  now: Date,
): DigestItem[] {
  return expiringDocs(docs as Parameters<typeof expiringDocs>[0], employees, now)
    .filter((x) => digestDue(x.days))
    .map((x) => ({
      name: x.employeeName,
      detail: `${x.label}, ${expiryText(x.expiresOn, now).toLowerCase()}`,
      path: '/hr/people',
      urgent: x.days <= 7,
    }))
}

/** Watchdog items of one kind, urgent first, with the owner named. */
function watchLines(watch: DigestWatchItem[], kind: string): DigestItem[] {
  return watch
    .filter((w) => w.kind === kind)
    .sort((a, b) => (a.severity === b.severity ? a.title.localeCompare(b.title) : a.severity === 'urgent' ? -1 : 1))
    .map((w) => ({
      name: w.title,
      detail: w.owner_label ? `${w.reason} (${w.owner_label})` : w.reason,
      path: w.link || '/app',
      urgent: w.severity === 'urgent',
    }))
}

/** "N contract invoices drafted today", linking to Invoices to finalise them. */
export function contractDraftItems(n: number): DigestItem[] {
  if (!(n > 0)) return []
  return [
    {
      name: `${n} contract invoice${n === 1 ? '' : 's'} drafted today`,
      detail: `check and finalise ${n === 1 ? 'it' : 'them'} on Invoices to get the RR number`,
      path: '/invoices',
      urgent: false,
    },
  ]
}

/** One line per distinct error message, most frequent first, at most 5. */
function digestErrors(errors: { message: string }[]): DigestItem[] {
  const counts = new Map<string, number>()
  for (const e of errors) {
    const m = e.message.trim().slice(0, 140)
    if (m) counts.set(m, (counts.get(m) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([message, n]) => ({ name: message, detail: `${n} ${n === 1 ? 'time' : 'times'}`, path: '/app-errors', urgent: true }))
}

export type DigestSection = { key: keyof Omit<Digest, 'date'>; title: string; empty: string; items: DigestItem[] }

/** The sections in the order they are shown, Friday hours last. */
export function digestSections(d: Digest): DigestSection[] {
  const sections: DigestSection[] = [
    { key: 'tickets', title: 'Tickets near or past their reply time', empty: 'Every open ticket is on time.', items: d.tickets },
    { key: 'renewals', title: 'Renewals in the next 60 days', empty: 'No contract renews in the next 60 days.', items: d.renewals },
    { key: 'overdueActions', title: 'Overdue CTRM next actions', empty: 'No overdue next actions.', items: d.overdueActions },
    { key: 'overHours', title: 'Clients over their hours', empty: 'No client is over hours two months running.', items: d.overHours },
  ]
  if (d.newLeads?.length) {
    sections.push({ key: 'newLeads', title: 'New leads in the last day', empty: '', items: d.newLeads })
  }
  if (d.quoteNudges?.length) {
    sections.push({ key: 'quoteNudges', title: 'Quotes waiting 3 days for a reply', empty: '', items: d.quoteNudges })
  }
  if (d.ctrmRenewals?.length) {
    sections.push({ key: 'ctrmRenewals', title: 'CTRM Next renewals', empty: '', items: d.ctrmRenewals })
  }
  if (d.ctrmIssues?.length) {
    sections.push({ key: 'ctrmIssues', title: 'Open CTRM Next issues, oldest first', empty: '', items: d.ctrmIssues })
  }
  if (d.hrDocuments?.length) {
    sections.push({ key: 'hrDocuments', title: 'Employee documents to renew', empty: '', items: d.hrDocuments })
  }
  if (d.vaultDocuments?.length) {
    sections.push({ key: 'vaultDocuments', title: 'Company and client documents to renew', empty: '', items: d.vaultDocuments })
  }
  if (d.lateInvoices?.length) {
    sections.push({ key: 'lateInvoices', title: 'Invoices 3, 7 or 14 days late', empty: '', items: d.lateInvoices })
  }
  if (d.staleDeals?.length) {
    sections.push({ key: 'staleDeals', title: 'Deals nobody has touched', empty: '', items: d.staleDeals })
  }
  if (d.contractDrafts?.length) {
    sections.push({ key: 'contractDrafts', title: 'Contract invoices', empty: '', items: d.contractDrafts })
  }
  if (d.outboxSignals?.length) {
    sections.push({
      key: 'outboxSignals',
      title: 'Recent CRM activity (outbox)',
      empty: '',
      items: d.outboxSignals,
    })
  }
  if (d.appErrors?.length) {
    sections.push({ key: 'appErrors', title: 'App errors in the last day', empty: '', items: d.appErrors })
  }
  if (d.noHours) {
    sections.push({ key: 'noHours', title: 'Friday check: no hours this week', empty: 'Every client has hours logged this week.', items: d.noHours })
  }
  return sections
}

export function digestCount(d: Digest): number {
  return digestSections(d).reduce((sum, s) => sum + s.items.length, 0)
}

export function digestDateLabel(d: Digest): string {
  return format(parseISO(d.date), 'EEEE d MMMM')
}

/** Plain text email. `appUrl` is the app's base, e.g. https://highmast.redreach.ae. */
export function digestEmail(d: Digest, appUrl: string): { subject: string; body: string } {
  const base = appUrl.replace(/\/$/, '')
  const count = digestCount(d)
  const subject =
    count === 0
      ? `${PRODUCT.name} digest for ${digestDateLabel(d)}: all clear`
      : `${PRODUCT.name} digest for ${digestDateLabel(d)}: ${count} ${count === 1 ? 'thing needs' : 'things need'} attention`
  const lines: string[] = [
    `Good morning. Here is what needs attention in ${PRODUCT.name} today, ${digestDateLabel(d)}.`,
    '',
  ]
  for (const s of digestSections(d)) {
    lines.push(`${s.title} (${s.items.length})`)
    if (s.items.length === 0) lines.push(`  ${s.empty}`)
    for (const item of s.items) {
      lines.push(`  - ${item.name}: ${item.detail}`)
      lines.push(`    ${base}${item.path}`)
    }
    lines.push('')
  }
  lines.push(`Open the dashboard: ${base}/app`)
  lines.push('')
  lines.push(
    `You get this because you are on the daily digest list in ${PRODUCT.name} (Packages and rates).`,
  )
  lines.push(PRODUCT.poweredBy)
  return { subject, body: lines.join('\n') }
}

/**
 * Values for the WhatsApp template, in order. Meta does not allow new lines
 * in template values, so WhatsApp gets the counts and the email has the detail.
 * Template body (see docs/daily-digest.md):
 *   HighMast digest for {{1}}. Tickets near or past reply time: {{2}}.
 *   Renewals in the next 60 days: {{3}}. Overdue CTRM next actions: {{4}}.
 *   Clients over hours: {{5}}. Details are in your email and on the dashboard.
 */
export function digestWhatsAppValues(d: Digest): string[] {
  return [
    digestDateLabel(d),
    String(d.tickets.length),
    String(d.renewals.length),
    String(d.overdueActions.length),
    String(d.overHours.length),
  ]
}

export type DigestRecipient = {
  name: string
  email: string
  whatsapp_phone: string
  by_email: boolean
  by_whatsapp: boolean
  active: boolean
}

/** Who gets what: valid email addresses and WhatsApp numbers of active recipients, without repeats. */
export function digestTargets(recipients: DigestRecipient[]): { emails: string[]; phones: string[] } {
  const emails = new Set<string>()
  const phones = new Set<string>()
  for (const r of recipients) {
    if (!r.active) continue
    const email = String(r.email || '').trim().toLowerCase()
    if (r.by_email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) emails.add(email)
    const phone = phoneDigits(r.whatsapp_phone)
    if (r.by_whatsapp && phone.length >= 7) phones.add(phone)
  }
  return { emails: [...emails], phones: [...phones] }
}
