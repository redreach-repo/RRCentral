/**
 * Weak signal / receiving bay protection. Before a handover is saved, the
 * photos, the drawn signature and the form go into IndexedDB on the phone.
 * If the signal drops during the save, nothing is lost: the screen shows
 * "Connection lost - Retry Save" and the client never signs twice. The copy
 * is removed once the save succeeds.
 */
export type PendingHandover = {
  key: string
  kind: 'sample_handover' | 'sample_return' | 'delivery'
  createdAt: string
  payload: Record<string, unknown>
  blobs: Array<{ name: string; blob: Blob }>
}

const DB = 'highmast-handover'
const STORE = 'pending'
const memory = new Map<string, PendingHandover>()

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    try {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function savePending(p: PendingHandover): Promise<void> {
  memory.set(p.key, p)
  await run('readwrite', (s) => s.put(p))
}

export async function getPending(key: string): Promise<PendingHandover | null> {
  const got = await run<PendingHandover>('readonly', (s) => s.get(key))
  return got || memory.get(key) || null
}

export async function clearPending(key: string): Promise<void> {
  memory.delete(key)
  await run('readwrite', (s) => s.delete(key))
}

export async function listPending(): Promise<PendingHandover[]> {
  const all = await run<PendingHandover[]>('readonly', (s) => s.getAll() as IDBRequest<PendingHandover[]>)
  const byKey = new Map<string, PendingHandover>()
  for (const p of [...memory.values(), ...(all || [])]) byKey.set(p.key, p)
  return [...byKey.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** True for errors that mean "no signal", where a retry makes sense. */
export function isConnectionError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const m = String((e as { message?: string })?.message || e || '')
  return /failed to fetch|network|load failed|timeout|timed out|offline|ECONN|503|502|504/i.test(m)
}
