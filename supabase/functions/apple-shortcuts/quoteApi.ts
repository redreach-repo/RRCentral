/**
 * Shortcut quote API helpers (Alfred, 2026-12-09). Pure functions, no database.
 *
 *   - cost price never reaches the server's records or responses
 *   - phone / email keys match the database (rr_shortcuts_phone_key / _email_key)
 *   - one-item quotes (item_description, quantity, unit_rate) or items[]
 *   - vat_excluded flag: true (default) = unit rate is before VAT, VAT is added;
 *     false = unit rate already includes VAT, so VAT is taken out of it
 *   - totals rounded the same way as rr_mcp_write_lines + rr_mcp_doc_totals
 */

export type Row = Record<string, unknown>

/** Any field that could carry a cost price, margin or supplier cost. */
export const COST_KEY_RE = /cost|margin|markup|gross_profit_base/i

/**
 * Drop cost fields from what the Shortcut sent (top level and inside items/lines).
 * Returns the cleaned copy and the names of the fields that were dropped.
 */
export function stripCostFields(body: Row): { clean: Row; dropped: string[] } {
  const dropped = new Set<string>()
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 6) return null
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1))
    if (v && typeof v === "object") {
      const out: Row = {}
      for (const [k, val] of Object.entries(v as Row)) {
        if (COST_KEY_RE.test(k)) {
          dropped.add(k)
          continue
        }
        out[k] = walk(val, depth + 1)
      }
      return out
    }
    return v
  }
  return { clean: walk(body, 0) as Row, dropped: [...dropped].sort() }
}

/** Remove cost fields from any response before it leaves the function. */
export function scrubCost<T>(value: T): T {
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 12) return v
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1))
    if (v && typeof v === "object") {
      const out: Row = {}
      for (const [k, val] of Object.entries(v as Row)) {
        if (COST_KEY_RE.test(k)) continue
        out[k] = walk(val, depth + 1)
      }
      return out
    }
    return v
  }
  return walk(value, 0) as T
}

/** Last 9 digits, when there are at least 7 (same as rr_shortcuts_phone_key). */
export function phoneKey(raw: unknown): string {
  const digits = String(raw ?? "").replace(/\D/g, "")
  return digits.length >= 7 ? digits.slice(-9) : ""
}

/** Lower-cased email, or "" when it does not look like one (same as rr_shortcuts_email_key). */
export function emailKey(raw: unknown): string {
  const s = String(raw ?? "").trim()
  return s.indexOf("@") > 0 ? s.toLowerCase() : ""
}

export function looksLikeEmail(raw: unknown): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw ?? "").trim())
}

/** true unless the Shortcut clearly says the rate already includes VAT. */
export function parseVatExcluded(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return true
  if (typeof v === "boolean") return v
  const s = String(v).trim().toLowerCase()
  if (["false", "no", "0", "off", "included", "inclusive", "incl"].includes(s)) return false
  return true
}

export function parseBool(v: unknown): boolean {
  if (typeof v === "boolean") return v
  return ["true", "yes", "1", "on"].includes(String(v ?? "").trim().toLowerCase())
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(String(v).replace(/,/g, ""))
  return Number.isFinite(n) ? n : null
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

export type QuoteLine = { description: string; quantity: number; unit_price: number; discount_percent?: number }

export type ParsedItems =
  | { ok: true; lines: QuoteLine[]; entered: { description: string; quantity: number; unit_rate: number }[] }
  | { ok: false; field: string; ask: string }

/**
 * Items from either the flat one-item fields (item_description, quantity, unit_rate)
 * or items[] / lines[] (description, quantity, unit_rate | unit_price).
 * Lines come back with unit_price BEFORE VAT, as HighMast stores them.
 */
export function parseQuoteItems(params: Row, vatExcluded: boolean, vatRate: number): ParsedItems {
  let raw: Row[] = []
  const list = params.items ?? params.lines
  if (Array.isArray(list) && list.length) {
    raw = list.map((x) => (x && typeof x === "object" ? x as Row : {}))
  } else if (params.item_description !== undefined || params.description !== undefined || params.unit_rate !== undefined) {
    raw = [{
      description: params.item_description ?? params.description,
      quantity: params.quantity,
      unit_rate: params.unit_rate ?? params.unit_price,
    }]
  }
  if (!raw.length) {
    return { ok: false, field: "item_description", ask: "What is the item, how many, and the unit rate?" }
  }
  if (raw.length > 50) return { ok: false, field: "items", ask: "At most 50 items from a Shortcut." }
  const lines: QuoteLine[] = []
  const entered: { description: string; quantity: number; unit_rate: number }[] = []
  for (const [i, r] of raw.entries()) {
    const description = String(r.description ?? r.item_description ?? "").trim().slice(0, 2000)
    const quantity = num(r.quantity ?? r.qty)
    const rate = num(r.unit_rate ?? r.unit_price ?? r.rate)
    const which = raw.length > 1 ? ` on item ${i + 1}` : ""
    if (!description) return { ok: false, field: "item_description", ask: `What is the item description${which}?` }
    if (quantity == null || quantity <= 0) return { ok: false, field: "quantity", ask: `How many${which}? It must be above 0.` }
    if (rate == null || rate < 0) return { ok: false, field: "unit_rate", ask: `What is the unit rate${which}? It must be 0 or more.` }
    const unit = vatExcluded || vatRate <= 0 ? rate : round6(rate / (1 + vatRate))
    const line: QuoteLine = { description, quantity, unit_price: unit }
    const disc = num(r.discount_percent)
    if (disc != null) {
      if (disc < 0 || disc > 100) return { ok: false, field: "discount_percent", ask: `Discount${which} must be 0 to 100.` }
      if (disc > 0) line.discount_percent = disc
    }
    lines.push(line)
    entered.push({ description, quantity, unit_rate: rate })
  }
  return { ok: true, lines, entered }
}

export type QuoteTotals = {
  subtotal: number
  vat: number
  total: number
  vat_rate: number
  vat_percent: number
  currency: string
  lines: { description: string; quantity: number; unit_price_ex_vat: number; amount_ex_vat: number }[]
}

/** Same rounding as the database: each line amount to 2 places, VAT on the subtotal. */
export function quoteTotals(lines: QuoteLine[], vatRate: number, currency = "AED"): QuoteTotals {
  let subtotal = 0
  const out: QuoteTotals["lines"] = []
  for (const l of lines) {
    const unit = l.discount_percent ? round2(l.unit_price * (1 - l.discount_percent / 100)) : l.unit_price
    const amount = round2(l.quantity * unit)
    subtotal = round2(subtotal + amount)
    out.push({ description: l.description, quantity: l.quantity, unit_price_ex_vat: round2(unit), amount_ex_vat: amount })
  }
  const vat = round2(subtotal * vatRate)
  return {
    subtotal,
    vat,
    total: round2(subtotal + vat),
    vat_rate: vatRate,
    vat_percent: round2(vatRate * 100),
    currency,
    lines: out,
  }
}

/** Plain words Siri can read out. */
export function moneyWords(n: number, currency = "AED"): string {
  return `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
}

/** A Shortcuts test quote number, clearly not an RR number. */
export function testQuoteNumber(id: string): string {
  return `TEST-Q-${String(id).replace(/[^0-9a-f]/gi, "").slice(0, 6).toUpperCase()}`
}

/** Header that switches a request into test mode for any key. */
export function testHeaderOn(value: string | null | undefined): boolean {
  return parseBool(value)
}
