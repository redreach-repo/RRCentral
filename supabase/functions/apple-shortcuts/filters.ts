/**
 * Exclusion rules for Apple Shortcuts responses.
 * CTRM Next and personal-brand / non–Red Reach surfaces stay out of Business Assistant.
 */

/** Account types allowed in customer lookup / briefing (Red Reach + AI CRM sales). */
export const ALLOWED_ACCOUNT_TYPES = new Set([
  "rr_threads_client",
  "rr_wanders_client",
  "rr_marketing_client",
  "rr_connect_client",
  "rr_care_client",
  "rr_trading_client",
  "ai_crm_client",
])

/** Explicitly excluded (personal brand / CTRM / WorshipHub). */
export const EXCLUDED_ACCOUNT_TYPES = new Set(["worship_church", "ctrm_prospect"])

/** Red Reach division codes used for performance roll-ups. */
export const RR_DIVISION_CODES = ["01", "02", "03", "04", "05", "06"] as const

export const RR_DIVISIONS: { code: string; brand: string }[] = [
  { code: "01", brand: "RR Threads" },
  { code: "02", brand: "RR Wanders" },
  { code: "03", brand: "RR Marketing" },
  { code: "04", brand: "RR Connect" },
  { code: "05", brand: "RR Care" },
  { code: "06", brand: "RR Trading" },
]

export function isAllowedAccountType(type: string | null | undefined): boolean {
  const t = String(type || "").trim()
  if (!t) return true // legacy rows without type: keep unless proven excluded
  if (EXCLUDED_ACCOUNT_TYPES.has(t)) return false
  return ALLOWED_ACCOUNT_TYPES.has(t)
}

/** Division code from a reference like `RR-01-26003` (→ `01`). */
export function divisionFromReference(reference: string | null | undefined): string | null {
  const m = String(reference || "").match(/^[A-Za-z]+-(\d{2})-/)
  return m ? m[1] : null
}

export function isRrDivisionCode(code: string | null | undefined): boolean {
  const c = String(code || "").padStart(2, "0")
  return (RR_DIVISION_CODES as readonly string[]).includes(c)
}

/** Quote/invoice belongs to Red Reach divisions 01–06 (not WorshipHub/CTRM numbering). */
export function isRrBusinessDocument(row: {
  reference_number?: string | null
  division_code?: string | null
}): boolean {
  const fromDiv = String(row.division_code || "").trim()
  if (fromDiv) return isRrDivisionCode(fromDiv)
  const fromRef = divisionFromReference(row.reference_number)
  if (fromRef) return isRrDivisionCode(fromRef)
  return true
}

/** Pipelines exposed to Shortcuts (never ctrm_next). */
export const SHORTCUT_PIPELINES = ["company", "ai_crm"] as const
export type ShortcutPipeline = (typeof SHORTCUT_PIPELINES)[number]

export function canSeeGrossProfit(role: string | null | undefined): boolean {
  return role === "admin" || role === "manager"
}
