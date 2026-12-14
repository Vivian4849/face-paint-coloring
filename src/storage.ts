export interface SavedProgress {
  patternId: string
  dataUrl: string
  paintedCounts: number[]
  updatedAt: number
}

const DB_NAME = 'face-paint-coloring'
const STORE = 'progress'
const DB_VERSION = 1
const NAME_KEY = 'face-paint:recent-names'

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (!('indexedDB' in window)) {
        resolve(null)
        return
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'patternId' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

export async function loadProgress(patternId: string): Promise<SavedProgress | null> {
  try {
    const db = await openDB()
    if (!db) return null
    return await new Promise<SavedProgress | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(patternId)
      req.onsuccess = () => resolve((req.result as SavedProgress | undefined) ?? null)
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function saveProgress(progress: SavedProgress): Promise<void> {
  try {
    const db = await openDB()
    if (!db) return
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(progress)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
  } catch {
    // 隐私模式等场景下 IndexedDB 不可用：静默降级，不影响涂色本身
  }
}

export async function clearProgress(patternId: string): Promise<void> {
  try {
    const db = await openDB()
    if (!db) return
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(patternId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
  } catch {
    // ignore
  }
}

export function getRecentNames(): string[] {
  try {
    const raw = localStorage.getItem(NAME_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string') : []
  } catch {
    return []
  }
}

export function pushRecentName(name: string): void {
  try {
    const next = getRecentNames().filter((n) => n !== name)
    next.unshift(name)
    localStorage.setItem(NAME_KEY, JSON.stringify(next.slice(0, 6)))
  } catch {
    // ignore
  }
}
