/**
 * Persistence. Projects live in IndexedDB; source bytes live in OPFS when the
 * browser provides it, with an IndexedDB blob fallback so the editor still
 * works where OPFS is missing. Nothing here talks to a network.
 */
import type { BrandingProfile, Project, ProjectSummary } from './model'
import { summarize } from './serialize'

const DB_NAME = 'noroi-studio'
const DB_VERSION = 2

export const STORE_PROJECTS = 'projects'
export const STORE_BLOBS = 'blobs'
export const STORE_SETTINGS = 'settings'
export const STORE_RECOVERY = 'recovery'
export const STORE_BRANDING = 'branding'

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_BLOBS)) db.createObjectStore(STORE_BLOBS)
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) db.createObjectStore(STORE_SETTINGS)
      if (!db.objectStoreNames.contains(STORE_RECOVERY)) db.createObjectStore(STORE_RECOVERY, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_BRANDING)) db.createObjectStore(STORE_BRANDING, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'))
  })
  return dbPromise
}

async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode)
    const req = run(t.objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error(`IndexedDB ${store} failed`))
  })
}

export async function idbGet<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  return (await tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)) ?? undefined
}

export async function idbPut(store: string, value: unknown, key?: IDBValidKey): Promise<void> {
  await tx(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)))
}

export async function idbDelete(store: string, key: IDBValidKey): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key))
}

/* ------------------------------------------------------------- blob store */

function safeName(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160)
}

let dirHandle: FileSystemDirectoryHandle | null | undefined
const urlCache = new Map<string, string>()

async function assetsDir(): Promise<FileSystemDirectoryHandle | null> {
  if (dirHandle !== undefined) return dirHandle
  try {
    if (!navigator.storage?.getDirectory) {
      dirHandle = null
      return null
    }
    const root = await navigator.storage.getDirectory()
    dirHandle = await root.getDirectoryHandle('assets', { create: true })
  } catch {
    dirHandle = null
  }
  return dirHandle
}

export async function putBlob(key: string, blob: Blob): Promise<'opfs' | 'idb'> {
  const dir = await assetsDir()
  if (dir) {
    try {
      const handle = await dir.getFileHandle(safeName(key), { create: true })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return 'opfs'
    } catch {
      // Quota or permission failure — fall through to IndexedDB.
    }
  }
  await idbPut(STORE_BLOBS, blob, key)
  return 'idb'
}

export async function getBlob(key: string): Promise<Blob | null> {
  const dir = await assetsDir()
  if (dir) {
    try {
      const handle = await dir.getFileHandle(safeName(key))
      return await handle.getFile()
    } catch {
      // Not in OPFS; try the IDB fallback.
    }
  }
  const blob = await idbGet<Blob>(STORE_BLOBS, key)
  return blob instanceof Blob ? blob : null
}

export async function deleteBlob(key: string): Promise<void> {
  const dir = await assetsDir()
  if (dir) {
    try {
      await dir.removeEntry(safeName(key))
    } catch {
      /* already gone */
    }
  }
  try {
    await idbDelete(STORE_BLOBS, key)
  } catch {
    /* ignore */
  }
  releaseBlobUrl(key)
}

export async function blobUrl(key: string): Promise<string | null> {
  const cached = urlCache.get(key)
  if (cached) return cached
  const blob = await getBlob(key)
  if (!blob) return null
  const url = URL.createObjectURL(blob)
  urlCache.set(key, url)
  return url
}

export function releaseBlobUrl(key: string): void {
  const url = urlCache.get(key)
  if (url) {
    URL.revokeObjectURL(url)
    urlCache.delete(key)
  }
}

export async function blobSize(key: string): Promise<number> {
  const blob = await getBlob(key)
  return blob ? blob.size : 0
}

/* ---------------------------------------------------------------- project */

export async function saveProject(project: Project): Promise<void> {
  await idbPut(STORE_PROJECTS, project)
}

export async function loadProject(id: string): Promise<Project | null> {
  const raw = await idbGet<Project>(STORE_PROJECTS, id)
  return raw ?? null
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await openDb()
  const all = await new Promise<Project[]>((resolve, reject) => {
    const t = db.transaction(STORE_PROJECTS, 'readonly')
    const req = t.objectStore(STORE_PROJECTS).getAll()
    req.onsuccess = () => resolve(req.result as Project[])
    req.onerror = () => reject(req.error)
  })
  return all.map(summarize).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function deleteProject(id: string): Promise<void> {
  await idbDelete(STORE_PROJECTS, id)
  await idbDelete(STORE_RECOVERY, id)
}

/* --------------------------------------------------------------- recovery */

export interface RecoverySnap {
  id: string
  at: number
  project: Project
}

export async function writeRecovery(project: Project): Promise<void> {
  try {
    await idbPut(STORE_RECOVERY, { id: project.id, at: Date.now(), project })
  } catch {
    // Recovery is best-effort; never break editing because of it.
  }
}

export async function readRecovery(id: string): Promise<RecoverySnap | null> {
  const snap = await idbGet<RecoverySnap>(STORE_RECOVERY, id)
  return snap ?? null
}

export async function listRecoveries(): Promise<RecoverySnap[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_RECOVERY, 'readonly')
    const req = t.objectStore(STORE_RECOVERY).getAll()
    req.onsuccess = () => resolve(req.result as RecoverySnap[])
    req.onerror = () => reject(req.error)
  })
}

export async function clearRecovery(id: string): Promise<void> {
  await idbDelete(STORE_RECOVERY, id)
}

/* --------------------------------------------------------------- settings */

export interface AppSettings {
  lastProjectId: string | null
  autosaveSeconds: number
  proxyPreview: boolean
  previewResolution: 'half' | 'third' | 'full'
  folders: string[]
  exportDirectory: boolean
  showGuides: boolean
}

export const defaultSettings: AppSettings = {
  lastProjectId: null,
  autosaveSeconds: 2,
  proxyPreview: false,
  previewResolution: 'half',
  folders: [],
  exportDirectory: true,
  showGuides: false,
}

export async function loadSettings(): Promise<AppSettings> {
  const saved = await idbGet<Partial<AppSettings>>(STORE_SETTINGS, 'app')
  return { ...defaultSettings, ...(saved ?? {}) }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await idbPut(STORE_SETTINGS, settings, 'app')
}

/* --------------------------------------------------------------- branding */

export async function listBranding(): Promise<BrandingProfile[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_BRANDING, 'readonly')
    const req = t.objectStore(STORE_BRANDING).getAll()
    req.onsuccess = () => resolve((req.result as BrandingProfile[]).sort((a, b) => a.created - b.created))
    req.onerror = () => reject(req.error)
  })
}

export async function saveBranding(profile: BrandingProfile): Promise<void> {
  await idbPut(STORE_BRANDING, profile)
}

export async function deleteBranding(id: string): Promise<void> {
  await idbDelete(STORE_BRANDING, id)
}

/* ------------------------------------------------------------------ usage */

export interface StorageReport {
  usage: number
  quota: number
  persisted: boolean
  opfs: boolean
}

export async function storageReport(): Promise<StorageReport> {
  let usage = 0
  let quota = 0
  let persisted = false
  try {
    const est = await navigator.storage?.estimate?.()
    usage = est?.usage ?? 0
    quota = est?.quota ?? 0
    persisted = (await navigator.storage?.persisted?.()) ?? false
  } catch {
    /* unsupported */
  }
  return { usage, quota, persisted, opfs: (await assetsDir()) !== null }
}

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}
