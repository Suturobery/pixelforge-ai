// PixelForge AI — animation timeline (Task 6).
// Clips row: clip tabs + full transport (restart / step / play / stop),
// loop mode (forward · reverse · ping-pong), loop on/off, onion-skin
// popover, FPS. Below: a proportional scrubber (drag anywhere — the shared
// playback engine maps position ⇄ frame) and the frame strip with
// thumbnails, per-frame duration badges (0 = inherit fps), HTML5
// drag-and-drop reordering, and add/duplicate/delete controls.
//
// All timing goes through the shared playback controller (single engine for
// timeline + preview); every document change goes through the CommandBus.

'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useEditor, getActiveClip } from '@/lib/pixelforge/store'
import { useAppSettings } from '@/lib/pixelforge/settings'
import { editorPlayback } from '@/lib/pixelforge/playback-controller'
import { renderFrameScaled } from '@/lib/pixelforge/render'
import { analyzeClipMotion, type QAIssue } from '@pixelforge/core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { StepperInput } from '@/components/pixelforge/stepper-input'
import { ColorPickerContent } from '@/components/pixelforge/color-picker'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { importPngSequence } from '@/lib/pixelforge/png-sequence-import'
import { useToast } from '@/hooks/use-toast'
import {
  Play,
  Pause,
  Plus,
  Copy,
  Trash2,
  TriangleAlert,
  ArrowLeft,
  ArrowRight,
  Ghost,
  Repeat,
  ChevronDown,
  ChevronUp,
  ChevronsLeft,
  ChevronLeft,
  ChevronRight,
  Square,
  Timer,
  ArrowLeftRight,
  RefreshCw,
  Images,
  ClipboardPaste,
  Tag,
  LayoutGrid,
  Folder,
  Search,
} from 'lucide-react'
import { groupClips, listClipGroups, resolveClipGroup } from '@/lib/pixelforge/clip-groups'
import { composeFrameRgba } from '@pixelforge/core'
import type { Clip, Frame, Layer } from '@/lib/pixelforge/types'

const DURATION_MAX = 60_000

/** Effective duration of a frame for badges/scrubber (mirrors core math). */
function frameMs(clip: Clip, index: number): number {
  const f = clip.frames[index]
  if (!f) return 0
  if (f.durationMs > 0) return f.durationMs
  const fps = Math.min(60, Math.max(1, Math.round(clip.fps || 8)))
  return Math.max(1, Math.round(1000 / fps))
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 2)}s` : `${ms}ms`
}

// ------------------------------------------------------------- FrameThumb

const FrameThumb = memo(function FrameThumb({
  layers,
  frame,
  fps,
  index,
  active,
  dropBefore,
  qaNotes,
  w,
  h,
  tick,
  playing,
  onSelectIndex,
  onDragStartIndex,
  onDragOverIndex,
  onDropIndex,
  onDragEnd,
}: {
  layers: Layer[]
  frame: Frame
  fps: number
  index: number
  active: boolean
  dropBefore: boolean
  /** Phase-1 Task 10 QA: issues scoped to this frame (may be undefined). */
  qaNotes?: QAIssue[]
  w: number
  h: number
  tick: number
  playing: boolean
  onSelectIndex: (index: number) => void
  onDragStartIndex: (index: number) => void
  onDragOverIndex: (index: number, e: React.DragEvent) => void
  onDropIndex: (index: number) => void
  onDragEnd: () => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [durOpen, setDurOpen] = useState(false)
  const [dragMs, setDragMs] = useState<number | null>(null)
  const durDrag = useRef<{ sx: number; base: number; current: number; moved: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const setFrameDuration = useEditor((s) => s.setFrameDuration)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    renderFrameScaled(canvas, { layers }, frame, w, h)
  }, [layers, frame, w, h, tick])
  const ms = frame.durationMs
  const displayMs = dragMs ?? ms
  const effectiveFps = Math.min(60, Math.max(1, Math.round(fps || 8)))
  const inheritedMs = Math.max(1, Math.round(1000 / effectiveFps))
  const qaWarnings = qaNotes?.filter((n) => n.level === 'warning') ?? []
  const hasQaNotes = (qaNotes?.length ?? 0) > 0
  const cancelDurDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    durDrag.current = null
    setDragMs(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }
  return (
    <div
      className={`relative shrink-0 ${dropBefore ? 'before:absolute before:inset-y-0 before:-left-1.5 before:z-10 before:w-1 before:rounded-full before:bg-teal-400' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(index))
        e.dataTransfer.effectAllowed = 'move'
        onDragStartIndex(index)
      }}
      onDragOver={(e) => onDragOverIndex(index, e)}
      onDrop={(e) => {
        e.preventDefault()
        onDropIndex(index)
      }}
      onDragEnd={onDragEnd}
    >
      <button
        type="button"
        onClick={() => onSelectIndex(index)}
        className={`relative rounded-lg border p-1 transition-colors ${
          active
            ? 'pf-ticks border-transparent bg-zinc-800/60'
            : 'border-zinc-700/80 bg-zinc-900 hover:border-zinc-500'
        } ${playing && active ? 'animate-pulse' : ''}`}
        aria-label={`Frame ${index + 1}${ms > 0 ? `, ${ms} milliseconds` : ', inherited duration'}`}
        aria-pressed={active}
      >
        <canvas ref={ref} width={56} height={56} className="pixelforge-checker h-11 w-11 rounded-sm sm:h-14 sm:w-14" aria-hidden />
        <span className="absolute bottom-0.5 right-1 font-mono text-[9px] text-zinc-400">{index + 1}</span>
        {hasQaNotes && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={`absolute -top-1.5 -left-0.5 flex h-4 w-4 items-center justify-center rounded-full border leading-none ${
                  qaWarnings.length > 0
                    ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                    : 'border-zinc-600 bg-zinc-800 text-zinc-400'
                }`}
                aria-label={`Frame ${index + 1} motion QA: ${qaNotes!.map((n) => n.code).join(', ')}`}
              >
                {qaWarnings.length > 0 ? (
                  <TriangleAlert className="h-2.5 w-2.5" aria-hidden />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-64 space-y-1 p-2">
              {qaNotes!.map((n, k) => (
                <p key={k} className={`font-mono text-[10px] leading-snug ${n.level === 'warning' ? 'text-amber-300' : 'text-zinc-400'}`}>
                  <span className="uppercase">{n.code}</span> — {n.message}
                </p>
              ))}
            </TooltipContent>
          </Tooltip>
        )}
      </button>
      {/* duration badge → popover editor (Task 6 §2) + horizontal drag
          (10a): grab the badge and drag left/right to change ms — 10ms/px,
          0 floor (0 = inherit clip FPS). Single click still opens the popover. */}
      <Popover open={durOpen} onOpenChange={setDurOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={`absolute -top-1.5 -right-0.5 flex h-4 cursor-ew-resize items-center gap-0.5 rounded-full border px-1 font-mono text-[8px] leading-none transition-colors ${
              displayMs > 0
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-300'
            } ${dragMs !== null ? 'ring-1 ring-amber-400/70' : ''}`}
            aria-label={`Edit or drag duration of frame ${index + 1}`}
            title="Frame duration — drag left/right to change · click for the editor"
            onClick={(e) => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false
                e.preventDefault()
              }
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              const base = ms > 0 ? ms : inheritedMs
              durDrag.current = { sx: e.clientX, base, current: base, moved: false }
            }}
            onPointerMove={(e) => {
              const d = durDrag.current
              if (!d) return
              const dx = e.clientX - d.sx
              if (!d.moved && Math.abs(dx) < 3) return
              d.moved = true
              const next = Math.min(DURATION_MAX, Math.max(0, d.base + Math.round(dx / 2) * 10))
              d.current = next
              setDragMs(next)
            }}
            onPointerUp={(e) => {
              const d = durDrag.current
              durDrag.current = null
              setDragMs(null)
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId)
              }
              if (d?.moved) {
                suppressClickRef.current = true
                if (d.current !== ms) setFrameDuration(index, d.current)
              }
            }}
            onPointerCancel={cancelDurDrag}
            onLostPointerCapture={cancelDurDrag}
          >
            <Timer className="h-2 w-2" aria-hidden />
            {displayMs > 0 ? `${displayMs}` : 'auto'}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="center" className="w-56 p-3">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
            Frame {index + 1} duration
          </p>
          <StepperInput
            value={ms}
            onChange={(v) => setFrameDuration(index, Math.min(DURATION_MAX, Math.max(0, v)))}
            min={0}
            max={DURATION_MAX}
            step={10}
            suffix="ms"
            ariaLabel={`Duration of frame ${index + 1} in milliseconds`}
            size="sm"
          />
          <p className="mt-1.5 text-[10px] leading-snug text-zinc-400">
            {ms > 0 ? (
              <>Overrides the clip FPS for this frame.</>
            ) : (
              <>
                <span className="text-amber-400">auto</span> — inherits the clip FPS
                ({inheritedMs}ms at {effectiveFps}fps).
              </>
            )}
          </p>
          {ms > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 h-6 w-full text-[10px] text-zinc-400 hover:text-zinc-100"
              onClick={() => setFrameDuration(index, 0)}
            >
              Reset to auto ({effectiveFps}fps)
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
})

