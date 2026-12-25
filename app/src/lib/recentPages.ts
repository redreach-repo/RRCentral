/**
 * Pages this browser opened most recently, newest first, for the command
 * palette's "Recent" section. Stored per browser only (no server, no data).
 */
export const RECENT_PAGES_KEY = 'highmast.recentPages'
export const RECENT_PAGES_MAX = 5

export function pushRecentPath(list: readonly string[], path: string, max = RECENT_PAGES_MAX): string[] {
  if (!path || path === '/login') return [...list]
  return [path, ...list.filter((p) => p !== path)].slice(0, max)
}

export function readRecentPaths(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_PAGES_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string').slice(0, RECENT_PAGES_MAX) : []
  } catch {
    return []
  }
}

export function rememberRecentPath(path: string): void {
  try {
    localStorage.setItem(RECENT_PAGES_KEY, JSON.stringify(pushRecentPath(readRecentPaths(), path)))
  } catch {
    /* private mode or blocked storage: the palette simply shows no recents */
  }
}
