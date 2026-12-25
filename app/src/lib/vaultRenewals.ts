/**
 * Vault and Renewals (HighMast Phase 2E): one list of everything with an end
 * or expiry date, from company papers, employee documents, client contracts
 * and NDAs, service contracts and sales collateral review dates. Pure, so the
 * screen and the daily digest (bundled into the daily-digest function) agree.
 *
 * Windows: overdue, 14, 30, 60 and 90 days, later. Colours follow the window.
 * Names and dates only: never a passport, Emirates ID or other document number.
 */
import { daysUntil } from './hrDocuments'

export type VaultScope = 'company' | 'hr' | 'client' | 'collateral'

export const VAULT_SCOPES: { id: VaultScope; label: string }[] = [
  { id: 'company', label: 'Company papers' },
  { id: 'hr', label: 'Employee documents' },
  { id: 'client', label: 'Client contracts and NDAs' },
  { id: 'collateral', label: 'Sales collateral' },
]

export type RenewalWindow = 'overdue' | 'd14' | 'd30' | 'd60' | 'd90' | 'later'

export const RENEWAL_WINDOWS: { id: RenewalWindow; label: string; max: number }[] = [
  { id: 'overdue', label: 'Overdue', max: -1 },
  { id: 'd14', label: 'Next 14 days', max: 14 },
  { id: 'd30', label: '15 to 30 days', max: 30 },
  { id: 'd60', label: '31 to 60 days', max: 60 },
  { id: 'd90', label: '61 to 90 days', max: 90 },
  { id: 'later', label: 'Later', max: Number.POSITIVE_INFINITY },
]

/** CSS colour token per window (red, orange, amber, green, muted). */
export const WINDOW_TONE: Record<RenewalWindow, 'danger' | 'warn' | 'amber' | 'success' | 'muted'> = {
  overdue: 'danger',
  d14: 'danger',
  d30: 'warn',
  d60: 'amber',
  d90: 'success',
  later: 'muted',
}

export type RenewalItem = {
  key: string
  scope: VaultScope
  /** What it is: "Trade licence", "NDA", "Visa". */
  kind: string
  /** Who or what: the client, the employee, the brochure title. */
  name: string
  date: string
  days: number
  window: RenewalWindow
  /** In-app page that holds it. */
  href: string
  /** Drive or file link when there is one. */
  url?: string
}

export function renewalWindow(days: number): RenewalWindow {
  if (days < 0) return 'overdue'
  if (days <= 14) return 'd14'
  if (days <= 30) return 'd30'
  if (days <= 60) return 'd60'
  if (days <= 90) return 'd90'
  return 'later'
}

export function renewalText(days: number): string {
  if (days < -1) return `Ended ${-days} days ago`
  if (days === -1) return 'Ended yesterday'
  if (days === 0) return 'Ends today'
  if (days === 1) return 'Ends tomorrow'
  return `Ends in ${days} days`
}

type Src = {
  company?: { id: string; category: string; title: string; expires_on: string | null; drive_url?: string; deleted_at?: string | null }[]
  companyLabel?: (category: string) => string
  hr?: { id: string; employee_id: string; doc_type: string; title: string; expires_on: string | null; file_url?: string }[]
  hrEmployees?: { id: string; full_name: string; employment_status?: string; deleted_at?: string | null }[]
  hrLabel?: (d: { doc_type: string; title: string }) => string
  legal?: {
    id: string
    doc_type: string
    title: string
    company_name: string
    party_company?: string
    status: string
    end_date?: string | null
    drive_url?: string
    crm_id?: string
    deleted_at?: string | null
  }[]
  legalLabel?: (docType: string) => string
  contracts?: { id: string; title: string; status: string; end_date: string | null; client_id: string; deleted_at?: string | null }[]
  clientNames?: Record<string, string>
  collateral?: { id: string; title: string; category: string; review_on: string | null; file_url?: string; deleted_at?: string | null }[]
}

const live = (r: { deleted_at?: string | null }) => !r.deleted_at