// ---------------------------------------------------------------- Scrubber

function Scrubber({ clip, activeIndex }: { clip: Clip; activeIndex: number }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const markerRef = useRef<HTMLDivElement>(null)
  const [hoverMs, setHoverMs] = useState<number | null>(null)

  // Playhead marker follows the shared engine via direct DOM writes — no
  // React re-render per animation tick (smooth at any fps).
  useEffect(
    () =>
      editorPlayback.onPosition((pos, total) => {
        const el = markerRef.current
        if (el) el.style.left = `${total > 0 ? Math.min(100, (pos / total) * 100) : 0}%`
      }),
    []
  )

  const msFromEvent = (clientX: number): number => {
    const track = trackRef.current
    if (!track) return 0
    const rect = track.getBoundingClientRect()
    const total = clip.frames.reduce((s, _, i) => s + frameMs(clip, i), 0)
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return Math.round(ratio * total)
  }

  const scrub = (clientX: number) => editorPlayback.scrubToMs(msFromEvent(clientX))

  return (
    <div className="px-2 pb-1">
      <div
        ref={trackRef}
        role="slider"
        aria-label="Timeline position"
        aria-valuemin={1}
        aria-valuemax={clip.frames.length}
        aria-valuenow={activeIndex + 1}
        aria-valuetext={`Frame ${activeIndex + 1} of ${clip.frames.length}`}
        tabIndex={0}
        className="relative flex h-5 cursor-pointer touch-none items-stretch overflow-hidden rounded-md border border-zinc-800 bg-zinc-900"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          scrub(e.clientX)
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) scrub(e.clientX)
          setHoverMs(msFromEvent(e.clientX))
        }}
        onPointerLeave={() => setHoverMs(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') editorPlayback.step(1)
          else if (e.key === 'ArrowLeft') editorPlayback.step(-1)
        }}
      >
        {/* proportional frame segments (width = effective duration) */}
        {clip.frames.map((f, i) => (
          <div
            key={f.id}
            title={`Frame ${i + 1} · ${frameMs(clip, i)}ms`}
            style={{ flexGrow: frameMs(clip, i), flexBasis: 0 }}
            className={`min-w-[3px] border-r border-zinc-950/80 last:border-r-0 ${
              i === activeIndex ? 'bg-teal-700/50' : i % 2 === 0 ? 'bg-zinc-800/70' : 'bg-zinc-800/40'
            }`}
          />
        ))}
        {/* playhead marker */}
        <div
          ref={markerRef}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-0.5 rounded-full bg-teal-400 shadow-[0_0_6px_rgba(10,132,255,0.8)]"
        />
      </div>
      <div className="mt-0.5 flex justify-between font-mono text-[9px] text-zinc-400">
        <span>
          {hoverMs != null
            ? `scrub ${formatMs(hoverMs)}`
            : `${clip.frames.length} ${clip.frames.length === 1 ? 'frame' : 'frames'}`}
        </span>
        <span>{formatMs(clip.frames.reduce((s, _, i) => s + frameMs(clip, i), 0))} cycle</span>
      </div>
    </div>
  )
}

// ------------------------------------------------------------- Tag Manager

