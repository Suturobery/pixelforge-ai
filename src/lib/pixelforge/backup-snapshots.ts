// PixelForge AI — rolling backup snapshots (per project, localStorage).
//
// A snapshot is the LEGACY serialized project JSON (the same shape
// importLegacyProjectJson consumes) taken on every successful manual save
// plus a periodic dirty-tick. Ring of 5 per project id — nothing leaves the
// browser/localStorage; the desktop file pipeline keeps its own autosave.
//
// Restore goes through the same load path as Recents (importLegacyProjectJson
// → isUsableProject → loadProject), so a snapshot restores EXACTLY like a
// saved file, undo history cleared by design.

import type { Project } from '@pixelforge/core'

const KEY_PREFIX = 'pixelforge:backups:'
const RING_SIZE = 10
/** Soft cap on serialized backup ring size (~2.5 MB) to prevent localStorage quota stalls on large projects. */
const MAX_RING_CHARS = 2_500_000
const memoryCache = new Map<string, BackupSnapshot[]>()

export interface BackupSnapshot {
  at: string
  name: string
  /** Cheap content fingerprint for O(1) dedupe without re-stringifying old snapshots. */
  fingerprint?: string
  /** legacy serialized project (same JSON the .pixelforgeproj file carries) */
  serialized: unknown
}

function fingerprintJson(raw: string): string {
  // Fast sampled FNV-1a hash + exact length: runs in <0.1ms even on 1MB payloads
  let h = 2166136261
  const len = raw.length
  const step = Math.max(1, Math.floor(len / 4096))
  for (let i = 0; i < len; i += step) {
    h ^= raw.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `${len}:${h >>> 0}`
}

function storageKey(projectId: string): string {
  return KEY_PREFIX + projectId
}

function hasLocalStorage(): boolean {
  return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
}

function readAll(projectId: string): BackupSnapshot[] {
  const cached = memoryCache.get(projectId)
  if (cached) return [...cached]
  if (!hasLocalStorage()) {
    return []
  }
  try {
    const raw = localStorage.getItem(storageKey(projectId))
    if (!raw) {
      memoryCache.set(projectId, [])
      return []
    }
    const parsed = JSON.parse(raw) as BackupSnapshot[]
    const list = Array.isArray(parsed) ? parsed : []
    memoryCache.set(projectId, list)
    return [...list]
  } catch {
    return []
  }
}

function writeAll(projectId: string, list: BackupSnapshot[]): void {
  memoryCache.set(projectId, list)
  if (!hasLocalStorage()) return
  // Trim oldest entries before touching localStorage if ring would exceed safe budget
  let toStore = list
  let encoded = JSON.stringify(toStore)
  while (encoded.length > MAX_RING_CHARS && toStore.length > 1) {
    toStore = toStore.slice(0, toStore.length - 1)
    encoded = JSON.stringify(toStore)
  }
  memoryCache.set(projectId, toStore)
  try {
    localStorage.setItem(storageKey(projectId), encoded)
  } catch {
    // quota exceeded — keep only the newest snapshot and retry once
    try {
      const minimal = toStore.slice(0, 1)
      memoryCache.set(projectId, minimal)
      localStorage.setItem(storageKey(projectId), JSON.stringify(minimal))
    } catch {
      /* storage unavailable — backups silently off */
    }
  }
}

/** Push a snapshot (called after saves or explicit agent checkpoints; caller owns serialization). */
export function pushBackupSnapshot(
  projectId: string,
  project: Project,
  serialized: unknown,
  label?: string,
): { at: string; name: string; count: number } | null {
  if (!projectId) return null
  const list = readAll(projectId)
  const at = new Date().toISOString()
  const displayName = label && label.trim() ? `${project.name} — ${label.trim()}` : project.name
  const serializedStr = JSON.stringify(serialized)
  const fp = fingerprintJson(serializedStr)
  // dedupe identical consecutive snapshots only for unlabeled auto-saves using cheap fingerprint
  const prev = list[0]
  if (!label && prev) {
    const prevFp = prev.fingerprint ?? fingerprintJson(JSON.stringify(prev.serialized))
    if (prevFp === fp) {
      return { at: prev.at, name: prev.name, count: list.length }
    }
  }
  const next = [{ at, name: displayName, fingerprint: fp, serialized }, ...list].slice(0, RING_SIZE)
  writeAll(projectId, next)
  return { at, name: displayName, count: memoryCache.get(projectId)?.length ?? next.length }
}

export function listBackupSnapshots(projectId: string): Array<{ at: string; name: string }> {
  return readAll(projectId).map((s) => ({ at: s.at, name: s.name }))
}

export function getBackupSnapshot(projectId: string, at: string): BackupSnapshot | null {
  return readAll(projectId).find((s) => s.at === at) ?? null
}

export function clearBackupSnapshots(projectId: string): void {
  memoryCache.delete(projectId)
  try {
    localStorage.removeItem(storageKey(projectId))
  } catch {
    /* noop */
  }
}
