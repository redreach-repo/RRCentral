/**
 * Status families. Each family reads one token pair from tokens.css
 * (--status-<family>-fg on --status-<family>-bg), which passes WCAG AA in
 * light and dark. Every label keeps its own entry so the mapping stays
 * explicit when a new status is added.
 */
export type StatusFamily = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export const STATUS_FAMILY: Record<string, StatusFamily> = {
  Draft: 'neutral',
  Finalized: 'info',
  Sent: 'warning',
  Awarded: 'success',
  'Not awarded': 'danger',
  Expired: 'warning',
  Superseded: 'neutral',
  Issued: 'info',
  Delivered: 'success',
  Pending: 'warning',
  Partial: 'warning',
  'Partly paid': 'warning',
  'Credit note': 'neutral',
  Credited: 'neutral',
  Paid: 'success',
  Overdue: 'danger',
  Open: 'info',
  Fulfilled: 'success',
  Canceled: 'danger',
  'Part applied': 'warning',
  Applied: 'success',
  Active: 'success',
  'On hold': 'warning',
  Ended: 'neutral',
}

export function statusFamily(status: string): StatusFamily {
  return STATUS_FAMILY[status] ?? 'neutral'
}