function TagManagerPopover({ clip }: { clip: Clip }) {
  const setClipTags = useEditor((s) => s.setClipTags)
  const selectFrame = useEditor((s) => s.selectFrame)
  const [open, setOpen] = useState(false)
  const [tagName, setTagName] = useState('')
  const [fromFrame, setFromFrame] = useState(1)
  const [toFrame, setToFrame] = useState(1)
  const maxFrames = Math.max(1, clip.frames.length)

  const tags = clip.tags ?? []

  const handleAddTag = () => {
    const trimmed = tagName.trim()
    if (!trimmed) return
    const from = Math.min(Math.max(1, fromFrame), maxFrames) - 1
    const to = Math.min(Math.max(from + 1, toFrame), maxFrames) - 1
    const newTags = [...tags, { name: trimmed, from, to }]
    setClipTags(newTags)
    setTagName('')
    setFromFrame(1)
    setToFrame(maxFrames)
  }

  const handleDeleteTag = (index: number) => {
    const newTags = tags.filter((_, i) => i !== index)
    setClipTags(newTags)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 gap-1 px-1.5 font-mono text-[10px] text-zinc-400 hover:text-zinc-200"
          aria-label="Manage frame tags"
        >
          <Tag className="h-3 w-3 text-teal-400" />
          <span>Tags{tags.length > 0 ? ` (${tags.length})` : ''}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-72 p-3">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Animation Tags
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              {tags.length} tag{tags.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* List of existing tags */}
          {tags.length > 0 ? (
            <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
              {tags.map((t, idx) => (
                <div
                  key={`${t.name}-${idx}`}
                  className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      selectFrame(t.from)
                      setOpen(false)
                    }}
                    className="flex items-center gap-1.5 truncate font-mono text-zinc-300 hover:text-teal-300"
                    title={`Jump to frame ${t.from + 1}`}
                  >
                    <span className="font-semibold text-teal-400">{t.name}</span>
                    <span className="text-[10px] text-zinc-500">
                      frames {t.from + 1}–{t.to + 1}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTag(idx)}
                    className="text-zinc-500 hover:text-red-400"
                    aria-label={`Delete tag ${t.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-mono text-[11px] text-zinc-500">
              No tags yet. Tag frame ranges (e.g. idle, walk, attack) to organize animations and export Godot/game-ready sub-clips.
            </p>
          )}

          {/* Add tag form */}
          <div className="border-t border-zinc-800 pt-2 space-y-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
              Add Tag
            </span>
            <Input
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
              placeholder="Tag name (e.g. walk)"
              className="h-7 border-zinc-700 bg-zinc-900 font-mono text-xs"
            />
            <div className="flex items-center gap-2">
              <div className="flex flex-1 items-center gap-1">
                <span className="font-mono text-[10px] text-zinc-500">From</span>
                <Input
                  type="number"
                  min={1}
                  max={maxFrames}
                  value={fromFrame}
                  onChange={(e) => setFromFrame(Math.min(maxFrames, Math.max(1, Number(e.target.value) || 1)))}
                  className="h-7 border-zinc-700 bg-zinc-900 font-mono text-xs"
                />
              </div>
              <div className="flex flex-1 items-center gap-1">
                <span className="font-mono text-[10px] text-zinc-500">To</span>
                <Input
                  type="number"
                  min={fromFrame}
                  max={maxFrames}
                  value={toFrame}
                  onChange={(e) => setToFrame(Math.min(maxFrames, Math.max(fromFrame, Number(e.target.value) || 1)))}
                  className="h-7 border-zinc-700 bg-zinc-900 font-mono text-xs"
                />
              </div>
              <Button
                type="button"
                size="sm"
                onClick={handleAddTag}
                disabled={!tagName.trim()}
                className="h-7 px-2.5 font-mono text-xs bg-teal-600 hover:bg-teal-500 text-white"
              >
                Add
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ------------------------------------------------------------- Onion menu

// Quick-pick tints for the onion-skin color fields — a mini palette row so
// ghost colors are one click away, with the full studio editor below.
const ONION_TINT_PRESETS = [
  '#ff5d5d', '#ff9d3b', '#ffd93b', '#3fbf7f', '#3bd6c6',
  '#4b9dff', '#a06bff', '#ff6bd6', '#f5f5f5', '#18181b',
] as const

// Palette-style tint field (same interaction as the palette chips): the
// trigger shows the current color as a swatch + hex, clicking opens the
// styled color editor (SV square · hue · hex/RGB) instead of the native
// OS color dialog.
function TintField({
  label,
  color,
  onChange,
}: {
  label: string
  color: string
  onChange: (hex: string) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-mono text-[10px] text-zinc-400">{label}</span>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex h-7 w-full items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 transition-colors hover:border-zinc-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            aria-label={`${label} ${color} — click to open the palette-style color editor`}
          >
            <span
              className="h-4 w-4 shrink-0 rounded-[3px] border border-zinc-500 shadow-inner"
              style={{ backgroundColor: color }}
              aria-hidden
            />
            <span className="font-mono text-[10px] uppercase text-zinc-300">{color}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="right"
          align="start"
          sideOffset={8}
          className="w-56 border-zinc-800 bg-zinc-950 p-3"
        >
          <p className="mb-1.5 font-mono text-[9px] uppercase tracking-widest text-zinc-400">
            {label}
          </p>
          <div className="mb-2 grid grid-cols-5 gap-1" role="listbox" aria-label={`${label} quick picks`}>
            {ONION_TINT_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                role="option"
                aria-selected={hex.toLowerCase() === color.toLowerCase()}
                aria-label={hex}
                title={hex}
                className={`h-5 w-full rounded-[3px] border transition-colors hover:border-zinc-400 ${
                  hex.toLowerCase() === color.toLowerCase()
                    ? 'border-teal-300 ring-1 ring-teal-400'
                    : 'border-zinc-700'
                }`}
                style={{ backgroundColor: hex }}
                onClick={() => onChange(hex)}
              />
            ))}
          </div>
          <div className="border-t border-zinc-800 pt-2">
            <ColorPickerContent color={color} onChange={onChange} />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function OnionPopover() {
  const project = useEditor((s) => s.project)
  const onionSkin = useEditor((s) => s.onionSkin)
  const setOnionSkin = useEditor((s) => s.setOnionSkin)
  const setOnionRange = useEditor((s) => s.setOnionRange)
  const setSetting = useAppSettings((s) => s.setSetting)
  const onionOpacity = useAppSettings((s) => s.onionOpacity)
  const onionPrevTint = useAppSettings((s) => s.onionPrevTint)
  const onionNextTint = useAppSettings((s) => s.onionNextTint)
  const { prev, next } = project.settings.onion

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className={`h-7 w-7 ${onionSkin ? 'text-teal-300' : 'text-zinc-400'}`}
              aria-label="Onion skin settings"
              aria-pressed={onionSkin}
            >
              <Ghost className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Onion skin</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-72 p-3">
        <div className="flex items-center justify-between">
          <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">Onion skin</p>
          <Switch checked={onionSkin} onCheckedChange={setOnionSkin} aria-label="Enable onion skin" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] text-zinc-400">Previous (0–3)</span>
            <StepperInput
              value={prev}
              onChange={(v) => setOnionRange({ prev: Math.min(3, Math.max(0, v)) })}
              min={0}
              max={3}
              ariaLabel="Onion skin previous frames"
              size="sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] text-zinc-400">Next (0–3)</span>
            <StepperInput
              value={next}
              onChange={(v) => setOnionRange({ next: Math.min(3, Math.max(0, v)) })}
              min={0}
              max={3}
              ariaLabel="Onion skin next frames"
              size="sm"
            />
          </label>
        </div>
        <label className="mt-3 block">
          <span className="font-mono text-[10px] text-zinc-400">
            Opacity {Math.round(onionOpacity * 100)}%
          </span>
          <Slider
            value={[Math.round(onionOpacity * 100)]}
            onValueChange={([v]) => setSetting('onionOpacity', Math.min(0.8, Math.max(0.05, v / 100)))}
            min={5}
            max={80}
            step={5}
            aria-label="Onion skin opacity"
            className="mt-1"
          />
        </label>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <TintField
            label="Previous tint"
            color={onionPrevTint}
            onChange={(hex) => setSetting('onionPrevTint', hex)}
          />
          <TintField
            label="Next tint"
            color={onionNextTint}
            onChange={(hex) => setSetting('onionNextTint', hex)}
          />
        </div>
        <p className="mt-2 text-[10px] leading-snug text-zinc-400">
          Range (prev/next) is saved with the project; tint &amp; opacity are studio
          preferences. Ghosts never appear in exports.
        </p>
      </PopoverContent>
    </Popover>
  )
}

// -------------------------------------------------------- ClipSelectorArea
// Isolated from activeFrameIndex & playing so projects with 50–100+ clips
// never re-render the clip list or Radix Select on every playback frame tick.

const MANY_CLIPS_OVERFLOW_THRESHOLD = 10

const ClipSelectorArea = memo(function ClipSelectorArea({
  onImportPngSequence,
}: {
  onImportPngSequence: () => void
}) {
  const clips = useEditor((s) => s.project.clips)
  const activeClipId = useEditor((s) => s.activeClipId)
  const selectClip = useEditor((s) => s.selectClip)
  const addClip = useEditor((s) => s.addClip)
  const deleteClip = useEditor((s) => s.deleteClip)
  const setClipProp = useEditor((s) => s.setClipProp)

  const [renamingClip, setRenamingClip] = useState<string | null>(null)
  const [groupPopoverOpen, setGroupPopoverOpen] = useState(false)
  const [groupDraft, setGroupDraft] = useState('')
  const [clipPickerOpen, setClipPickerOpen] = useState(false)
  const [clipSearch, setClipSearch] = useState('')
  const [clipPickerGroup, setClipPickerGroup] = useState<string | null>(null)
  const [clipPickerLimit, setClipPickerLimit] = useState(120)
  const clipAreaRef = useRef<HTMLDivElement>(null)
  const clipMeasureRef = useRef<HTMLDivElement>(null)
  const clipStripRef = useRef<HTMLDivElement>(null)
  const [measuredOverflow, setMeasuredOverflow] = useState(false)

  const forceOverflow = clips.length > MANY_CLIPS_OVERFLOW_THRESHOLD
  const clipsOverflow = forceOverflow || measuredOverflow
  const activeClip = clips.find((c) => c.id === activeClipId) ?? clips[0]
  const existingGroups = useMemo(() => listClipGroups(clips), [clips])
  const groupedBuckets = useMemo(() => groupClips(clips), [clips])
  const hasAnyGroup = existingGroups.length > 0
  const activeGroup = activeClip ? resolveClipGroup(activeClip) : ''
  const effectivePickerGroup =
    clipPickerGroup !== null && groupedBuckets.some((b) => b.group === clipPickerGroup)
      ? clipPickerGroup
      : null
  const filteredPickerClips = useMemo(() => {
    const q = clipSearch.trim().toLowerCase()
    return clips.filter((c) => {
      if (effectivePickerGroup !== null && resolveClipGroup(c) !== effectivePickerGroup) return false
      if (!q) return true
      return c.name.toLowerCase().includes(q) || resolveClipGroup(c).toLowerCase().includes(q)
    })
  }, [clips, clipSearch, effectivePickerGroup])
  const visiblePickerBuckets = useMemo(
    () => groupClips(filteredPickerClips.slice(0, clipPickerLimit)),
    [filteredPickerClips, clipPickerLimit],
  )

  useEffect(() => {
    if (clipsOverflow) return
    clipStripRef.current
      ?.querySelector(`[data-clip-tab="${activeClipId}"]`)
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [activeClipId, clips.length, clipsOverflow])

  const clipSignature = useMemo(
    () => (forceOverflow ? '' : clips.map((c) => `${c.id}:${c.name}:${c.frames.length}`).join('|')),
    [clips, forceOverflow],
  )

  useEffect(() => {
    if (forceOverflow) return
    const area = clipAreaRef.current
    const measure = clipMeasureRef.current
    if (!area || !measure) return
    const check = () => {
      const next = measure.scrollWidth > area.clientWidth + 1
      setMeasuredOverflow((cur) => (cur === next ? cur : next))
    }
    const ro = new ResizeObserver(check)
    ro.observe(area)
    ro.observe(measure)
    const raf = requestAnimationFrame(check)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [clipSignature, forceOverflow])

  if (!activeClip) return null

  const applyClipGroup = (nextGroup: string) => {
    setClipProp(activeClip.id, { group: nextGroup.trim() })
    setGroupPopoverOpen(false)
  }

  const groupPopover = (
    <Popover
      open={groupPopoverOpen}
      onOpenChange={(nextOpen) => {
        setGroupPopoverOpen(nextOpen)
        if (nextOpen) setGroupDraft(activeClip.group ?? activeGroup)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className={`h-6 w-6 shrink-0 ${
                activeGroup ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              aria-label={activeGroup ? `Clip group: ${activeGroup}` : 'Assign clip group'}
            >
              <Folder className="h-3.5 w-3.5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>
          {activeGroup ? `Group: ${activeGroup} (click to change)` : 'Assign clip to a group/folder'}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="start" side="top" className="w-60 space-y-2 border-zinc-800 bg-zinc-950 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Clip Group
          </span>
          <span className="truncate font-mono text-[10px] text-zinc-500">{activeClip.name}</span>
        </div>
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            applyClipGroup(groupDraft)
          }}
        >
          <Input
            value={groupDraft}
            onChange={(e) => setGroupDraft(e.target.value)}
            placeholder="e.g. Hero, Enemies, Props"
            maxLength={64}
            aria-label="Clip group name"
            className="h-7 border-zinc-800 bg-zinc-900 font-mono text-[11px] text-zinc-100"
          />
          <Button type="submit" size="sm" variant="secondary" className="h-7 shrink-0 px-2 font-mono text-[10px]">
            Set
          </Button>
        </form>
        {existingGroups.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {existingGroups.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => applyClipGroup(g)}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  activeGroup === g
                    ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        )}
        {activeGroup && (
          <button
            type="button"
            onClick={() => applyClipGroup('')}
            className="w-full rounded border border-zinc-800 bg-zinc-900/60 py-1 font-mono text-[10px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
          >
            Remove from group
          </button>
        )}
      </PopoverContent>
    </Popover>
  )

  return (
    <div ref={clipAreaRef} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
      {/* Only mount the hidden width-measurement mirror for small clip counts;
          projects with >10 clips always collapse to the Select dropdown. */}
      {!forceOverflow && (
        <div
          ref={clipMeasureRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute left-0 top-0 flex items-center gap-1 whitespace-nowrap"
        >
          {clips.map((c) => (
            <span key={c.id} className="shrink-0 px-3 py-1 font-mono text-xs">
              {c.name}
              <span className="ml-2 text-[10px]">{c.frames.length}f</span>
            </span>
          ))}
          <span className="inline-block h-6 w-6 shrink-0" />
          <span className="inline-block h-6 w-6 shrink-0" />
          <span className="inline-block h-6 w-6 shrink-0" />
          <span className="inline-block h-6 w-6 shrink-0" />
          {clips.length > 1 && <span className="inline-block h-6 w-6 shrink-0" />}
        </div>
      )}
      {clipsOverflow ? (
        <>
          <Popover
            open={clipPickerOpen}
            onOpenChange={(nextOpen) => {
              setClipPickerOpen(nextOpen)
              if (nextOpen) {
                setClipSearch('')
                setClipPickerLimit(120)
              }
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Active clip"
                className="flex h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 font-mono text-[11px] text-zinc-100 transition-colors hover:border-zinc-700"
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  {activeGroup && (
                    <span className="shrink-0 rounded bg-teal-500/15 px-1 py-0.5 text-[9px] text-teal-300">
                      {activeGroup}
                    </span>
                  )}
                  <span className="truncate">{activeClip.name}</span>
                  <span className="shrink-0 text-[10px] text-zinc-400">· {activeClip.frames.length}f</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[10px] text-zinc-500">
                  <span>{clips.length}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" side="top" className="w-80 space-y-2 border-zinc-800 bg-zinc-950 p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
                <Input
                  value={clipSearch}
                  onChange={(e) => {
                    setClipSearch(e.target.value)
                    setClipPickerLimit(120)
                  }}
                  placeholder={`Search ${clips.length} clips or groups…`}
                  aria-label="Search clips"
                  className="h-7 border-zinc-800 bg-zinc-900 pl-8 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500"
                />
              </div>
              {hasAnyGroup && (
                <div className="pixelforge-scroll flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setClipPickerGroup(null)
                      setClipPickerLimit(120)
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                      effectivePickerGroup === null
                        ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    All ({clips.length})
                  </button>
                  {groupedBuckets.map((b) => (
                    <button
                      key={b.group || '__ungrouped__'}
                      type="button"
                      onClick={() => {
                        setClipPickerGroup(b.group)
                        setClipPickerLimit(120)
                      }}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                        effectivePickerGroup === b.group
                          ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      {b.label} ({b.clips.length})
                    </button>
                  ))}
                </div>
              )}
              <div className="pixelforge-scroll max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                {filteredPickerClips.length === 0 ? (
                  <p className="py-3 text-center font-mono text-[10px] text-zinc-500">
                    No clips match &ldquo;{clipSearch}&rdquo;.
                  </p>
                ) : hasAnyGroup && effectivePickerGroup === null ? (
                  visiblePickerBuckets.map((bucket) => (
                    <div key={bucket.group || '__ungrouped__'} className="space-y-0.5">
                      <div className="px-1.5 pt-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-teal-400/80">
                        {bucket.label} ({bucket.clips.length})
                      </div>
                      {bucket.clips.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            selectClip(c.id)
                            setClipPickerOpen(false)
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                            c.id === activeClip.id
                              ? 'bg-teal-500/20 text-teal-200'
                              : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                          }`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="shrink-0 text-[10px] text-zinc-500">{c.frames.length}f</span>
                        </button>
                      ))}
                    </div>
                  ))
                ) : (
                  filteredPickerClips.slice(0, clipPickerLimit).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        selectClip(c.id)
                        setClipPickerOpen(false)
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                        c.id === activeClip.id
                          ? 'bg-teal-500/20 text-teal-200'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                      <span className="shrink-0 text-[10px] text-zinc-500">{c.frames.length}f</span>
                    </button>
                  ))
                )}
                {filteredPickerClips.length > clipPickerLimit && (
                  <button
                    type="button"
                    onClick={() => setClipPickerLimit((n) => n + 120)}
                    className="w-full rounded border border-zinc-800 bg-zinc-900/80 py-1 font-mono text-[10px] text-teal-300 transition-colors hover:border-teal-500/40 hover:bg-zinc-900"
                  >
                    Show 120 more ({filteredPickerClips.length - clipPickerLimit} remaining)
                  </button>
                )}
              </div>
            </PopoverContent>
          </Popover>
          {groupPopover}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400"
                onClick={() => addClip(`clip ${clips.length + 1}`)}
                aria-label="Add clip"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New clip</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400 hover:text-teal-300"
                onClick={() => useEditor.getState().setContactSheetOpen(true)}
                aria-label="Open Clips Contact Sheet"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clips Contact Sheet [Shift+C]</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400"
                onClick={onImportPngSequence}
                aria-label="Import PNG sequence"
              >
                <Images className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Import PNG sequence → new clip</TooltipContent>
          </Tooltip>
          {clips.length > 1 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0 text-red-400/70 hover:text-red-300"
                  onClick={() => deleteClip(activeClip.id)}
                  aria-label="Delete current clip"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Delete clip</TooltipContent>
            </Tooltip>
          )}
        </>
      ) : (
        <div
          ref={clipStripRef}
          className="pixelforge-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {clips.map((c) => (
            <div key={c.id} className="flex shrink-0 items-center">
              {renamingClip === c.id ? (
                <Input
                  autoFocus
                  defaultValue={c.name}
                  className="h-6 w-24 border-zinc-700 bg-zinc-900 font-mono text-xs"
                  onBlur={(e) => {
                    setClipProp(c.id, { name: e.target.value || c.name })
                    setRenamingClip(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') setRenamingClip(null)
                  }}
                />
              ) : (
                <button
                  type="button"
                  onDoubleClick={() => setRenamingClip(c.id)}
                  onClick={() => selectClip(c.id)}
                  className={`rounded-t-md border-b-2 px-3 py-1 font-mono text-xs transition-colors ${
                    c.id === activeClip.id
                      ? 'border-teal-400 bg-zinc-900 text-teal-300'
                      : 'border-transparent text-zinc-400 hover:text-zinc-300'
                  }`}
                  title={`${c.name} — ${c.frames.length} frames · double-click to rename`}
                  data-clip-tab={c.id}
                >
                  {c.name}
                  <span className="ml-2 text-[10px] text-zinc-400">{c.frames.length}f</span>
                </button>
              )}
            </div>
          ))}
          {groupPopover}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400"
                onClick={() => addClip(`clip ${clips.length + 1}`)}
                aria-label="Add clip"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New clip</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400 hover:text-teal-300"
                onClick={() => useEditor.getState().setContactSheetOpen(true)}
                aria-label="Open Clips Contact Sheet"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clips Contact Sheet [Shift+C]</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-zinc-400"
                onClick={onImportPngSequence}
                aria-label="Import PNG sequence"
              >
                <Images className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Import PNG sequence → new clip</TooltipContent>
          </Tooltip>
          {clips.length > 1 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0 text-red-400/70 hover:text-red-300"
                  onClick={() => deleteClip(activeClip.id)}
                  aria-label="Delete current clip"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Delete clip</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  )
})

// ---------------------------------------------------------------- Timeline

export function Timeline() {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const activeFrameIndex = useEditor((s) => s.activeFrameIndex)
  const renderTick = useEditor((s) => s.renderTick)
  const playing = useEditor((s) => s.playing)
  const timelineOpen = useEditor((s) => s.timelineOpen)
  const selectFrame = useEditor((s) => s.selectFrame)
  const setTimelineOpen = useEditor((s) => s.setTimelineOpen)
  const addFrame = useEditor((s) => s.addFrame)
  const deleteFrame = useEditor((s) => s.deleteFrame)
  const moveFrame = useEditor((s) => s.moveFrame)
  const setClipProp = useEditor((s) => s.setClipProp)
  const reverseClipFrames = useEditor((s) => s.reverseClipFrames)
  const bakePingPongClip = useEditor((s) => s.bakePingPongClip)
  const importCandidateAsFrame = useEditor((s) => s.importCandidateAsFrame)
  const seqInputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const handleOpenSeqInput = useCallback(() => seqInputRef.current?.click(), [])
  // 10a frame clipboard: composited snapshot of one frame, pasteable into ANY
  // clip (importCandidateAsFrame inserts after the playhead). Session-only.
  const [frameClipboard, setFrameClipboard] = useState<{
    buffer: Uint8ClampedArray
    width: number
    height: number
    from: string
  } | null>(null)
  // drag-and-drop reorder state
  const dragFromRef = useRef<number | null>(null)
  const [dropTarget, setDropTarget] = useState<number | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const [framesOverflow, setFramesOverflow] = useState(false)

  const clip = getActiveClip(useEditor.getState())
  const frameIndex = Math.min(activeFrameIndex, clip.frames.length - 1)

  // Track whether the frames strip overflows horizontally so we show compact
  // scroll arrows and a quick jump-to-frame selector when a clip has many frames.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip || !timelineOpen) return
    const check = () => {
      const next = strip.scrollWidth > strip.clientWidth + 2
      setFramesOverflow((cur) => (cur === next ? cur : next))
    }
    const ro = new ResizeObserver(check)
    ro.observe(strip)
    const raf = requestAnimationFrame(check)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [clip.id, clip.frames.length, timelineOpen])

  // -- Phase-1 Task 10 QA: per-frame issue badges ---------------------------
  // (a) committed-clip QA (flicker / loop / artifacts — only meaningful when
  //     the clip carries motion parts) + (b) live plan-preview issues
  //     mirrored from the Motion Composer panel (foot contact, overlaps…).
  const motionPreviewIssues = useEditor((s) => s.motionPreviewIssues)
  const clipQaIssues = useMemo(
    () => (clip.parts.length > 0 ? analyzeClipMotion(project, clip) : []),
    [project, clip]
  )
  const qaByFrame = useMemo(() => {
    const m = new Map<number, QAIssue[]>()
    for (const issue of [...clipQaIssues, ...(motionPreviewIssues ?? [])]) {
      for (const fi of issue.frameIndexes ?? []) {
        if (fi < 0 || fi >= clip.frames.length) continue
        const list = m.get(fi)
        if (list) list.push(issue)
        else m.set(fi, [issue])
      }
    }
    return m
  }, [clipQaIssues, motionPreviewIssues, clip.frames.length])

  // keep the active thumb visible while playing / scrubbing — only scroll when
  // the thumb is actually outside the visible horizontal scroll viewport.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip || strip.scrollWidth <= strip.clientWidth + 2) return
    const el = strip.querySelector<HTMLElement>(`[data-frame-index="${frameIndex}"]`)
    if (!el) return
    const elLeft = el.offsetLeft
    const elRight = elLeft + el.offsetWidth
    const viewLeft = strip.scrollLeft
    const viewRight = viewLeft + strip.clientWidth
    if (elLeft >= viewLeft && elRight <= viewRight) return
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: playing ? 'auto' : 'smooth' })
  }, [frameIndex, playing])

  const commitDrop = useCallback(
    (target: number) => {
      const from = dragFromRef.current
      dragFromRef.current = null
      setDropTarget(null)
      if (from == null || from === target) return
      moveFrame(from, target)
    },
    [moveFrame],
  )

  const handleThumbDragStart = useCallback((idx: number) => {
    dragFromRef.current = idx
  }, [])

  const handleThumbDragOver = useCallback((idx: number, e: React.DragEvent) => {
    e.preventDefault()
    if (dragFromRef.current != null) {
      setDropTarget((cur) => (cur === idx ? cur : idx))
    }
  }, [])

  const handleThumbDragEnd = useCallback(() => {
    dragFromRef.current = null
    setDropTarget(null)
  }, [])

  const transport = (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => editorPlayback.restart()} aria-label="Restart from first frame">
            <ChevronsLeft className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Restart</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => editorPlayback.step(-1)} aria-label="Previous frame">
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Previous frame (,)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant={playing ? 'secondary' : 'ghost'}
            size="icon"
            className={`h-7 w-7 ${playing ? 'bg-teal-500/15 text-teal-300 ring-1 ring-teal-500/40' : 'text-zinc-300'}`}
            onClick={() => editorPlayback.toggle()}
            aria-label={playing ? 'Pause animation' : 'Play animation'}
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>Play / pause (Space)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => editorPlayback.step(1)} aria-label="Next frame">
            <ArrowRight className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Next frame (.)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => editorPlayback.stop()} aria-label="Stop and rewind">
            <Square className="h-3.5 w-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Stop &amp; rewind</TooltipContent>
      </Tooltip>
    </>
  )

  return (
    <TooltipProvider delayDuration={200}>
      <section aria-label="Animation timeline" className="min-w-0 max-w-full shrink-0 overflow-hidden border-t border-zinc-800/80 bg-zinc-950/95">
        {/* clips + transport row — few clips show as tabs; once they would
            overflow, the tabs collapse into a Select (like the playback-mode
            picker) and the transport stays pinned right, never scrolled away */}
        <div className="flex h-9 items-center gap-1 border-b border-zinc-800 px-2">
          <input
            ref={seqInputRef}
            type="file"
            accept="image/png"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])].sort((a, b) =>
                a.name.localeCompare(b.name, undefined, { numeric: true }),
              )
              e.target.value = ''
              if (files.length === 0) return
              void importPngSequence(files, { name: `sequence ${project.clips.length + 1}`, fps: 12 }).then((r) => {
                if (!r.ok) toast({ title: 'Import failed', description: r.error?.message, variant: 'destructive' })
                else toast({ title: `Imported ${r.frames} frames`, description: `New clip "${r.clipName}" @ ${r.fps}fps.` })
              })
            }}
          />
          <ClipSelectorArea onImportPngSequence={handleOpenSeqInput} />

          <div className="flex shrink-0 items-center gap-1 pl-1">
            {/* playback state chip (Task 6 §5 visible playback state) */}
            <span
              role="status"
              className={`mr-1 hidden shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider sm:inline ${
                playing ? 'bg-teal-500/15 text-teal-300' : 'bg-zinc-800 text-zinc-400'
              }`}
              aria-live="polite"
            >
              {playing ? `▶ ${frameIndex + 1}/${clip.frames.length}` : `paused ${frameIndex + 1}/${clip.frames.length}`}
            </span>
            {transport}
            {/* loop mode (Task 6 §3): forward · reverse · ping-pong */}
            <Select
              value={clip.loopMode}
              onValueChange={(v) => setClipProp(clip.id, { loopMode: v as Clip['loopMode'] })}
            >
              <SelectTrigger
                // NOTE: the base trigger ships `data-[size=default]:h-9`, whose
                // attribute-variant specificity beats a plain `h-7` — the same-variant
                // override here is what actually pins it to the 28px transport row.
                className="data-[size=default]:h-7 w-[96px] gap-1 border-zinc-800 bg-zinc-900 dark:bg-zinc-900 dark:hover:bg-zinc-800 px-2 font-mono text-[10px] text-zinc-300"
                aria-label="Playback mode"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="forward">Forward</SelectItem>
                <SelectItem value="reverse">Reverse</SelectItem>
                <SelectItem value="pingpong">Ping-pong</SelectItem>
              </SelectContent>
            </Select>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`h-7 w-7 ${clip.loop ? 'text-teal-300' : 'text-zinc-400'}`}
                  onClick={() => setClipProp(clip.id, { loop: !clip.loop })}
                  aria-label="Loop clip"
                  aria-pressed={clip.loop}
                >
                  <Repeat className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{clip.loop ? 'Looping' : 'Play once'}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-zinc-400 hover:text-zinc-100 disabled:opacity-35"
                  disabled={clip.frames.length < 2}
                  onClick={() => {
                    if (reverseClipFrames()) {
                      toast({ title: `Reversed "${clip.name}"`, description: `${clip.frames.length} frames inverted (Ctrl+Z to undo).` })
                    }
                  }}
                  aria-label="Reverse clip frames"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Reverse frame order</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-zinc-400 hover:text-zinc-100 disabled:opacity-35"
                  disabled={clip.frames.length < 3 || clip.frames.length * 2 - 2 > 64}
                  onClick={() => {
                    const before = clip.frames.length
                    if (bakePingPongClip()) {
                      toast({
                        title: `Baked ping-pong "${clip.name}"`,
                        description: `${before} → ${before * 2 - 2} forward frames (Ctrl+Z to undo).`,
                      })
                    }
                  }}
                  aria-label="Bake ping-pong loop into forward frames"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Bake ping-pong into explicit forward frames (for forward-only engines)</TooltipContent>
            </Tooltip>
            <OnionPopover />
            <label className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-400">
              FPS
              <StepperInput
                size="sm"
                value={clip.fps}
                onChange={(v) => setClipProp(clip.id, { fps: Math.min(60, Math.max(1, v)) })}
                min={1}
                max={60}
                ariaLabel="Frames per second"
                className="w-[84px]"
              />
            </label>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-zinc-400"
                  onClick={() => setTimelineOpen(!timelineOpen)}
                  aria-label={timelineOpen ? 'Collapse frames strip' : 'Expand frames strip'}
                  aria-pressed={timelineOpen}
                >
                  {timelineOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{timelineOpen ? 'Collapse frames' : 'Expand frames'} <kbd className="ml-1 rounded bg-white/20 px-1 font-sans text-[10px] font-semibold text-white">T</kbd></TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* frames strip (collapsible to give the canvas more vertical space) */}
        {timelineOpen && (
          <>
            <Scrubber clip={clip} activeIndex={frameIndex} />
            <div className="flex items-center gap-1 border-b border-zinc-800/60 px-2 py-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-6 w-6 text-zinc-400" onClick={() => addFrame(false)} aria-label="Add empty frame after current">
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Add frame (Alt+N)</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`h-6 w-6 ${frameClipboard ? 'text-teal-300' : 'text-zinc-400'}`}
                    onClick={() => {
                      const clip = project.clips.find((c) => c.id === activeClipId)
                      const frame = clip?.frames[frameIndex]
                      if (!clip || !frame) return
                      const composed = composeFrameRgba(project, clip, frame)
                      setFrameClipboard({
                        buffer: new Uint8ClampedArray(composed),
                        width: project.width,
                        height: project.height,
                        from: `${clip.name} · frame ${frameIndex + 1}`,
                      })
                      toast({ title: 'Frame copied', description: `${clip.name} · frame ${frameIndex + 1} — open the target clip, position the playhead, then Paste.` })
                    }}
                    aria-label="Copy current frame"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy frame (composited) — paste into any clip</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`h-6 w-6 ${frameClipboard ? 'text-teal-300' : 'text-zinc-600'}`}
                    disabled={!frameClipboard}
                    onClick={() => {
                      const clip = project.clips.find((c) => c.id === activeClipId)
                      if (!clip || !frameClipboard) return
                      const expectedBytes = project.width * project.height * 4
                      if (frameClipboard.buffer.length !== expectedBytes) {
                        toast({
                          title: 'Cannot paste frame — size mismatch',
                          description: `Copied frame is ${frameClipboard.width}×${frameClipboard.height}, but this canvas is ${project.width}×${project.height}.`,
                          variant: 'destructive',
                        })
                        return
                      }
                      const ref = importCandidateAsFrame(frameClipboard.buffer, `pasted ${frameClipboard.from}`)
                      if (ref) toast({ title: 'Frame pasted', description: `From ${frameClipboard.from} → ${clip.name} · frame ${frameIndex + 2}.` })
                    }}
                    aria-label={frameClipboard ? `Paste frame from ${frameClipboard.from}` : 'Paste frame (copy one first)'}
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {frameClipboard ? `Paste ${frameClipboard.from}` : 'Copy a frame first'}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-6 w-6 text-zinc-400" onClick={() => addFrame(true)} aria-label="Duplicate current frame">
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Duplicate frame</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-zinc-400"
                    onClick={() => moveFrame(frameIndex, frameIndex - 1)}
                    disabled={frameIndex === 0}
                    aria-label="Move frame left"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Move left</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-zinc-400"
                    onClick={() => moveFrame(frameIndex, frameIndex + 1)}
                    disabled={frameIndex >= clip.frames.length - 1}
                    aria-label="Move frame right"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Move right</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-red-400/80 hover:text-red-300"
                    onClick={() => deleteFrame(frameIndex)}
                    disabled={clip.frames.length <= 1}
                    aria-label="Delete current frame"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Delete frame</TooltipContent>
              </Tooltip>
              <TagManagerPopover clip={clip} />
              {(framesOverflow || clip.frames.length > 6) && (
                <Select
                  value={String(frameIndex)}
                  onValueChange={(v) => selectFrame(Number(v))}
                >
                  <SelectTrigger
                    aria-label="Jump to frame"
                    className="data-[size=default]:h-6 ml-1 w-[108px] shrink-0 gap-1 border-zinc-800 bg-zinc-900 px-2 font-mono text-[10px] text-zinc-200"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-60 border-zinc-800 bg-zinc-950">
                    {clip.frames.map((f, idx) => (
                      <SelectItem key={f.id} value={String(idx)} className="font-mono text-[11px]">
                        Frame {idx + 1} / {clip.frames.length}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <span className="ml-2 flex min-w-0 items-center gap-2 truncate font-mono text-[10px] text-zinc-400">
                <span>
                  frame {frameIndex + 1}/{clip.frames.length} · {clip.name} · {clip.fps}fps ·{' '}
                  {clip.loopMode}
                  {!clip.loop && ' · once'}
                </span>
                {playing && (
                  <span className="inline-flex items-center gap-1 text-teal-300">
                    <ArrowLeftRight className="h-3 w-3 animate-pulse" aria-hidden />
                    playing
                  </span>
                )}
              </span>
            </div>
            {clip.tags && clip.tags.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto border-t border-zinc-800/60 px-3 py-1">
                <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">Tags:</span>
                {clip.tags.map((t, idx) => (
                  <button
                    key={`${t.name}-${idx}`}
                    type="button"
                    onClick={() => selectFrame(t.from)}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-teal-500/30 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[9px] text-teal-300 transition-colors hover:border-teal-400 hover:bg-teal-500/20"
                    title={`Tag "${t.name}" (frames ${t.from + 1}–${t.to + 1}) — click to jump`}
                  >
                    <Tag className="h-2.5 w-2.5 text-teal-400" />
                    <span className="font-semibold">{t.name}</span>
                    <span className="text-teal-400/60">[{t.from + 1}–{t.to + 1}]</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex min-w-0 items-center">
              {framesOverflow && (
                <button
                  type="button"
                  aria-label="Scroll frames left"
                  onClick={() => stripRef.current?.scrollBy({ left: -240, behavior: 'smooth' })}
                  className="flex h-16 w-6 shrink-0 items-center justify-center border-r border-zinc-800/70 bg-zinc-950/90 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              )}
              <div
                ref={stripRef}
                onWheel={(e) => {
                  const el = stripRef.current
                  if (!el || el.scrollWidth <= el.clientWidth) return
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    el.scrollLeft += e.deltaY
                  }
                }}
                className="pixelforge-scroll flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-2 py-2"
              >
                {(() => {
                  const hasLinkedLayer = clip.layers.some((l) => l.linked)
                  return clip.frames.map((f, i) => (
                    <div key={f.id} data-frame-index={i} className="shrink-0">
                      <FrameThumb
                        layers={clip.layers}
                        frame={f}
                        fps={clip.fps}
                        index={i}
                        active={i === frameIndex}
                        dropBefore={dropTarget === i && dragFromRef.current !== i}
                        qaNotes={qaByFrame.get(i)}
                        w={project.width}
                        h={project.height}
                        tick={i === frameIndex || hasLinkedLayer ? renderTick : 0}
                        playing={playing}
                        onSelectIndex={selectFrame}
                        onDragStartIndex={handleThumbDragStart}
                        onDragOverIndex={handleThumbDragOver}
                        onDropIndex={commitDrop}
                        onDragEnd={handleThumbDragEnd}
                      />
                    </div>
                  ))
                })()}
              </div>
              {framesOverflow && (
                <button
                  type="button"
                  aria-label="Scroll frames right"
                  onClick={() => stripRef.current?.scrollBy({ left: 240, behavior: 'smooth' })}
                  className="flex h-16 w-6 shrink-0 items-center justify-center border-l border-zinc-800/70 bg-zinc-950/90 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </TooltipProvider>
  )
}
