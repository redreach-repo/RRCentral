/**
 * Number helpers for values that are NOT money: percentages, hours, minutes,
 * days, counts, pixels, file sizes and chart coordinates. Plain floats are fine
 * here. Money must go through lib/money (exact decimals); the float money guard
 * (lib/money/floatGuard.test.ts) exempts only this file.
 */

/** Round to `places` decimals (0 = whole number). */
export function roundTo(n: number, places = 0): number {
  const f = 10 ** places
  return Math.round(n * f) / f
}

/** part / whole as a percentage rounded to `places` (0 when whole is 0). */
export function percent(part: number, whole: number, places = 0): number {
  if (!whole) return 0
  return roundTo((part / whole) * 100, places)
}

/** part / whole as a whole percentage, rounded down (0 when whole is 0). */
export function percentDown(part: number, whole: number): number {
  if (!whole) return 0
  return Math.floor((part * 100) / whole)
}

/** Fixed decimals text for display, e.g. hours "7.5" or SVG coordinates. */
export function fixed(n: number, places: number): string {
  return Number(n).toFixed(places)
}

/** A CSS length such as "12px" as a number (0 when blank). */
export function cssNumber(v: string | null | undefined): number {
  return parseFloat(String(v ?? '')) || 0
}
