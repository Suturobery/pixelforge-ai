// PixelForge AI — 1-Click Speedpaint Timelapse Preview & Export Dialog (v0.9.0).
//
// Lets artists scrub/play their recorded painting & AI Co-Pilot session and export
// crisp nearest-neighbor GIF or WebM speedpaint videos ready for TikTok, Shorts,
// Reddit, and Discord in one click.

'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { slugify } from '@pixelforge/core'
import { useEditor } from '@/lib/pixelforge/store'
import {
  captureTimelapseKeyframe,
  clearTimelapseFrames,
  encodeTimelapseGif,
  encodeTimelapseWebm,
  getTimelapseSnapshot,
  resolveTimelapseOutputSize,
  setTimelapseRecording,
  subscribeTimelapse,
} from '@/lib/pixelforge/timelapse'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react'

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function TimelapseDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  if (!open) return null
  return <TimelapseDialogBody open={open} onOpenChange={onOpenChange} />
}

function TimelapseDialogBody({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { toast } = useToast()
  const projectName = useEditor((s) => s.project.name)
  const snap = useSyncExternalStore(subscribeTimelapse, getTimelapseSnapshot, getTimelapseSnapshot)
  const frames = snap.frames

  const [format, setFormat] = useState<'gif' | 'webm'>('gif')
  const [scale, setScale] = useState<number>(8)
  const [fps, setFps] = useState<number>(8)
  const [endHoldMs, setEndHoldMs] = useState<number>(1500)
  const [bg, setBg] = useState<string>('#090b0f')
  const [smoothSweep, setSmoothSweep] = useState<boolean>(true)
  const [showBadge, setShowBadge] = useState<boolean>(true)
  const [playing, setPlaying] = useState<boolean>(true)
  const [cursor, setCursor] = useState<number>(0)
  const [exporting, setExporting] = useState<boolean>(false)
  const [progress, setProgress] = useState<number>(0)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const offscreenRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; w: number; h: number } | null>(null)
  const safeCursor = frames.length > 0 ? Math.min(cursor, frames.length - 1) : 0
  const currentFrame = frames[safeCursor] ?? null

  const dims = useMemo(
    () => (frames.length > 0 ? resolveTimelapseOutputSize(frames, scale) : null),
    [frames, scale],
  )

  // Live preview playback loop while dialog is open
  useEffect(() => {
    if (!open || !playing || frames.length <= 1) return
    const isLast = safeCursor === frames.length - 1
    const delay = isLast ? Math.max(120, Math.round(1000 / fps) + Math.min(1200, endHoldMs)) : Math.max(40, Math.round(1000 / fps))
    const timer = setTimeout(() => {
      setCursor((c) => (c + 1 >= frames.length ? 0 : c + 1))
    }, delay)
    return () => clearTimeout(timer)
  }, [open, playing, frames.length, safeCursor, fps, endHoldMs])

  // Paint active keyframe onto preview canvas (reusing cached offscreen canvas)
  useEffect(() => {
    if (!open) return
    const cv = canvasRef.current
    if (!cv || !currentFrame) return
    if (cv.width !== currentFrame.width || cv.height !== currentFrame.height) {
      cv.width = currentFrame.width
      cv.height = currentFrame.height
    }
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, cv.width, cv.height)
    let off = offscreenRef.current
    if (!off || off.w !== currentFrame.width || off.h !== currentFrame.height) {
      const tmp = document.createElement('canvas')
      tmp.width = currentFrame.width
      tmp.height = currentFrame.height
      const tctx = tmp.getContext('2d')
      if (!tctx) return
      off = { canvas: tmp, ctx: tctx, w: currentFrame.width, h: currentFrame.height }
      offscreenRef.current = off
    }
    const imgData = off.ctx.createImageData(currentFrame.width, currentFrame.height)
    imgData.data.set(currentFrame.rgba)
    off.ctx.putImageData(imgData, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(off.canvas, 0, 0)
  }, [open, currentFrame, bg])

  const handleExport = async () => {
    if (frames.length === 0 || exporting) return
    setExporting(true)
    setProgress(0)
    const stem = `${slugify(projectName) || 'pixelforge'}_timelapse`
    try {
      if (format === 'gif') {
        const res = await encodeTimelapseGif(frames, {
          scale,
          fps,
          endHoldMs,
          bg,
          smoothSweep,
          onProgress: setProgress,
        })
        const blob = new Blob([res.bytes as BlobPart], { type: 'image/gif' })
        triggerBrowserDownload(blob, `${stem}.gif`)
        toast({
          title: 'Timelapse GIF exported!',
          description: `${stem}.gif (${res.width}×${res.height}px · ${res.frameCount} frames)`,
        })
      } else {
        const res = await encodeTimelapseWebm(frames, {
          scale,
          fps,
          endHoldMs,
          bg,
          smoothSweep,
          showBadge,
          onProgress: setProgress,
        })
        triggerBrowserDownload(res.blob, `${stem}.webm`)
        toast({
          title: 'Timelapse WebM video exported!',
          description: `${stem}.webm (${res.width}×${res.height}px · ${res.frameCount} frames)`,
        })
      }
    } catch (err) {
      toast({
        title: 'Timelapse export failed',
        description: err instanceof Error ? err.message : 'Unexpected export error',
        variant: 'destructive',
      })
    } finally {
      setExporting(false)
      setProgress(0)
    }
  }

  const estimatedSeconds = useMemo(() => {
    if (frames.length === 0) return 0
    const baseSec = frames.length / Math.max(1, fps)
    return baseSec + endHoldMs / 1000
  }, [frames.length, fps, endHoldMs])

  const handleCaptureSnapshot = () => {
    const ok = captureTimelapseKeyframe('Manual snapshot', 'ui', true)
    if (ok) {
      setPlaying(false)
      setCursor(getTimelapseSnapshot().frames.length - 1)
      toast({ title: 'Frame captured', description: 'Added current canvas state to the timelapse.' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-2rem)] overflow-y-auto border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <Film className="h-4 w-4 text-teal-400" />
            Speedpaint Timelapse Export
            <span className="rounded-full border border-teal-500/40 bg-teal-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-300">
              {frames.length} {frames.length === 1 ? 'step' : 'steps'}
            </span>
            {frames.length > 0 && (
              <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                ~{estimatedSeconds.toFixed(1)}s
              </span>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            Every manual stroke and AI edit is recorded automatically. Scrub your session below and export a crisp nearest-neighbor GIF or WebM video.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 md:grid-cols-[minmax(0,1.45fr)_minmax(270px,1fr)]">
          {/* Preview stage */}
          <div className="flex flex-col gap-3">
            <div
              className="relative flex min-h-[320px] w-full items-center justify-center overflow-hidden rounded-xl border border-zinc-800 sm:min-h-[440px]"
              style={{ backgroundColor: bg }}
            >
              {currentFrame ? (
                <>
                  <canvas
                    ref={canvasRef}
                    className="max-h-[440px] h-full w-full object-contain p-3"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-md border border-zinc-800/80 bg-zinc-950/85 px-2.5 py-1 font-mono text-[11px] text-zinc-200 backdrop-blur">
                    {currentFrame.origin === 'mcp' && <Sparkles className="h-3 w-3 text-teal-400" />}
                    <span className="font-semibold text-teal-300">
                      {safeCursor + 1}/{frames.length}
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span className="max-w-[200px] truncate text-zinc-300">{currentFrame.label}</span>
                  </div>
                  <div className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-md border border-zinc-800/80 bg-zinc-950/80 px-2 py-0.5 font-mono text-[10px] text-zinc-400 backdrop-blur">
                    {currentFrame.width}×{currentFrame.height}px canvas
                  </div>
                </>
              ) : (
                <div className="max-w-sm space-y-2 px-6 text-center">
                  <p className="font-mono text-xs font-medium text-zinc-200">No steps recorded yet</p>
                  <p className="font-mono text-[11px] leading-relaxed text-zinc-400">
                    1. Draw on the canvas or let your IDE agent edit your sprite.<br />
                    2. Each stroke or AI edit saves a keyframe automatically.<br />
                    3. Come back here to preview and export GIF or WebM.
                  </p>
                </div>
              )}
            </div>

            {frames.length === 1 && (
              <p className="rounded-md border border-zinc-800/80 bg-zinc-900/50 px-3 py-1.5 font-mono text-[10px] text-zinc-400">
                Tip: Draw a few strokes or run an AI edit to build a multi-step speedpaint — right now only the starting frame is captured.
              </p>
            )}

            {/* Scrubber & transport */}
            <div className="flex items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 shrink-0 border-zinc-800 bg-zinc-950 text-zinc-200"
                onClick={() => setPlaying((p) => !p)}
                disabled={frames.length <= 1}
                aria-label={playing ? 'Pause timelapse preview' : 'Play timelapse preview'}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-zinc-400 hover:text-zinc-100"
                onClick={() => {
                  setPlaying(false)
                  setCursor((c) => Math.max(0, c - 1))
                }}
                disabled={frames.length <= 1 || safeCursor === 0}
                aria-label="Previous step"
                title="Previous step"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Slider
                value={[safeCursor]}
                min={0}
                max={Math.max(0, frames.length - 1)}
                step={1}
                disabled={frames.length <= 1}
                onValueChange={([v]) => {
                  setPlaying(false)
                  setCursor(v ?? 0)
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-zinc-400 hover:text-zinc-100"
                onClick={() => {
                  setPlaying(false)
                  setCursor((c) => Math.min(frames.length - 1, c + 1))
                }}
                disabled={frames.length <= 1 || safeCursor >= frames.length - 1}
                aria-label="Next step"
                title="Next step"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 gap-1 border-zinc-800 bg-zinc-950 px-2.5 font-mono text-[10px] text-zinc-200 hover:text-teal-300"
                onClick={handleCaptureSnapshot}
                disabled={exporting}
                title="Capture current canvas as a timelapse keyframe"
              >
                <Camera className="h-3.5 w-3.5" />
                Snap
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-zinc-400 hover:text-rose-300"
                onClick={() => {
                  clearTimelapseFrames()
                  setCursor(0)
                }}
                disabled={frames.length === 0 || exporting}
                title="Clear recorded timelapse history"
                aria-label="Clear recorded timelapse history"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Export settings */}
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-800/80 bg-zinc-900/35 p-4">
            <div className="space-y-3.5">
              {/* Recording switch */}
              <div className="flex items-center justify-between rounded-md border border-zinc-800/80 bg-zinc-900/70 px-3 py-2">
                <div>
                  <Label className="text-xs text-zinc-200">Auto-Record Session</Label>
                  <p className="font-mono text-[10px] text-zinc-500">Captures manual + AI strokes</p>
                </div>
                <Switch
                  checked={snap.recording}
                  onCheckedChange={setTimelapseRecording}
                  aria-label="Toggle timelapse auto-recording"
                />
              </div>

              {/* Format picker */}
              <div className="space-y-1.5">
                <Label className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Format</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormat('gif')}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-md border font-mono text-[11px] transition-colors ${
                      format === 'gif'
                        ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Film className="h-3.5 w-3.5" />
                    GIF
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('webm')}
                    className={`flex h-9 items-center justify-center gap-1.5 rounded-md border font-mono text-[11px] transition-colors ${
                      format === 'webm'
                        ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Video className="h-3.5 w-3.5" />
                    WebM Video
                  </button>
                </div>
              </div>

              {/* Scale */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Pixel Scale</Label>
                  {dims && (
                    <span className="font-mono text-[10px] text-teal-300">
                      {dims.outW}×{dims.outH}px ({dims.scale}×)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[4, 8, 12, 16, 24, 32].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScale(s)}
                      className={`h-8 rounded border font-mono text-[11px] transition-colors ${
                        scale === s
                          ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
                <p className="font-mono text-[9px] text-zinc-500">Auto-clamped to 1024px max so exports stay crisp and fast.</p>
              </div>

              {/* Speed (FPS) & End Hold */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Speed</Label>
                  <span className="font-mono text-[10px] text-zinc-300">{fps} FPS</span>
                </div>
                <Slider value={[fps]} min={2} max={24} step={1} onValueChange={([v]) => setFps(v ?? 8)} />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Final Frame Hold</Label>
                  <span className="font-mono text-[10px] text-zinc-300">{(endHoldMs / 1000).toFixed(1)}s</span>
                </div>
                <Slider value={[endHoldMs]} min={0} max={3000} step={250} onValueChange={([v]) => setEndHoldMs(v ?? 1500)} />
              </div>

              {/* Background + Smooth AI Sweep */}
              <div className="flex items-center justify-between">
                <Label className="text-xs text-zinc-300">Background</Label>
                <div className="flex items-center gap-1.5">
                  {['#090b0f', '#18181b', '#0f172a', '#ffffff'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setBg(c)}
                      className={`h-5 w-5 rounded border ${bg === c ? 'border-teal-400 ring-1 ring-teal-400' : 'border-zinc-700'}`}
                      style={{ backgroundColor: c }}
                      aria-label={`Background ${c}`}
                    />
                  ))}
                  <input
                    type="color"
                    value={bg}
                    onChange={(e) => setBg(e.target.value)}
                    className="h-5 w-6 cursor-pointer rounded border border-zinc-700 bg-transparent"
                    aria-label="Custom background color"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <Label className="text-xs text-zinc-300">Progressive Brush Sweep</Label>
                <Switch checked={smoothSweep} onCheckedChange={setSmoothSweep} />
              </div>

              {format === 'webm' && (
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-zinc-300">PixelForge AI Step Badge</Label>
                  <Switch checked={showBadge} onCheckedChange={setShowBadge} />
                </div>
              )}
            </div>

            <Button
              type="button"
              onClick={() => void handleExport()}
              disabled={frames.length === 0 || exporting}
              className="h-9 w-full bg-teal-600 text-xs font-semibold text-white hover:bg-teal-500"
            >
              {exporting ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Encoding {format.toUpperCase()}… {progress}%
                </>
              ) : (
                <>
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export {format === 'gif' ? 'Timelapse GIF' : 'Timelapse WebM'}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
