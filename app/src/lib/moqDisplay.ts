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
