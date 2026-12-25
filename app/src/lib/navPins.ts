/**
 * Pages a person pinned to the top of the sidebar. Stored in this browser
 * only (no server, no data), newest pin last so the order stays as pinned.
 */
export const NAV_PINS_KEY = 'highmast.navPins'
export const NAV_PINS_MAX = 8

export function togglePin(list: readonly string[], to: string, max = NAV_PINS_MAX): string[] {
  if (!to) return [...list]
  if (list.includes(to)) return list.filter((p) => p !== to)
  if (list.length >= max) return [...list]
  return [...list, to]
}

export function readPins(): string[] {
  try {
    const raw = localStorage.getItem(NAV_PINS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((p): p is string => typeof p === 'string'))].slice(0, NAV_PINS_MAX)
      : []
  } catch {
    return []
  }
}

export function writePins(list: readonly string[]): void {
  try {
    localStorage.setItem(NAV_PINS_KEY, JSON.stringify(list.slice(0, NAV_PINS_MAX)))
  } catch {
    /* private mode or blocked storage: pins last until the tab closes */
  }
}

/** Lower-case words a page can be found by: its label, group and section. */
export function navSearchText(...parts: (string | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/** Every word typed must appear somewhere in the page's search text. */
export function matchesNavQuery(text: string, query: string): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  return words.every((w) => text.includes(w))
}
