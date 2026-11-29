// PixelForge AI — "What's New / Update Available" modal.
// Shows the available version, formatted release description, manual Download
// button, live progress bar, and Restart & Install CTA. Never uses
// dangerouslySetInnerHTML.

'use client'

import type { ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowRight,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  Sparkles,
  AlertCircle,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  GITHUB_RELEASES_URL,
  checkForAppUpdates,
  downloadAppUpdate,
  installAppUpdate,
  setUpdateDialogOpen,
  useAppUpdates,
} from '@/lib/pixelforge/updates'

function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/** Safely render inline **bold** and `code` spans as React nodes. */
function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let key = 0
  for (const match of text.matchAll(re)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      tokens.push(text.slice(lastIndex, idx))
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-zinc-100">
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="rounded bg-zinc-800/90 px-1 py-0.5 font-mono text-[10px] text-teal-300"
        >
          {token.slice(1, -1)}
        </code>,
      )
    }
    lastIndex = idx + token.length
  }
  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex))
  }
  return tokens
}

/** Safe structured renderer for plain-text / Markdown release notes. */
function ReleaseNotesBody({ notes, releaseUrl }: { notes?: string; releaseUrl: string }) {
  if (!notes || !notes.trim()) {
    return (
      <div className="space-y-2 py-2 text-xs text-zinc-400">
        <p>Release notes were not included in this update check.</p>
        <a
          href={releaseUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-mono text-[11px] text-teal-400 underline-offset-4 hover:text-teal-300 hover:underline"
        >
          Read the full changelog on GitHub <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    )
  }

  const lines = notes.split('\n')
  const blocks: ReactNode[] = []
  let bulletBuffer: string[] = []
  let key = 0

  const flushBullets = () => {
    if (bulletBuffer.length === 0) return
    const items = bulletBuffer
    bulletBuffer = []
    blocks.push(
      <ul key={key++} className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-zinc-300">
        {items.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>,
    )
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushBullets()
      continue
    }
    if (/^#{1,3}\s+/.test(line)) {
      flushBullets()
      const heading = line.replace(/^#{1,3}\s+/, '')
      blocks.push(
        <h4
          key={key++}
          className="pt-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-teal-300 first:pt-0"
        >
          {renderInline(heading)}
        </h4>,
      )
      continue
    }
    if (/^[-*•]\s+/.test(line)) {
      bulletBuffer.push(line.replace(/^[-*•]\s+/, ''))
      continue
    }
    flushBullets()
    blocks.push(
      <p key={key++} className="text-xs leading-relaxed text-zinc-300">
        {renderInline(line)}
      </p>,
    )
  }
  flushBullets()

  return <div className="space-y-2">{blocks}</div>
}

export function UpdateDialog() {
  const { status, appVersion, dialogOpen, checking, downloadingRequest } = useAppUpdates()

  const state = status?.state ?? 'idle'
  const newVersion = status?.version
  const progress = Math.max(0, Math.min(100, status?.progress ?? 0))
  const releaseUrl = status?.releaseUrl ?? GITHUB_RELEASES_URL
  const formattedDate = formatReleaseDate(status?.releaseDate)
  const isDownloading = state === 'downloading' || downloadingRequest
  const isDownloaded = state === 'downloaded'
  const isAvailable = state === 'available'
  const isError = state === 'error'

  const title = isDownloaded
    ? 'Update Ready to Install'
    : isDownloading
      ? 'Downloading Update…'
      : isAvailable
        ? 'New Update Available'
        : 'Software Updates'

  return (
    <Dialog open={dialogOpen} onOpenChange={setUpdateDialogOpen}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] flex-col gap-3 overflow-hidden border-zinc-800 bg-zinc-950 p-4 text-zinc-100 sm:max-w-lg">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2 font-mono text-sm text-zinc-100">
            <span className="flex h-6 w-6 items-center justify-center rounded-md border border-teal-500/30 bg-teal-500/15 text-teal-300">
              {isDownloaded ? (
                <Rocket className="h-3.5 w-3.5" />
              ) : isDownloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
            </span>
            {title}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-1.5 pt-1 font-mono text-[11px] text-zinc-400">
            <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
              v{appVersion}
            </span>
            {newVersion && (
              <>
                <ArrowRight className="h-3 w-3 text-zinc-500" aria-hidden />
                <span className="rounded border border-teal-500/40 bg-teal-500/15 px-1.5 py-0.5 font-semibold text-teal-200">
                  v{newVersion}
                </span>
              </>
            )}
            {formattedDate && (
              <span className="ml-auto text-[10px] text-zinc-500">Released {formattedDate}</span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Release description / What's new */}
        <div className="pixelforge-scroll min-h-0 flex-1 overflow-y-auto rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-3">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
            What&apos;s new in {newVersion ? `v${newVersion}` : 'this update'}
          </p>
          <ReleaseNotesBody notes={status?.releaseNotes} releaseUrl={releaseUrl} />
        </div>

        {/* Live download progress */}
        {isDownloading && (
          <div className="shrink-0 space-y-1.5 rounded-lg border border-teal-500/30 bg-teal-500/5 p-2.5">
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-teal-200">Downloading installer…</span>
              <span className="text-teal-300">{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-teal-500 transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Error banner */}
        {isError && (
          <div className="flex shrink-0 items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <p className="font-mono text-[11px] leading-snug">{status?.info ?? 'Update failed.'}</p>
          </div>
        )}

        <DialogFooter className="shrink-0 flex-row items-center justify-between gap-2 border-t border-zinc-800/80 pt-3 sm:justify-between">
          <a
            href={releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400 transition-colors hover:text-zinc-200"
          >
            View on GitHub <ExternalLink className="h-3 w-3" />
          </a>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-3 font-mono text-xs text-zinc-400 hover:text-zinc-200"
              onClick={() => setUpdateDialogOpen(false)}
            >
              Later
            </Button>

            {isDownloaded ? (
              <Button
                size="sm"
                className="h-8 bg-teal-600 px-3 font-mono text-xs text-white hover:bg-teal-500"
                onClick={() => void installAppUpdate()}
              >
                <Rocket className="mr-1.5 h-3.5 w-3.5" />
                Restart &amp; Install
              </Button>
            ) : isDownloading ? (
              <Button
                size="sm"
                disabled
                className="h-8 bg-teal-600/70 px-3 font-mono text-xs text-white"
              >
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Downloading {progress}%
              </Button>
            ) : isAvailable || (isError && Boolean(newVersion)) ? (
              <Button
                size="sm"
                className="h-8 bg-teal-600 px-3 font-mono text-xs text-white hover:bg-teal-500"
                onClick={() => void downloadAppUpdate()}
              >
                <ArrowDownToLine className="mr-1.5 h-3.5 w-3.5" />
                Download Update
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-8 border-zinc-700 px-3 font-mono text-xs text-zinc-200"
                disabled={checking || state === 'checking'}
                onClick={() => void checkForAppUpdates()}
              >
                {checking || state === 'checking' ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                Check again
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
