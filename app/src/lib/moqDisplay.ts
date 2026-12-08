/**
 * Whether the MOQ line should print on a quote/invoice letterhead.
 * An explicit 0 (or a fallback that resolves to 0) means "no MOQ" — hide the line.
 */
export function effectiveMoq(
  moq: string | number | null | undefined,
  fallback?: string | number | null | undefined,
): string {
  const raw = String(moq ?? '').trim()
  if (raw) return raw
  return String(fallback ?? '').trim()
}

export function shouldPrintMoq(
  moq: string | number | null | undefined,
  fallback?: string | number | null | undefined,
): boolean {
  const value = effectiveMoq(moq, fallback)
  if (!value) return false
  const n = Number(value.replace(/,/g, ''))
  if (Number.isFinite(n) && n === 0) return false
  return true
}

/**
 * Scope / commercial notes under "Notes / terms" for MOQ-aware formats.
 * When MOQ is removed (0 / empty with no positive default), omit the MOQ unit-price
 * paragraph so only the thank-you closing remains.
 * Non-MOQ formats keep their default scope notes unchanged.
 */
export function resolveMoqAwareScopeNotes(opts: {
  showMoq: boolean
  moq: string | number | null | undefined
  moqFallback?: string | number | null | undefined
  defaultScopeNotes?: string | null | undefined
  quoteTerms?: string | null | undefined
}): string {
  const base = String(opts.defaultScopeNotes || opts.quoteTerms || '').trim()
  if (!opts.showMoq) return base
  if (!shouldPrintMoq(opts.moq, opts.moqFallback)) return ''
  return base
}
