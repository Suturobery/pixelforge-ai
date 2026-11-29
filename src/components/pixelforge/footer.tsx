// PixelForge AI — status footer (sticky bottom via parent flex layout)

'use client'

import { useEffect, useRef } from 'react'
import { ArrowDownToLine, Rocket } from 'lucide-react'

import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { notifyInBackground } from '@/lib/pixelforge/desktop-bridge'
import { useEditor, getActiveClip } from '@/lib/pixelforge/store'
import {
  installAppUpdate,
  setUpdateDialogOpen,
  useAppUpdates,
} from '@/lib/pixelforge/updates'
import type { ToolId } from '@/lib/pixelforge/types'

const TOOL_LABEL: Record<ToolId, string> = {
  pencil: 'pencil',
  eraser: 'eraser',
  shade: 'shade',
  fill: 'fill',
  gradient: 'gradient',
  line: 'line',
  rect: 'rect',
  ellipse: 'ellipse',
  vector: 'vector',
  marquee: 'select',
  wand: 'wand',
  eyedropper: 'eyedropper',
  move: 'move',
}

export function Footer() {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const activeFrameIndex = useEditor((s) => s.activeFrameIndex)
  const zoom = useEditor((s) => s.zoom)
  const hover = useEditor((s) => s.hover)
  const tool = useEditor((s) => s.tool)
  const dirty = useEditor((s) => s.dirty)
  const savedAt = useEditor((s) => s.savedAt)
  const { toast } = useToast()
  const { status: update, appVersion } = useAppUpdates()
  const notifiedRef = useRef<{ available?: string; downloaded?: string }>({})

  useEffect(() => {
    if (!update) return
    const tag = update.version ?? 'latest'
    if (update.state === 'available' && notifiedRef.current.available !== tag) {
      notifiedRef.current.available = tag
      toast({
        title: `Update available${update.version ? ` (v${update.version})` : ''}`,
        description: 'Click to see what changed and download when ready.',
        duration: 12_000,
        action: (
          <ToastAction altText="View update details" onClick={() => setUpdateDialogOpen(true)}>
            View update
          </ToastAction>
        ),
      })
    } else if (update.state === 'downloaded' && notifiedRef.current.downloaded !== tag) {
      notifiedRef.current.downloaded = tag
      const label = update.version ? `v${update.version}` : 'New update'
      notifyInBackground('PixelForge AI update ready', `${label} is ready — restart to install.`)
      toast({
        title: `Update ready (${label})`,
        description: 'Restart PixelForge AI to install the latest version.',
        duration: 15_000,
        action: (
          <ToastAction altText="Restart to update" onClick={() => void installAppUpdate()}>
            Restart
          </ToastAction>
        ),
      })
    }
  }, [toast, update])

  // reactive activeClipId read — a plain getState() here missed clip switches
  // (footer kept showing the previous clip until an unrelated re-render)
  const clip = getActiveClip({ project, activeClipId })
  const frameIndex = Math.min(activeFrameIndex, clip.frames.length - 1)

  return (
    <footer className="mt-auto flex h-7 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-zinc-800/80 bg-zinc-950/70 px-3 font-mono text-[10px] text-zinc-400 backdrop-blur-xl">
      <span className="shrink-0 text-teal-400/90">PixelForge AI</span>
      <span aria-hidden className="shrink-0 text-zinc-700">|</span>
      <span className="shrink-0">
        {project.width}×{project.height}
      </span>
      <span aria-hidden className="hidden shrink-0 text-zinc-700 sm:inline">|</span>
      <span className="hidden shrink-0 sm:inline">{Math.round(zoom * 100)}%</span>
      <span aria-hidden className="hidden shrink-0 text-zinc-700 md:inline">|</span>
      <span className="hidden shrink-0 md:inline">{hover ? `x:${hover.x} y:${hover.y}` : '—'}</span>
      <span aria-hidden className="hidden shrink-0 text-zinc-700 md:inline">|</span>
      <span className="hidden shrink-0 md:inline">tool: {TOOL_LABEL[tool]}</span>
      <span aria-hidden className="shrink-0 text-zinc-700">|</span>
      <span className="min-w-0 truncate">
        clip: {clip.name} · frame {frameIndex + 1}/{clip.frames.length} · {clip.fps}fps
      </span>
      <span className="ml-auto shrink-0">
        {dirty ? '● unsaved' : savedAt ? `✓ saved ${new Date(savedAt).toLocaleTimeString()}` : '· new project'}
      </span>
      {update?.state === 'available' && (
        <>
          <span aria-hidden className="shrink-0 text-zinc-700">|</span>
          <button
            type="button"
            onClick={() => setUpdateDialogOpen(true)}
            title="View release notes and download update"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-teal-500/35 bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-medium text-teal-200 transition-colors hover:bg-teal-500/20"
          >
            <ArrowDownToLine className="h-2.5 w-2.5" aria-hidden />
            {update.version ? `v${update.version} available` : 'Update available'}
          </button>
        </>
      )}
      {update?.state === 'downloading' && (
        <>
          <span aria-hidden className="shrink-0 text-zinc-700">|</span>
          <button
            type="button"
            onClick={() => setUpdateDialogOpen(true)}
            title="View update download progress"
            className="shrink-0 text-teal-300/90 hover:text-teal-200"
          >
            ↓ updating {update.progress ?? 0}%
          </button>
        </>
      )}
      {update?.state === 'downloaded' && (
        <>
          <span aria-hidden className="shrink-0 text-zinc-700">|</span>
          <button
            type="button"
            onClick={() => void installAppUpdate()}
            title="Restart PixelForge AI to install the downloaded update"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-teal-500/40 bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-200 transition-colors hover:bg-teal-500/25"
          >
            <Rocket className="h-2.5 w-2.5" aria-hidden />
            {update.version ? `v${update.version} ready` : 'Update ready'} · Restart
          </button>
        </>
      )}
      <span aria-hidden className="hidden shrink-0 text-zinc-700 lg:inline">|</span>
      <span className="hidden shrink-0 lg:inline">v{appVersion} · desktop + MCP + AI</span>
    </footer>
  )
}
