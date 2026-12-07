/**
 * Whether the MOQ line should print on a quote/invoice letterhead.
 * An explicit 0 means "no MOQ" — hide the line.
 */
export function shouldPrintMoq(moq: string | number | null | undefined): boolean {
  const raw = String(moq ?? '').trim()
  if (!raw) return true
  const n = Number(raw)
  return !(Number.isFinite(n) && n === 0)
}
