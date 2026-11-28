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
import { Download, Film, Loader2, Pause, Play, Sparkles, Trash2, Video } from 'lucide-react'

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

  // Paint active keyframe onto preview canvas
  useEffect(() => {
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
    const tmp = document.createElement('canvas')
    tmp.width = currentFrame.width
    tmp.height = currentFrame.height
    const tctx = tmp.getContext('2d')
    if (!tctx) return
    const imgData = tctx.createImageData(currentFrame.width, currentFrame.height)
    imgData.data.set(currentFrame.rgba)
    tctx.putImageData(imgData, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(tmp, 0, 0)
  }, [currentFrame, bg])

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl border-zinc-800 bg-zinc-950 text-zinc-100">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Film className="h-4 w-4 text-teal-400" />
            Speedpaint Timelapse Export
            <span className="rounded-full border border-teal-500/40 bg-teal-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-300">
              {frames.length} {frames.length === 1 ? 'step' : 'steps'}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            Turn your live manual + AI drawing session into a crisp speedpaint GIF or WebM video ready for TikTok, Shorts, or Discord.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-[1.15fr_1fr]">
          {/* Preview stage */}
          <div className="flex flex-col gap-2.5">
            <div
              className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-zinc-800"
              style={{ backgroundColor: bg }}
            >
              {currentFrame ? (
                <>
                  <canvas
                    ref={canvasRef}
                    className="h-full w-full object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded bg-zinc-950/85 px-2 py-0.5 font-mono text-[10px] text-zinc-200 backdrop-blur">
                    {currentFrame.origin === 'mcp' && <Sparkles className="h-3 w-3 text-teal-400" />}
                    <span>
                      {safeCursor + 1}/{frames.length}
                    </span>
                    <span className="text-zinc-500">·</span>
                    <span className="max-w-[140px] truncate text-zinc-400">{currentFrame.label}</span>
                  </div>
                </>
              ) : (
                <p className="px-6 text-center font-mono text-xs text-zinc-500">
                  Start drawing or run an AI edit to record timelapse keyframes automatically.
                </p>
              )}
            </div>

            {/* Scrubber & transport */}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7 shrink-0 border-zinc-800 bg-zinc-900 text-zinc-200"
                onClick={() => setPlaying((p) => !p)}
                disabled={frames.length <= 1}
                aria-label={playing ? 'Pause timelapse preview' : 'Play timelapse preview'}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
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
                className="h-7 w-7 shrink-0 text-zinc-400 hover:text-rose-300"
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
          <div className="flex flex-col justify-between gap-3">
            <div className="space-y-3">
              {/* Recording switch */}
              <div className="flex items-center justify-between rounded-md border border-zinc-800/80 bg-zinc-900/60 px-3 py-2">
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
                    className={`flex h-8 items-center justify-center gap-1.5 rounded-md border font-mono text-[11px] transition-colors ${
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
                    className={`flex h-8 items-center justify-center gap-1.5 rounded-md border font-mono text-[11px] transition-colors ${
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
                <div className="grid grid-cols-4 gap-1">
                  {[4, 8, 12, 16].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScale(s)}
                      className={`h-7 rounded border font-mono text-[11px] transition-colors ${
                        scale === s
                          ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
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
              className="w-full bg-teal-600 text-xs font-semibold text-white hover:bg-teal-500"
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
