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
const memoryFallback = new Map<string, BackupSnapshot[]>()

export interface BackupSnapshot {
  at: string
  name: string
  /** legacy serialized project (same JSON the .pixelforgeproj file carries) */
  serialized: unknown
}

function storageKey(projectId: string): string {
  return KEY_PREFIX + projectId
}

function hasLocalStorage(): boolean {
  return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
}

function readAll(projectId: string): BackupSnapshot[] {
  if (!hasLocalStorage()) {
    return [...(memoryFallback.get(projectId) ?? [])]
  }
  try {
    const raw = localStorage.getItem(storageKey(projectId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as BackupSnapshot[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeAll(projectId: string, list: BackupSnapshot[]): void {
  if (!hasLocalStorage()) {
    memoryFallback.set(projectId, list)
    return
  }
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(list))
  } catch {
    // quota exceeded — drop the oldest half and retry once
    try {
      const trimmed = readAll(projectId).slice(Math.ceil(RING_SIZE / 2))
      localStorage.setItem(storageKey(projectId), JSON.stringify(trimmed))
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
  list.unshift({ at, name: displayName, serialized })
  // dedupe identical consecutive snapshots only for unlabeled auto-saves
  const last = list[1]
  if (!label && last && JSON.stringify(last.serialized) === JSON.stringify(serialized)) {
    list.shift() // nothing changed since the last snapshot — drop the dupe
    return { at: last.at, name: last.name, count: list.length }
  }
  const trimmed = list.slice(0, RING_SIZE)
  writeAll(projectId, trimmed)
  return { at, name: displayName, count: trimmed.length }
}

export function listBackupSnapshots(projectId: string): Array<{ at: string; name: string }> {
  return readAll(projectId).map((s) => ({ at: s.at, name: s.name }))
}

export function getBackupSnapshot(projectId: string, at: string): BackupSnapshot | null {
  return readAll(projectId).find((s) => s.at === at) ?? null
}

export function clearBackupSnapshots(projectId: string): void {
  try {
    localStorage.removeItem(storageKey(projectId))
  } catch {
    /* noop */
  }
}
