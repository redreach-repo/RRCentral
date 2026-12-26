import type { UserRole } from './types'

/**
 * Phase 4A: phone shell definitions (screens under 768px, and touch tablets).
 * Five thumb-zone tabs and the quick actions behind the "+" button. Pure data
 * plus filters so the shell and its tests agree on what each role sees.
 */

export type PhoneTabId = 'home' | 'sales-desk' | 'inbox' | 'my-space' | 'more'

export type PhoneTab = {
  id: PhoneTabId
  to: string
  label: string
  end?: boolean
}

/** The four route tabs. "More" opens the full menu and is added by the shell. */
export const PHONE_TABS: PhoneTab[] = [
  { id: 'home', to: '/app', label: 'Home', end: true },
  { id: 'sales-desk', to: '/sales-desk', label: 'Sales Desk' },
  { id: 'inbox', to: '/inbox', label: 'Approvals' },
  { id: 'my-space', to: '/my-space', label: 'My Space' },
]

/** Minimum touch target on phones (Apple HIG and WCAG 2.5.5). */
export const MIN_TOUCH_PX = 44

/** Phone, tablet and desktop widths used by the brief and the screenshot checks. */
export const BREAKPOINTS = { phoneMax: 767, tabletMax: 1023 } as const

export type Viewport = 'phone' | 'tablet' | 'desktop'

export function viewportFor(width: number): Viewport {
  if (width <= BREAKPOINTS.phoneMax) return 'phone'
  if (width <= BREAKPOINTS.tabletMax) return 'tablet'
  return 'desktop'
}

/**
 * Tabs a person can open. `allowed` is the shell's own route check (role, Sales
 * lock, hidden pages), so the bar never offers a page that would say No access.
 */
export function phoneTabsFor(allowed: (to: string) => boolean): PhoneTab[] {
  return PHONE_TABS.filter((t) => t.id === 'home' || allowed(t.to))
}

export type QuickActionId =
  | 'expense'
  | 'business-card'
  | 'timesheet'
  | 'lead'
  | 'quote'
  | 'leave'
  | 'ask-ai'

export type QuickAction = {
  id: QuickActionId
  label: string
  hint: string
  /** Route to open. */
  to?: string
  /** Or the Copilot workflow to open (Phase 4B). */
  copilot?: 'ask' | 'card' | 'receipt'
  minRole?: UserRole
}

export const QUICK_ACTIONS: QuickAction[] = [
  { id: 'expense', label: 'Snap and log expense', hint: 'Photo of a receipt to a draft claim', to: '/my-space?tab=claims' },
  { id: 'business-card', label: 'Scan business card', hint: 'Photo to a draft contact and follow-up', copilot: 'card', minRole: 'sales' },
  { id: 'timesheet', label: 'Quick timesheet', hint: 'Log hours for this week', to: '/my-space?tab=timesheet' },
  { id: 'lead', label: 'Add lead', hint: 'Name, company and how to reach them', to: '/quick-add', minRole: 'sales' },
  { id: 'quote', label: 'New quote', hint: 'Start a draft quotation', to: '/quotations?new=1', minRole: 'sales' },
  { id: 'leave', label: 'Request leave', hint: 'Dates and leave type', to: '/my-space?tab=time-off' },
  { id: 'ask-ai', label: 'Ask AI', hint: 'Open the HighMast Copilot', copilot: 'ask' },
]

const ROLE_RANK: Record<UserRole, number> = { viewer: 0, staff: 1, sales: 2, manager: 3, admin: 4 }

export function quickActionsFor(role: UserRole | null | undefined, allowed: (to: string) => boolean): QuickAction[] {
  const rank = ROLE_RANK[role || 'viewer'] ?? 0
  if (rank === 0) return QUICK_ACTIONS.filter((a) => a.id === 'ask-ai')
  return QUICK_ACTIONS.filter((a) => {
    if (a.minRole && rank < ROLE_RANK[a.minRole]) return false
    if (!a.to) return true
    return allowed(a.to.split('?')[0])
  })
}

/** Window event the shell listens for to open the Copilot (4B). */
export const COPILOT_OPEN_EVENT = 'highmast:copilot-open'

/** Open the Copilot from anywhere (the shell mounts it, Phase 4B). */
export function openCopilot(workflow: string = 'ask'): void {
  window.dispatchEvent(new CustomEvent(COPILOT_OPEN_EVENT, { detail: { workflow } }))
}

/** Phone inputs need at least 16px text or iOS Safari zooms the page. */
export const MIN_INPUT_FONT_PX = 16

/** The keyboard a field should ask for on phones, from its type and name. */
export function inputModeFor(type: string, name = ''): 'decimal' | 'tel' | 'email' | 'numeric' | null {
  const t = type.toLowerCase()
  const n = name.toLowerCase()
  if (t === 'tel' || /phone|mobile|whatsapp/.test(n)) return 'tel'
  if (t === 'email' || /email/.test(n)) return 'email'
  if (t === 'number') return /qty|quantity|count|days|hours/.test(n) ? 'decimal' : 'decimal'
  if (/(amount|price|rate|total|vat|cost)/.test(n)) return 'decimal'
  return null
}
