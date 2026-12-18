// PixelForge AI — Phase 3: Clips Contact Sheet
//
// Displays every clip in the project side-by-side at an identical pixel scale
// with synchronized live playback, shared ground-line baseline, trimmed height
// & ground-margin drift badges, per-clip palette swatches, and 1-click PNG export.

'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildPlaybackCycle,
  composeClipsContactSheet,
  encodePng,
  frameAtPosition,
  measureClipContactMetrics,
  type Clip,
  type Project,
} from '@pixelforge/core'
import { useEditor } from '@/lib/pixelforge/store'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/hooks/use-toast'
import {
  Play,
  Pause,
  Download,
  Ruler,
  SquareDashed,
  AlertTriangle,
  CheckCircle2,
  LayoutGrid,
  Folder,
  Search,
} from 'lucide-react'
import { groupClips, listClipGroups, resolveClipGroup } from '@/lib/pixelforge/clip-groups'

type SheetBg = 'checker' | 'dark' | 'light'

const ClipSheetCard = memo(function ClipSheetCard({
  project,
  clip,
  frameIndex,
  scale,
  bg,
  showGroundLine,
  showBounds,
  refBottomMargin,
  refHeight,
  isActive,
  renderTick,
  onSelectClip,
}: {
  project: Project
  clip: Clip
  frameIndex: number
  scale: number
  bg: SheetBg
  showGroundLine: boolean
  showBounds: boolean
  refBottomMargin: number | null
  refHeight: number | null
  isActive: boolean
  renderTick: number
  onSelectClip: (clipId: string) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const w = project.width
  const h = project.height

  const { metrics, buffer } = useMemo(() => {
    void renderTick
    return measureClipContactMetrics(project, clip, frameIndex)
  }, [project, clip, frameIndex, renderTick])

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    if (cv.width !== w || cv.height !== h) {
      cv.width = w
      cv.height = h
    }
    ctx.clearRect(0, 0, w, h)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), w, h), 0, 0)
  }, [buffer, w, h])

  const heightDelta =
    refHeight !== null && metrics.bounds !== null ? metrics.spriteHeight - refHeight : null
  const groundDelta =
    refBottomMargin !== null && metrics.bounds !== null
      ? metrics.bottomMargin - refBottomMargin
      : null
  const hasGroundDrift = groundDelta !== null && Math.abs(groundDelta) >= 2
  const hasPaletteIssue = metrics.outOfPaletteColors > 0

  const stageClass =
    bg === 'checker'
      ? 'pixelforge-checker'
      : bg === 'light'
        ? 'bg-zinc-200'
        : 'bg-zinc-950'

  const displayW = w * scale
  const displayH = h * scale
  const stageHeight = Math.max(168, displayH + 32)

  return (
    <button
      type="button"
      onClick={() => onSelectClip(clip.id)}
      className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-colors ${
        isActive
          ? 'border-teal-400/80 bg-zinc-900/90 ring-1 ring-teal-400/40'
          : 'border-zinc-800 bg-zinc-900/60 hover:border-zinc-600'
      }`}
    >
      {/* Header row — fixed height so animating frame numbers never shift layout */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 px-3">
        <div className="min-w-0">
          <div className="truncate font-mono text-xs font-semibold text-zinc-100">
            {clip.name}
          </div>
          <div className="font-mono text-[10px] tabular-nums text-zinc-500">
            f{metrics.frameIndex + 1}/{clip.frames.length} · {clip.fps}fps
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasPaletteIssue ? (
            <span
              title={`${metrics.outOfPaletteColors} color(s) outside active palette`}
              className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-amber-300"
            >
              <AlertTriangle className="h-3 w-3" />+{metrics.outOfPaletteColors}
            </span>
          ) : (
            <span
              title="100% locked to project palette"
              className="inline-flex items-center rounded bg-emerald-500/10 p-1 text-emerald-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
      </div>

      {/* Scaled Pixel Viewport — locked exact height so animated frames NEVER bounce/resize */}
      <div
        className={`relative flex w-full shrink-0 items-center justify-center overflow-auto p-4 ${stageClass}`}
        style={{ height: stageHeight }}
      >
        <div
          className="relative shrink-0"
          style={{ width: displayW, height: displayH }}
        >
          <canvas
            ref={canvasRef}
            width={w}
            height={h}
            style={{ width: displayW, height: displayH, imageRendering: 'pixelated' }}
            className="block"
          />
          {/* Shared reference ground-line baseline */}
          {showGroundLine && refBottomMargin !== null && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-[-10px] border-t border-dashed border-teal-400/85"
              style={{ top: `${((h - refBottomMargin) / h) * 100}%` }}
            />
          )}
          {/* Trimmed sprite bounding box */}
          {showBounds && metrics.bounds && (
            <div
              aria-hidden
              className="pointer-events-none absolute border border-amber-400/85"
              style={{
                left: `${(metrics.bounds.x / w) * 100}%`,
                top: `${(metrics.bounds.y / h) * 100}%`,
                width: `${(metrics.bounds.w / w) * 100}%`,
                height: `${(metrics.bounds.h / h) * 100}%`,
              }}
            />
          )}
        </div>
      </div>

      {/* Proportions + Palette Swatches Footer — strict fixed single-line heights (zero jitter!) */}
      <div className="flex h-[54px] shrink-0 flex-col justify-center gap-1.5 border-t border-zinc-800/80 bg-zinc-950/75 px-3">
        <div className="flex h-4 items-center justify-between gap-2 overflow-hidden whitespace-nowrap font-mono text-[10px] tabular-nums">
          <span className="truncate text-zinc-300">
            {metrics.bounds ? `${metrics.spriteWidth}×${metrics.spriteHeight}px` : 'empty'}
            {heightDelta !== null && heightDelta !== 0 && (
              <span className="ml-1 text-zinc-500">
                ({heightDelta > 0 ? `+${heightDelta}` : heightDelta}h)
              </span>
            )}
          </span>
          <span className={`shrink-0 ${hasGroundDrift ? 'text-amber-300' : 'text-zinc-400'}`}>
            base {metrics.bottomMargin}px
            {hasGroundDrift && groundDelta !== null
              ? ` (${groundDelta > 0 ? `+${groundDelta}` : groundDelta})`
              : ''}
          </span>
        </div>

        {/* Single-row non-wrapping swatch bar */}
        <div className="flex h-3.5 items-center gap-1.5 overflow-hidden">
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
            {metrics.topColors.length === 0 ? (
              <span className="font-mono text-[9px] text-zinc-600">no colors</span>
            ) : (
              metrics.topColors.map((hex) => (
                <span
                  key={hex}
                  title={hex}
                  className="h-3 w-3 shrink-0 rounded-[2px] border border-black/40"
                  style={{ backgroundColor: hex }}
                />
              ))
            )}
          </div>
          <span className="shrink-0 font-mono text-[9px] tabular-nums text-zinc-500">
            {metrics.uniqueColors}c
          </span>
        </div>
      </div>
    </button>
  )
})

interface ClipCycleEntry {
  id: string
  frameCount: number
  cycle: ReturnType<typeof buildPlaybackCycle> | null
}

function computeFrameByClip(cycles: ClipCycleEntry[], elapsedMs: number): Record<string, number> {
  const map: Record<string, number> = {}
  for (const item of cycles) {
    if (!item.cycle || item.frameCount <= 1) {
      map[item.id] = 0
    } else {
      const total = Math.max(1, item.cycle.totalMs)
      map[item.id] = frameAtPosition(item.cycle, elapsedMs % total).frame
    }
  }
  return map
}

function computeReferenceMetrics(project: Project, renderTick: number) {
  void renderTick
  const anchor = project.settings.styleProfile?.anchor ?? null
  if (anchor) {
    return { bottomMargin: anchor.bottomMargin, height: anchor.spriteHeight, label: `Anchor: ${anchor.label}` }
  }
  for (const c of project.clips) {
    const { metrics } = measureClipContactMetrics(project, c, 0)
    if (metrics.bounds) {
      return { bottomMargin: metrics.bottomMargin, height: metrics.spriteHeight, label: `Ref: ${c.name}` }
    }
  }
  return { bottomMargin: null, height: null, label: 'No sprites yet' }
}

export function ClipsContactSheetDialog() {
  const open = useEditor((s) => s.contactSheetOpen)
  const setOpen = useEditor((s) => s.setContactSheetOpen)
  if (!open) return null
  return <ClipsContactSheetBody open={open} onOpenChange={setOpen} />
}

function ClipsContactSheetBody({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const selectClip = useEditor((s) => s.selectClip)
  const renderTick = useEditor((s) => s.renderTick)
  const { toast } = useToast()

  // Recompute a generous default zoom (~160px sprite display) whenever canvas size changes
  const defaultScale = Math.max(1, Math.min(8, Math.floor(176 / Math.max(project.width, project.height)) || 1))
  const [userScale, setUserScale] = useState<{ key: string; value: number } | null>(null)
  const sizeKey = `${project.width}x${project.height}`
  const scale = userScale && userScale.key === sizeKey ? userScale.value : defaultScale
  const setScale = (value: number) => setUserScale({ key: sizeKey, value })
  const [bg, setBg] = useState<SheetBg>('checker')
  const [showGroundLine, setShowGroundLine] = useState(true)
  const [showBounds, setShowBounds] = useState(false)
  const [groupFilter, setGroupFilter] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [renderLimit, setRenderLimit] = useState(60)
  const groupedBuckets = useMemo(() => groupClips(project.clips), [project.clips])
  const hasAnyGroup = useMemo(() => listClipGroups(project.clips).length > 0, [project.clips])
  const effectiveGroupFilter =
    groupFilter !== null && groupedBuckets.some((b) => b.group === groupFilter) ? groupFilter : null
  const visibleClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return project.clips.filter((c) => {
      if (effectiveGroupFilter !== null && resolveClipGroup(c) !== effectiveGroupFilter) return false
      if (!q) return true
      return c.name.toLowerCase().includes(q) || resolveClipGroup(c).toLowerCase().includes(q)
    })
  }, [project.clips, effectiveGroupFilter, searchQuery])
  const pagedClips = useMemo(() => visibleClips.slice(0, renderLimit), [visibleClips, renderLimit])
  const [playing, setPlaying] = useState(true)

  const cyclesByClip = useMemo<ClipCycleEntry[]>(
    () =>
      project.clips.map((c) => ({
        id: c.id,
        frameCount: c.frames.length,
        cycle: c.frames.length > 1 ? buildPlaybackCycle(c) : null,
      })),
    [project.clips],
  )

  const elapsedMsRef = useRef(0)
  const [frameByClip, setFrameByClip] = useState<Record<string, number>>(() =>
    computeFrameByClip(cyclesByClip, 0),
  )

  // Synchronized animation clock across all clips while dialog is open.
  // Pauses when the tab is hidden and only triggers a React update when at
  // least one clip actually advances to a new frame index.
  useEffect(() => {
    if (!playing) return
    if (!cyclesByClip.some((c) => c.cycle !== null)) return
    let raf = 0
    let last = performance.now()
    const step = (now: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        last = now
      } else {
        const dt = Math.max(0, Math.min(100, now - last))
        last = now
        elapsedMsRef.current += dt
        const next = computeFrameByClip(cyclesByClip, elapsedMsRef.current)
        setFrameByClip((prev) => {
          for (const item of cyclesByClip) {
            if (prev[item.id] !== next[item.id]) return next
          }
          return prev
        })
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, cyclesByClip])

  const clampedFrameByClip = useMemo(() => {
    const map: Record<string, number> = {}
    for (const c of project.clips) {
      map[c.id] = Math.min(frameByClip[c.id] ?? 0, Math.max(0, c.frames.length - 1))
    }
    return map
  }, [project.clips, frameByClip])

  // Reference ground line & sprite height (pinned Hero Style Anchor > first non-empty clip)
  const reference = useMemo(() => computeReferenceMetrics(project, renderTick), [project, renderTick])

  const handleSelectClip = useCallback(
    (clipId: string) => {
      selectClip(clipId)
      onOpenChange(false)
    },
    [selectClip, onOpenChange],
  )

  const handleExportPng = async () => {
    try {
      const composed = composeClipsContactSheet(project, {
        scale,
        columns: Math.min(4, Math.max(1, project.clips.length)),
        showGroundLine,
        showBounds,
        frameByClip: clampedFrameByClip,
        background: bg,
      })
      const png = await encodePng(composed.width, composed.height, composed.buffer)
      const blob = new Blob([new Uint8Array(png)], { type: 'image/png' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${project.name || 'pixelforge'}-contact-sheet.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast({
        title: 'Exported Clips Contact Sheet',
        description: `${project.clips.length} clips · ${composed.width}×${composed.height}px PNG downloaded.`,
      })
    } catch (err) {
      toast({ title: 'Contact sheet export failed', description: String(err), variant: 'destructive' })
    }
  }

  const cardMinWidth = Math.max(240, project.width * scale + 48)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[86vh] w-[94vw] max-w-[94vw] flex-col gap-3 border-zinc-800 bg-zinc-950 p-4 text-zinc-100 sm:max-w-6xl">
        <DialogHeader className="shrink-0 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 font-mono text-sm">
              <LayoutGrid className="h-4 w-4 text-teal-400" />
              Clips Contact Sheet
              <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-normal text-zinc-400">
                {project.clips.length} clip{project.clips.length === 1 ? '' : 's'} · {project.width}×{project.height}px
              </span>
            </DialogTitle>
            <span className="font-mono text-[10px] text-teal-300/90">
              {reference.label}
              {reference.height !== null ? ` (${reference.height}px h · ${reference.bottomMargin}px base)` : ''}
            </span>
          </div>
        </DialogHeader>

        {/* Controls Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/60 px-2.5 py-1.5">
          <Button
            type="button"
            variant={playing ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setPlaying((v) => !v)}
            className={`h-7 px-2.5 font-mono text-[10px] ${
              playing ? 'bg-teal-500/15 text-teal-300 ring-1 ring-teal-500/40' : 'text-zinc-300'
            }`}
          >
            {playing ? <Pause className="mr-1.5 h-3 w-3" /> : <Play className="mr-1.5 h-3 w-3" />}
            {playing ? 'Playing' : 'Paused'}
          </Button>

          <div className="flex overflow-hidden rounded border border-zinc-800 bg-zinc-950">
            {[1, 2, 3, 4, 6, 8].map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setScale(z)}
                className={`px-2 py-1 font-mono text-[10px] transition ${
                  scale === z ? 'bg-teal-500/20 text-teal-300' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {z}×
              </button>
            ))}
          </div>

          <div className="flex overflow-hidden rounded border border-zinc-800 bg-zinc-950">
            {(['checker', 'dark', 'light'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setBg(mode)}
                className={`px-2 py-1 font-mono text-[10px] capitalize transition ${
                  bg === mode ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowGroundLine((v) => !v)}
            className={`h-7 px-2 font-mono text-[10px] ${
              showGroundLine ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-400'
            }`}
          >
            <Ruler className="mr-1 h-3 w-3" />
            Ground Line
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowBounds((v) => !v)}
            className={`h-7 px-2 font-mono text-[10px] ${
              showBounds ? 'bg-amber-500/15 text-amber-300' : 'text-zinc-400'
            }`}
          >
            <SquareDashed className="mr-1 h-3 w-3" />
            Bounds
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExportPng()}
            className="ml-auto h-7 border-zinc-700 bg-zinc-950 px-2.5 font-mono text-[10px] text-zinc-200 hover:border-teal-500/60"
          >
            <Download className="mr-1.5 h-3 w-3 text-teal-400" />
            Export PNG
          </Button>
        </div>

        {/* Search + Group Filter Bar (keeps 300–1,000+ clip sheets fast & easy to navigate) */}
        {(hasAnyGroup || project.clips.length > 12) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-0.5">
            {project.clips.length > 12 && (
              <div className="relative w-48 shrink-0">
                <Search className="pointer-events-none absolute top-1.5 left-2 h-3.5 w-3.5 text-zinc-500" />
                <Input
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value)
                    setRenderLimit(60)
                  }}
                  placeholder={`Search ${project.clips.length} clips…`}
                  aria-label="Search clips in contact sheet"
                  className="h-6 border-zinc-800 bg-zinc-900 pl-7 font-mono text-[10px] text-zinc-100 placeholder:text-zinc-500"
                />
              </div>
            )}
            {hasAnyGroup && (
              <>
                <Folder className="h-3.5 w-3.5 text-teal-400/80" aria-hidden />
                <button
                  type="button"
                  onClick={() => {
                    setGroupFilter(null)
                    setRenderLimit(60)
                  }}
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                    effectiveGroupFilter === null
                      ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  All ({project.clips.length})
                </button>
                {groupedBuckets.map((b) => (
                  <button
                    key={b.group || '__ungrouped__'}
                    type="button"
                    onClick={() => {
                      setGroupFilter(b.group)
                      setRenderLimit(60)
                    }}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                      effectiveGroupFilter === b.group
                        ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                        : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {b.label} ({b.clips.length})
                  </button>
                ))}
              </>
            )}
          </div>
        )}

        {/* Clips Comparison Grid — adaptive card min-width + windowed pagination so 500+ clips stay instant */}
        <div className="pixelforge-scroll min-h-0 flex-1 overflow-y-auto pr-1">
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardMinWidth}px), 1fr))` }}
          >
            {pagedClips.map((c) => (
              <ClipSheetCard
                key={c.id}
                project={project}
                clip={c}
                frameIndex={clampedFrameByClip[c.id] ?? 0}
                scale={scale}
                bg={bg}
                showGroundLine={showGroundLine}
                showBounds={showBounds}
                refBottomMargin={reference.bottomMargin}
                refHeight={reference.height}
                isActive={c.id === activeClipId}
                renderTick={renderTick}
                onSelectClip={handleSelectClip}
              />
            ))}
          </div>
          {visibleClips.length > renderLimit && (
            <div className="mt-3 flex justify-center pb-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenderLimit((n) => n + 60)}
                className="h-7 border-zinc-800 bg-zinc-900 font-mono text-[10px] text-teal-300 hover:border-teal-500/50"
              >
                Load 60 more ({visibleClips.length - renderLimit} remaining of {visibleClips.length})
              </Button>
            </div>
          )}
        </div>

        <p className="shrink-0 font-mono text-[9px] text-zinc-500">
          Click any clip card to jump straight to it · Teal dashed line marks the shared baseline so feet &amp; proportions match across clips.
        </p>
      </DialogContent>
    </Dialog>
  )
}