/** Everything with a date, oldest first. Void or cancelled items and exited employees are left out. */
export function buildRenewals(src: Src, today: Date = new Date()): RenewalItem[] {
  const out: RenewalItem[] = []
  const push = (it: Omit<RenewalItem, 'days' | 'window'>) => {
    const days = daysUntil(it.date, today)
    out.push({ ...it, date: it.date.slice(0, 10), days, window: renewalWindow(days) })
  }
  for (const d of (src.company || []).filter(live)) {
    if (!d.expires_on) continue
    const kind = src.companyLabel ? src.companyLabel(d.category) : d.category
    push({ key: `company:${d.id}`, scope: 'company', kind, name: d.title || kind, date: d.expires_on, href: '/settings', url: d.drive_url || undefined })
  }
  const people = new Map(
    (src.hrEmployees || []).filter((e) => e.employment_status !== 'exited' && !e.deleted_at).map((e) => [e.id, e.full_name]),
  )
  for (const d of src.hr || []) {
    if (!d.expires_on || !people.has(d.employee_id)) continue
    push({
      key: `hr:${d.id}`,
      scope: 'hr',
      kind: src.hrLabel ? src.hrLabel(d) : d.doc_type,
      name: people.get(d.employee_id) || 'Employee',
      date: d.expires_on,
      href: '/hr/people',
    })
  }
  for (const d of (src.legal || []).filter(live)) {
    if (!d.end_date || d.status === 'void') continue
    const kind = src.legalLabel ? src.legalLabel(d.doc_type) : d.doc_type
    push({
      key: `legal:${d.id}`,
      scope: 'client',
      kind,
      name: d.party_company || d.company_name || d.title,
      date: d.end_date,
      href: d.crm_id ? `/crm?edit=${encodeURIComponent(d.crm_id)}` : '/crm',
      url: d.drive_url || undefined,
    })
  }
  for (const c of (src.contracts || []).filter(live)) {
    if (!c.end_date || c.status === 'cancelled') continue
    push({
      key: `contract:${c.id}`,
      scope: 'client',
      kind: 'Service contract',
      name: src.clientNames?.[c.client_id] || c.title,
      date: c.end_date,
      href: '/service-contracts',
    })
  }
  for (const c of (src.collateral || []).filter(live)) {
    if (!c.review_on) continue
    push({ key: `collateral:${c.id}`, scope: 'collateral', kind: 'Review', name: c.title, date: c.review_on, href: '/vault?tab=collateral', url: c.file_url || undefined })
  }
  return out.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name))
}

export function filterRenewals(
  items: RenewalItem[],
  f: { scopes?: VaultScope[]; window?: RenewalWindow | 'all' | 'next90' },
): RenewalItem[] {
  return items.filter((i) => {
    if (f.scopes && f.scopes.length && !f.scopes.includes(i.scope)) return false
    if (!f.window || f.window === 'all') return true
    if (f.window === 'next90') return i.days <= 90
    return i.window === f.window
  })
}

/** Month groups for the calendar: "Overdue" first, then "Jan 2027", ... */
export function renewalMonths(items: RenewalItem[]): { key: string; label: string; items: RenewalItem[] }[] {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const groups = new Map<string, { key: string; label: string; items: RenewalItem[] }>()
  for (const i of items) {
    const key = i.days < 0 ? 'overdue' : i.date.slice(0, 7)
    const label = key === 'overdue' ? 'Overdue' : `${months[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`
    const g = groups.get(key) || { key, label, items: [] }
    g.items.push(i)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => (a.key === 'overdue' ? -1 : b.key === 'overdue' ? 1 : a.key.localeCompare(b.key)))
}

export function renewalCounts(items: RenewalItem[]): Record<RenewalWindow, number> {
  const c: Record<RenewalWindow, number> = { overdue: 0, d14: 0, d30: 0, d60: 0, d90: 0, later: 0 }
  for (const i of items) c[i.window] += 1
  return c
}

/** Digest days for company and client documents: 90, 60, 30, 14, the last week, weekly for 90 days after. */
export function vaultDigestDue(days: number): boolean {
  if (days === 90 || days === 60 || days === 30 || days === 14) return true
  if (days >= 0 && days <= 7) return true
  return days < 0 && days >= -90 && (days === -1 || -days % 7 === 0)
}
