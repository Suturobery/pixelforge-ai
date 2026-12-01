// PixelForge AI — shared desktop software-update store.
// Subscribes once to window.pixelforge.updates so Header, UpdateDialog,
// SoftwareUpdatesCard, and Footer all share one synchronized state.

'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { desktopConfirm, getBridge, isDesktop } from '@/lib/pixelforge/desktop-bridge'
import { useEditor } from '@/lib/pixelforge/store'

export const GITHUB_REPO_URL = 'https://github.com/Suturobery/pixelforge-ai'
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`
export const RELEASE_VERSION = '0.9.10'

export interface AppUpdatesSnapshot {
  status: PfUpdateStatus | null
  appVersion: string
  dialogOpen: boolean
  checking: boolean
  downloadingRequest: boolean
}

const SERVER_SNAPSHOT: AppUpdatesSnapshot = {
  status: null,
  appVersion: RELEASE_VERSION,
  dialogOpen: false,
  checking: false,
  downloadingRequest: false,
}

let state: AppUpdatesSnapshot = { ...SERVER_SNAPSHOT }
const listeners = new Set<() => void>()
let bridgeBound = false

function emit(patch: Partial<AppUpdatesSnapshot>): void {
  state = { ...state, ...patch }
  for (const fn of listeners) fn()
}

function bindBridgeOnce(): void {
  if (bridgeBound || typeof window === 'undefined' || !isDesktop()) return
  const bridge = getBridge()
  if (!bridge) return
  bridgeBound = true

  void bridge.app
    .getInfo()
    .then((info) => {
      if (info?.version) emit({ appVersion: info.version })
    })
    .catch(() => undefined)

  const applyStatus = (next: PfUpdateStatus) => {
    emit({
      status: next,
      checking: next.state === 'checking' ? true : false,
      downloadingRequest: next.state === 'downloading' ? false : state.downloadingRequest && next.state === 'available',
    })
  }

  void bridge.updates.status().then(applyStatus).catch(() => undefined)
  bridge.updates.onStatus(applyStatus)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): AppUpdatesSnapshot {
  return state
}

function getServerSnapshot(): AppUpdatesSnapshot {
  return SERVER_SNAPSHOT
}

export function useAppUpdates(): AppUpdatesSnapshot {
  useEffect(() => {
    bindBridgeOnce()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export function setUpdateDialogOpen(open: boolean): void {
  if (state.dialogOpen === open) return
  emit({ dialogOpen: open })
}

export async function checkForAppUpdates(): Promise<PfUpdateStatus | null> {
  const bridge = getBridge()
  if (!bridge) return null
  bindBridgeOnce()
  emit({ checking: true })
  try {
    const next = await bridge.updates.check()
    emit({ status: next, checking: false })
    return next
  } catch {
    emit({ checking: false })
    return null
  }
}

export async function downloadAppUpdate(): Promise<PfUpdateStatus | null> {
  const bridge = getBridge()
  if (!bridge) return null
  bindBridgeOnce()
  emit({ downloadingRequest: true })
  try {
    const next = await bridge.updates.download()
    emit({ status: next, downloadingRequest: false })
    return next
  } catch {
    emit({ downloadingRequest: false })
    return null
  }
}

export async function installAppUpdate(): Promise<void> {
  const bridge = getBridge()
  if (!bridge) return
  if (useEditor.getState().dirty) {
    const ok = await desktopConfirm(
      'Restart PixelForge AI to install update?',
      'You have unsaved changes. Cancel to save first, or restart now.',
    )
    if (!ok) return
  }
  void bridge.updates.install()
}

export function hasPendingUpdate(status: PfUpdateStatus | null): boolean {
  if (!status) return false
  return status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded'
}
