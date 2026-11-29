// PixelForge AI — software updates card (Settings → General, General tab).
// Desktop-only surface: reads the guarded UpdateService through the shared
// updates store. Web renders nothing (updates are a desktop concern).

'use client'

import { isDesktop } from '@/lib/pixelforge/desktop-bridge'
import {
  checkForAppUpdates,
  installAppUpdate,
  setUpdateDialogOpen,
  useAppUpdates,
} from '@/lib/pixelforge/updates'
import { Button } from '@/components/ui/button'
import { ArrowDownToLine, Loader2, RefreshCw, Rocket } from 'lucide-react'

export function SoftwareUpdatesCard() {
  const { status: view, checking, downloadingRequest } = useAppUpdates()
  const desktop = typeof window !== 'undefined' && isDesktop()

  if (!desktop) return null

  const isChecking = checking || view?.state === 'checking'
  const isAvailable = view?.state === 'available'
  const isDownloading = view?.state === 'downloading' || downloadingRequest
  const canInstall = view?.state === 'downloaded'

  const stateLine = isDownloading
    ? `Downloading… ${view?.progress ?? 0}%`
    : isAvailable
      ? `Update ${view?.version ? `v${view.version} ` : ''}available — manual download ready`
      : view?.info ?? view?.state ?? 'Ready to check for updates'

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs text-zinc-100">Software updates</p>
          <p className="font-mono text-[10px] leading-tight text-zinc-400">{stateLine}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canInstall ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-zinc-800 px-2 font-mono text-[10px] text-zinc-200"
                onClick={() => setUpdateDialogOpen(true)}
              >
                What&apos;s new
              </Button>
              <Button
                size="sm"
                className="h-7 bg-teal-600 text-white hover:bg-teal-500"
                onClick={() => void installAppUpdate()}
              >
                <Rocket className="mr-1 h-3.5 w-3.5" /> Restart to update
              </Button>
            </>
          ) : isAvailable ? (
            <Button
              size="sm"
              className="h-7 bg-teal-600 px-2.5 font-mono text-[10px] text-white hover:bg-teal-500"
              onClick={() => setUpdateDialogOpen(true)}
            >
              <ArrowDownToLine className="mr-1 h-3.5 w-3.5" /> View &amp; download
            </Button>
          ) : isDownloading ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-teal-500/40 px-2.5 font-mono text-[10px] text-teal-200"
              onClick={() => setUpdateDialogOpen(true)}
            >
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              Downloading {view?.progress ?? 0}%
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-zinc-800 px-2.5 font-mono text-[10px] text-zinc-200"
              onClick={() => void checkForAppUpdates()}
              disabled={isChecking}
            >
              {isChecking ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              Check for updates
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
