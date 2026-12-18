// PixelForge AI — export dialog (Task 7): scope × format × layout with a
// live pixel-true preview, deterministic naming, validation, and native
// desktop destinations.
//
// The preview and every artifact come from @pixelforge/core's export
// service — the SAME compositor the golden tests verify — so what you see
// here is byte-for-byte what gets written. No canvas-renderer involvement;
// onion skins / selection ants / guides physically cannot appear.

'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useEditor, getActiveClip } from '@/lib/pixelforge/store'
import {
  composeAtlasRgba,
  composeFrameRgba,
  composeSheetRgba,
  planExport,
  resolveAtlasLayout,
  slugify,
  type ExportFormat,
  type ExportScope,
  type Project,
} from '@pixelforge/core'
import {
  runAtlasExport,
  runExport,
  runGodotTileSetExport,
  type GodotAutotileMode,
  type GodotMajorVersion,
  type JsonMetadataFormat,
} from '@/lib/pixelforge/export'
import { reviewAssetSet } from '@/lib/pixelforge/asset-set-review'
import { isDesktop } from '@/lib/pixelforge/desktop-bridge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { groupClips, listClipGroups, resolveClipGroup } from '@/lib/pixelforge/clip-groups'
import { StepperInput } from '@/components/pixelforge/stepper-input'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { useToast } from '@/hooks/use-toast'
import { cn, friendlyError } from '@/lib/utils'
import { Check, ChevronDown, ChevronUp, Eye, FileImage, FolderDown, ImageIcon, LayoutGrid, Loader2, Maximize2, Minus, Plus, Scan, Search } from 'lucide-react'
import type { ExportOutcome, ExportScale } from '@/lib/pixelforge/export'

// ---------------------------------------------------------------------------
// tiny segmented control (radiogroup) — matches the studio's transport styling
// ---------------------------------------------------------------------------

function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  ariaLabel: string
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('grid gap-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-8 truncate rounded-md border px-2 font-mono text-[10px] uppercase tracking-wide transition-colors',
            value === o.value
              ? 'border-teal-500/60 bg-teal-600/20 text-teal-200'
              : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const CHECKER_CLASS =
  'bg-[conic-gradient(from_90deg,#27272a_25%,#18181b_0_50%,#27272a_0_75%,#18181b_0)] bg-[length:16px_16px]'

const PREVIEW_ZOOM_LEVELS = [1, 2, 4, 8, 16, 32] as const
const FIT_INTEGER_ZOOMS = [16, 12, 8, 6, 4, 3, 2, 1] as const

function computePreviewStyle(
  dims: { w: number; h: number } | null,
  fit: boolean,
  manualZoom: number,
): { style?: React.CSSProperties; badge: string } {
  if (!dims || dims.w <= 0 || dims.h <= 0) {
    return { badge: fit ? 'Fit' : `${manualZoom}× zoom` }
  }
  if (!fit) {
    return {
      style: { width: dims.w * manualZoom, height: dims.h * manualZoom },
      badge: `${manualZoom}× zoom`,
    }
  }
  const maxBoxW = 320
  const maxBoxH = 260
  if (dims.w <= maxBoxW && dims.h <= maxBoxH) {
    const z = FIT_INTEGER_ZOOMS.find((n) => dims.w * n <= maxBoxW && dims.h * n <= maxBoxH) ?? 1
    return {
      style: { width: dims.w * z, height: dims.h * z },
      badge: `Fit (${z}×)`,
    }
  }
  const ratio = Math.min(maxBoxW / dims.w, maxBoxH / dims.h)
  return {
    style: {
      width: Math.max(1, Math.round(dims.w * ratio)),
      height: Math.max(1, Math.round(dims.h * ratio)),
    },
    badge: `Fit (${Math.max(1, Math.round(ratio * 100))}%)`,
  }
}

// ---------------------------------------------------------------------------

export function ExportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  if (!open) return null
  return <ExportDialogBody open={open} onOpenChange={onOpenChange} />
}

function ExportDialogBody({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { toast } = useToast()
  // subscribe only while open so closed dialogs do zero store work or planExport
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const activeFrameIndex = useEditor((s) => s.activeFrameIndex)
  const editorTileSize = useEditor((s) => s.tileSize)
  const activeClip = useMemo(() => getActiveClip({ project, activeClipId }), [project, activeClipId])

  const [scope, setScope] = useState<ExportScope>('clip')
  const [format, setFormat] = useState<ExportFormat | 'atlas' | 'gif' | 'godot-tileset'>('sheet')
  // In-dialog clip/frame selection so users can switch clips without closing Export
  const [selectedClipId, setSelectedClipId] = useState<string>(() => activeClip.id)
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(() => activeFrameIndex)
  // null = all clips selected; string[] = explicit subset for all-clips / master atlas
  const [selectedMultiClipIds, setSelectedMultiClipIds] = useState<string[] | null>(null)
  const [clipSearch, setClipSearch] = useState('')
  const [multiClipRenderLimit, setMultiClipRenderLimit] = useState(100)
  const [previewMultiClipId, setPreviewMultiClipId] = useState<string>(() => activeClip.id)
  const [filesExpanded, setFilesExpanded] = useState(false)

  const [exportScale, setExportScale] = useState<ExportScale>(1)
  const [scaleAutoSetForGif, setScaleAutoSetForGif] = useState(false)
  const [gifBg, setGifBg] = useState('#101014')
  const [layoutMode, setLayoutMode] = useState<'horizontal' | 'grid'>('grid')
  const [columns, setColumns] = useState(4)
  const [padding, setPadding] = useState(0)
  const [spacing, setSpacing] = useState(0)
  const [includeJson, setIncludeJson] = useState(true)
  const [jsonFormat, setJsonFormat] = useState<JsonMetadataFormat>('aseprite')
  const [includeGodotTres, setIncludeGodotTres] = useState(false)
  const [tileSetSize, setTileSetSize] = useState<number>(editorTileSize)
  const [godotVersion, setGodotVersion] = useState<GodotMajorVersion>('4')
  const [autotileMode, setAutotileMode] = useState<GodotAutotileMode>('3x3-basic')
  const [terrainName, setTerrainName] = useState('')
  const [includeCollision, setIncludeCollision] = useState(false)
  const [godotResPath, setGodotResPath] = useState('res://')
  const [zeroPad, setZeroPad] = useState('2')
  const [baseName, setBaseName] = useState('')
  const [overwrite, setOverwrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number } | null>(null)
  const [previewFit, setPreviewFit] = useState(true)
  const [previewZoomIndex, setPreviewZoomIndex] = useState(3)
  const [actorClipIds, setActorClipIds] = useState<string[]>([])
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const targetClip = useMemo(
    () => project.clips.find((c) => c.id === selectedClipId) ?? activeClip,
    [project.clips, selectedClipId, activeClip],
  )
  const clampedFrameIndex = Math.min(
    Math.max(0, selectedFrameIdx),
    Math.max(0, targetClip.frames.length - 1),
  )

  const isMultiClipExport =
    format === 'atlas' || (scope === 'all-clips' && format !== 'gif' && format !== 'godot-tileset')

  const selectedClips = useMemo(() => {
    if (selectedMultiClipIds === null) return project.clips
    const allowed = new Set(selectedMultiClipIds)
    return project.clips.filter((c) => allowed.has(c.id))
  }, [project.clips, selectedMultiClipIds])

  const selectedClipIdSet = useMemo(
    () => new Set(selectedClips.map((c) => c.id)),
    [selectedClips],
  )

  const groupedBuckets = useMemo(() => groupClips(project.clips), [project.clips])
  const hasAnyGroup = useMemo(() => listClipGroups(project.clips).length > 0, [project.clips])

  const filteredClipsForPicker = useMemo(() => {
    const q = clipSearch.trim().toLowerCase()
    if (!q) return project.clips
    return project.clips.filter(
      (c) => c.name.toLowerCase().includes(q) || resolveClipGroup(c).toLowerCase().includes(q),
    )
  }, [project.clips, clipSearch])

  const effectiveMultiProject = useMemo<Project>(
    () =>
      selectedClips.length === project.clips.length
        ? project
        : { ...project, clips: selectedClips },
    [project, selectedClips],
  )

  const multiPreviewClip = useMemo(() => {
    if (selectedClips.length === 0) return null
    return selectedClips.find((c) => c.id === previewMultiClipId) ?? selectedClips[0]
  }, [selectedClips, previewMultiClipId])

  const toggleMultiClip = (clipId: string) => {
    setSelectedMultiClipIds((prev) => {
      const current = prev === null ? project.clips.map((c) => c.id) : prev
      return current.includes(clipId)
        ? current.filter((id) => id !== clipId)
        : [...current, clipId]
    })
  }

  const setReview = useMemo(
    () =>
      open && isMultiClipExport && selectedClips.length > 0
        ? reviewAssetSet(effectiveMultiProject, [
            ...actorClipIds,
            project.settings.styleProfile?.anchor?.clipId ?? '',
          ])
        : [],
    [open, isMultiClipExport, selectedClips.length, effectiveMultiProject, actorClipIds, project.settings.styleProfile?.anchor?.clipId],
  )
  const setIssues = setReview.filter((row) => row.issues.length > 0).length

  const effectiveBase = baseName.trim() || slugify(project.name)
  const sheetOptions = useMemo(
    () =>
      layoutMode === 'horizontal'
        ? { columns: 0, padding, spacing }
        : { columns, padding, spacing },
    [layoutMode, columns, padding, spacing],
  )
  const exportRequest = useMemo(
    () => ({
      scope,
      clipId: targetClip.id,
      frameIndex: clampedFrameIndex,
      format: (format === 'gif' || format === 'atlas' || format === 'godot-tileset' ? 'png-frames' : format) as ExportFormat,
      sheet: sheetOptions,
      includeJson,
      baseName: effectiveBase,
      zeroPadFrames: Number(zeroPad),
    }),
    [scope, targetClip.id, clampedFrameIndex, format, sheetOptions, includeJson, effectiveBase, zeroPad],
  )

  // Deterministic artifact names for the caption (validated with the same
  // code path the real export uses — errors surface inline).
  const planned = useMemo(() => {
    if (isMultiClipExport && selectedClips.length === 0) {
      return { ok: false as const, message: 'Select at least one clip to export.' }
    }
    if (format === 'godot-tileset') {
      const ruleLabel =
        autotileMode === 'none'
          ? 'Atlas only'
          : autotileMode === '3x3-basic'
            ? '3×3 Platformer autotile'
            : autotileMode === 'wang-16'
              ? '4-Bit Sides (16-tile) autotile'
              : '3×3 Minimal Blob (47-tile) autotile'
      return {
        ok: true as const,
        plan: {
          artifacts: [
            {
              filename: `${effectiveBase}_tileset.png`,
              kind: 'png' as const,
              label: `Tileset atlas PNG (${project.width * exportScale}×${project.height * exportScale})`,
              build: async () => new Uint8Array(),
            },
            {
              filename: `${effectiveBase}_tileset.tres`,
              kind: 'json' as const,
              label: `Godot ${godotVersion}.x TileSet (${tileSetSize * exportScale}px · ${ruleLabel}${includeCollision ? ' · collision' : ''})`,
              build: async () => new Uint8Array(),
            },
          ],
        },
      }
    }
    if (format === 'gif')
      return {
        ok: true as const,
        plan: {
          artifacts: [
            {
              filename: `${effectiveBase}-${slugify(targetClip.name)}.gif`,
              kind: 'png' as const,
              label: 'Animated GIF',
              build: async () => new Uint8Array(),
            },
          ],
        },
      }
    if (format === 'atlas') {
      try {
        const layout = resolveAtlasLayout(effectiveMultiProject, sheetOptions)
        const artifacts: Array<{ filename: string; kind: 'png' | 'json'; label: string; build: () => Promise<Uint8Array> }> = [
          {
            filename: `${effectiveBase}_atlas.png`,
            kind: 'png',
            label: `Master atlas (${layout.clips.length} clips · ${layout.frames.length} frames)`,
            build: async () => new Uint8Array(),
          },
        ]
        if (includeJson) {
          artifacts.push({
            filename: `${effectiveBase}_atlas.json`,
            kind: 'json',
            label: jsonFormat === 'aseprite' ? 'Aseprite JSON (Unity/Phaser/Godot)' : 'PixelForge Atlas JSON',
            build: async () => new Uint8Array(),
          })
        }
        if (includeGodotTres) {
          artifacts.push({
            filename: `${effectiveBase}_atlas.tres`,
            kind: 'json',
            label: `Godot 4 SpriteFrames (${layout.clips.length} clip${layout.clips.length === 1 ? '' : 's'})`,
            build: async () => new Uint8Array(),
          })
        }
        return { ok: true as const, plan: { artifacts } }
      } catch (err) {
        return { ok: false as const, message: friendlyError(err) }
      }
    }
    try {
      const targetProj = scope === 'all-clips' ? effectiveMultiProject : project
      const p = planExport(targetProj, exportRequest)
      const artifacts = [...p.artifacts]
      if (format === 'sheet' && includeGodotTres) {
        const clips = scope === 'all-clips' ? selectedClips : [targetClip]
        for (const c of clips) {
          artifacts.push({
            filename: `${effectiveBase}_${slugify(c.name)}.tres`,
            kind: 'json' as const,
            label: `Godot 4 SpriteFrames (${c.name})`,
            build: async () => new Uint8Array(),
          })
        }
      }
      return { ok: true as const, plan: { ...p, artifacts } }
    } catch (err) {
      return { ok: false as const, message: friendlyError(err) }
    }
  }, [project, effectiveMultiProject, isMultiClipExport, selectedClips, exportRequest, format, sheetOptions, effectiveBase, targetClip, scope, includeJson, jsonFormat, includeGodotTres, autotileMode, tileSetSize, exportScale, godotVersion, includeCollision])

  // Live preview: compose through the CORE export service (pixel-identical to
  // the artifacts). Reflects the in-dialog selected clip/frame and multi-clip subset.
  useEffect(() => {
    if (!open) return
    let canceled = false
    const timer = setTimeout(() => {
      const cv = canvasRef.current
      if (!cv) return
      try {
        if (isMultiClipExport && selectedClips.length === 0) {
          setPreviewDims(null)
          setPreviewError('Select at least one clip to preview.')
          return
        }
        const clip = isMultiClipExport && format !== 'atlas' ? (multiPreviewClip ?? targetClip) : targetClip
        const frameIndex = Math.min(Math.max(0, clampedFrameIndex), Math.max(0, clip.frames.length - 1))
        let rgba: Uint8ClampedArray
        let w = project.width
        let h = project.height
        if (format === 'atlas') {
          const composed = composeAtlasRgba(effectiveMultiProject, sheetOptions)
          rgba = composed.rgba
          w = composed.layout.width
          h = composed.layout.height
        } else if (format === 'sheet') {
          const composed = composeSheetRgba(project, clip, sheetOptions)
          rgba = composed.rgba
          w = composed.layout.width
          h = composed.layout.height
        } else if (format === 'godot-tileset' || scope === 'frame') {
          rgba = composeFrameRgba(project, clip, clip.frames[frameIndex] ?? clip.frames[0])
        } else {
          rgba = composeFrameRgba(project, clip, clip.frames[0])
        }
        if (canceled) return
        cv.width = w
        cv.height = h
        const ctx = cv.getContext('2d')
        if (ctx) {
          ctx.clearRect(0, 0, w, h)
          ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0)
        }
        setPreviewDims({ w, h })
        setPreviewError(null)
      } catch (err) {
        if (canceled) return
        setPreviewDims(null)
        setPreviewError(friendlyError(err))
      }
    }, 120)
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [open, format, scope, sheetOptions, project, effectiveMultiProject, isMultiClipExport, selectedClips.length, targetClip, multiPreviewClip, clampedFrameIndex])

  const describeOutcome = (outcome: ExportOutcome) => {
    if (outcome.status === 'canceled') {
      toast({ title: 'Export canceled', description: 'No files were written.' })
      return
    }
    if (outcome.status === 'conflicts') {
      toast({
        title: 'Export blocked — files already exist',
        description: `${outcome.conflicts.slice(0, 3).join(', ')}${outcome.conflicts.length > 3 ? ` +${outcome.conflicts.length - 3} more` : ''}. Enable "Overwrite existing files" or pick another folder.`,
        variant: 'destructive',
      })
      return
    }
    toast({
      title: 'Export complete',
      description: `${outcome.filenames.length} file${outcome.filenames.length > 1 ? 's' : ''} → ${outcome.destination}`,
    })
  }

  const run = async () => {
    setBusy(true)
    try {
      const st = useEditor.getState()
      const liveClip = st.project.clips.find((c) => c.id === targetClip.id) ?? getActiveClip(st)
      const liveFrameIndex = Math.min(Math.max(0, clampedFrameIndex), Math.max(0, liveClip.frames.length - 1))
      const liveMultiClips =
        selectedMultiClipIds === null
          ? st.project.clips
          : st.project.clips.filter((c) => selectedMultiClipIds.includes(c.id))
      const liveMultiProject: Project =
        liveMultiClips.length === st.project.clips.length
          ? st.project
          : { ...st.project, clips: liveMultiClips }

      if (format === 'godot-tileset') {
        const outcome = await runGodotTileSetExport(st.project, {
          clipId: liveClip.id,
          frameIndex: liveFrameIndex,
          baseName: effectiveBase,
          tileSize: tileSetSize,
          scale: exportScale,
          godotVersion,
          resPath: godotResPath,
          autotile: autotileMode,
          terrainName: terrainName.trim() || liveClip.name || st.project.name || 'Terrain',
          includeCollision,
          overwrite,
        })
        describeOutcome(outcome)
        return
      }
      if (format === 'gif') {
        // GIF: animated export of the selected clip via the existing gifenc path
        const { exportGif } = await import('@/lib/pixelforge/exporters')
        const frames = liveClip.frames.map((f) => {
          const rgba = composeFrameRgba(st.project, liveClip, f)
          return { width: st.project.width, height: st.project.height, data: new Uint8ClampedArray(rgba) }
        })
        const durations = liveClip.frames.map((f) => f.durationMs > 0 ? f.durationMs : Math.round(1000 / liveClip.fps))
        const gifScale = exportScale
        await exportGif(frames, durations, `${effectiveBase}-${slugify(liveClip.name)}.gif`, { scale: gifScale, checker: false, bg: gifBg })
        toast({
          title: 'Export complete',
          description: `1 file → ${isDesktop() ? 'desktop save dialog' : 'browser downloads'} (GIF · ${liveClip.name}, ${liveClip.frames.length} frames, ${st.project.width * gifScale}×${st.project.height * gifScale} px · ${gifScale}×)`,
        })
        return
      }
      if (format === 'atlas') {
        const outcome = await runAtlasExport(liveMultiProject, {
          baseName: effectiveBase,
          columns: sheetOptions.columns,
          padding: sheetOptions.padding,
          spacing: sheetOptions.spacing,
          scale: exportScale,
          includeJson,
          jsonFormat,
          includeTres: includeGodotTres,
          overwrite,
        })
        describeOutcome(outcome)
        return
      }
      const targetProj = scope === 'all-clips' ? liveMultiProject : st.project
      const outcome = await runExport(targetProj, {
        ...exportRequest,
        clipId: liveClip.id,
        frameIndex: liveFrameIndex,
        overwrite,
        scale: exportScale,
        includeTres: includeGodotTres,
        jsonFormat,
      })
      describeOutcome(outcome)
    } catch (err) {
      toast({
        title: 'Export failed',
        description: friendlyError(err),
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  const desktop = typeof window !== 'undefined' && isDesktop()
  const namesPreview = planned.ok ? planned.plan.artifacts.map((a) => a.filename) : []
  const exportDisabled =
    busy ||
    !planned.ok ||
    (isMultiClipExport ? selectedClips.length === 0 : targetClip.frames.length === 0)
  const previewZoom = PREVIEW_ZOOM_LEVELS[previewZoomIndex]
  const previewVisual = computePreviewStyle(previewDims, previewFit, previewZoom)
  const previewCaption =
    format === 'atlas'
      ? `Master atlas (${selectedClips.length} clip${selectedClips.length === 1 ? '' : 's'})`
      : isMultiClipExport
        ? `Previewing "${multiPreviewClip?.name ?? targetClip.name}" (${selectedClips.length} clip${selectedClips.length === 1 ? '' : 's'} selected)`
        : scope === 'frame' || format === 'godot-tileset'
          ? `${targetClip.name} · Frame ${clampedFrameIndex + 1}/${targetClip.frames.length}`
          : `${targetClip.name} · ${targetClip.frames.length} frame${targetClip.frames.length === 1 ? '' : 's'}`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden border-zinc-800 bg-[#101114] p-0 text-zinc-100 sm:max-w-5xl">
        <DialogHeader className="shrink-0 border-b border-zinc-800/90 bg-zinc-950/70 px-5 py-4 pr-12 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-md border border-teal-400/25 bg-teal-400/10 text-teal-200">
              <ImageIcon className="size-4" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="font-mono text-base tracking-tight">Export assets</DialogTitle>
              <DialogDescription className="mt-0.5 font-mono text-[11px] leading-relaxed text-zinc-400">
                Prepare pixel-true files for your game. Editor-only overlays never export.
              </DialogDescription>
            </div>
          </div>
          <div className="sr-only">
            <DialogDescription className="font-mono text-xs text-zinc-400">
              Pixel-exact PNG + JSON metadata, deterministic across web and desktop. Onion skins,
              selection ants and guides never reach exports.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="pixelforge-scroll grid min-h-0 flex-1 min-w-0 overflow-y-auto lg:grid-cols-[minmax(18rem,0.88fr)_minmax(0,1.12fr)]">
          {/* left column: preview (sticks in view while right column scrolls) */}
          <section className="min-w-0 border-b border-zinc-800/90 bg-[#15171c] p-4 sm:p-5 lg:sticky lg:top-0 lg:self-start lg:border-r lg:border-b-0 lg:p-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-zinc-200">Output preview</h3>
                <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-400" title={previewCaption}>
                  {previewCaption}
                </p>
              </div>
              <div className="shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-[10px] text-teal-200">
                {previewVisual.badge}
              </div>
            </div>
            <div
              className={cn(
                'grid h-[min(40dvh,20rem)] w-full place-items-center overflow-auto rounded-md border border-zinc-700/80 p-4 shadow-inner',
                CHECKER_CLASS,
              )}
            >
              {previewError ? (
                <p className="px-4 py-6 text-center font-mono text-[10px] leading-relaxed text-red-400">
                  {previewError}
                </p>
              ) : (
                <canvas
                  ref={canvasRef}
                  aria-label={`Export preview (${previewVisual.badge})`}
                  className="block shrink-0 [image-rendering:pixelated]"
                  style={previewVisual.style}
                />
              )}
            </div>
            <p className="mt-2 break-words font-mono text-[10px] text-zinc-400">
              {previewDims
                ? `Output ${previewDims.w * exportScale}×${previewDims.h * exportScale} px · ${exportScale}× nearest-neighbor · ${format === 'gif' ? (gifBg === 'transparent' ? 'transparent GIF' : `solid ${gifBg}`) : 'transparent background'}`
                : 'Preview unavailable'}
            </p>
            <div className="mt-3 rounded-md border border-zinc-800 bg-zinc-950/50 p-2.5">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7 shrink-0 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  onClick={() => {
                    setPreviewFit(false)
                    setPreviewZoomIndex((index) => Math.max(0, index - 1))
                  }}
                  disabled={!previewFit && previewZoomIndex === 0}
                  aria-label="Zoom preview out"
                  title="Zoom out"
                >
                  <Minus className="size-3.5" />
                </Button>
                <Slider
                  value={[previewZoomIndex]}
                  onValueChange={([value]) => {
                    setPreviewFit(false)
                    setPreviewZoomIndex(value)
                  }}
                  min={0}
                  max={PREVIEW_ZOOM_LEVELS.length - 1}
                  step={1}
                  aria-label="Preview zoom level"
                  className="mx-1 [&_[data-slot=slider-range]]:bg-teal-400 [&_[data-slot=slider-thumb]]:border-teal-400"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7 shrink-0 border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  onClick={() => {
                    setPreviewFit(false)
                    setPreviewZoomIndex((index) => Math.min(PREVIEW_ZOOM_LEVELS.length - 1, index + 1))
                  }}
                  disabled={!previewFit && previewZoomIndex === PREVIEW_ZOOM_LEVELS.length - 1}
                  aria-label="Zoom preview in"
                  title="Zoom in"
                >
                  <Plus className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(
                    'h-7 shrink-0 px-2 font-mono text-[10px]',
                    previewFit
                      ? 'bg-teal-600/20 text-teal-200 hover:bg-teal-600/30'
                      : 'text-zinc-400 hover:bg-zinc-800 hover:text-white',
                  )}
                  onClick={() => setPreviewFit(true)}
                  title="Auto-fit preview to box"
                >
                  <Maximize2 className="size-3" /> Fit
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 px-2 font-mono text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  onClick={() => {
                    setPreviewFit(false)
                    setPreviewZoomIndex(0)
                  }}
                  title="Show each source pixel at its native 1× size"
                >
                  <Scan className="size-3" /> 1×
                </Button>
              </div>
              <p className="mt-2 font-mono text-[10px] leading-relaxed text-zinc-500">
                Fit keeps large multi-clip sheets tidy; use slider or + / − to inspect pixels.
              </p>
            </div>
          </section>

          {/* right column: all controls */}
          <section className="min-w-0 space-y-5 p-4 sm:p-5 lg:p-6">
            <div>
              <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-zinc-200">1. Choose what to export</h3>
              <p className="mt-0.5 font-mono text-[10px] text-zinc-500">Pick clips, format, and output size directly here without closing Export.</p>
            </div>
          {/* scope + format */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Scope</span>
              <Segmented
                className="grid-cols-1"
                ariaLabel="Export scope"
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'frame', label: `Single frame (#${clampedFrameIndex + 1})` },
                  { value: 'clip', label: `Single clip: ${targetClip.name}` },
                  {
                    value: 'all-clips',
                    label:
                      selectedClips.length === project.clips.length
                        ? `All clips (${project.clips.length})`
                        : `Selected clips (${selectedClips.length}/${project.clips.length})`,
                  },
                ]}
              />
            </div>
            <div className="space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Format</span>
              <Segmented
                className="grid-cols-2"
                ariaLabel="Export format"
                value={format}
                onChange={(next) => {
                  setFormat(next)
                  if (next === 'gif' && exportScale === 1) {
                    const maxDim = Math.max(project.width, project.height)
                    const recommended: ExportScale = maxDim <= 16 ? 16 : maxDim <= 64 ? 8 : maxDim <= 128 ? 4 : 2
                    setExportScale(recommended)
                    setScaleAutoSetForGif(true)
                  } else if (next !== 'gif' && scaleAutoSetForGif) {
                    setExportScale(1)
                    setScaleAutoSetForGif(false)
                  }
                }}
                options={[
                  { value: 'png-frames', label: 'PNG frames' },
                  { value: 'sheet', label: 'Sprite sheet' },
                  { value: 'atlas', label: 'Master atlas' },
                  { value: 'gif', label: 'GIF (clip)' },
                  { value: 'godot-tileset', label: 'Godot TileSet' },
                ]}
              />
            </div>
          </div>

          {/* In-dialog Clip / Frame selector (single-clip dropdown or compact scrollable multi-clip checklist) */}
          {!isMultiClipExport ? (
            <div className="grid grid-cols-1 gap-2.5 rounded-md border border-zinc-800 bg-zinc-900/40 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">
                  Clip to export ({project.clips.length} available)
                </span>
                <Select
                  value={targetClip.id}
                  onValueChange={(id) => {
                    setSelectedClipId(id)
                    setSelectedFrameIdx(0)
                  }}
                >
                  <SelectTrigger
                    aria-label="Select clip to export"
                    className="data-[size=default]:h-8 w-full border-zinc-800 bg-zinc-950 font-mono text-xs text-zinc-200"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-60 border-zinc-800 bg-zinc-950">
                    {hasAnyGroup
                      ? groupedBuckets.map((bucket) => (
                          <SelectGroup key={bucket.group || '__ungrouped__'}>
                            <SelectLabel className="font-mono text-[10px] uppercase tracking-wider text-teal-400/80">
                              {bucket.label} ({bucket.clips.length})
                            </SelectLabel>
                            {bucket.clips.map((c) => (
                              <SelectItem key={c.id} value={c.id} className="font-mono text-xs">
                                <span className="truncate">{c.name}</span>
                                <span className="ml-2 text-[10px] text-zinc-500">
                                  ({c.frames.length}f · {c.fps}fps)
                                </span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))
                      : project.clips.map((c) => (
                          <SelectItem key={c.id} value={c.id} className="font-mono text-xs">
                            <span className="truncate">{c.name}</span>
                            <span className="ml-2 text-[10px] text-zinc-500">
                              ({c.frames.length}f · {c.fps}fps)
                            </span>
                          </SelectItem>
                        ))}
                  </SelectContent>
                </Select>
              </div>
              {(scope === 'frame' || format === 'godot-tileset') && targetClip.frames.length > 1 && (
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Frame</span>
                  <Select
                    value={String(clampedFrameIndex)}
                    onValueChange={(v) => setSelectedFrameIdx(Number(v))}
                  >
                    <SelectTrigger
                      aria-label="Select frame to export"
                      className="data-[size=default]:h-8 w-[112px] border-zinc-800 bg-zinc-950 font-mono text-xs text-zinc-200"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-60 border-zinc-800 bg-zinc-950">
                      {targetClip.frames.map((f, idx) => (
                        <SelectItem key={f.id} value={String(idx)} className="font-mono text-xs">
                          Frame {idx + 1}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-300">
                  Clips to export · {selectedClips.length} / {project.clips.length}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedMultiClipIds(null)}
                    className={cn(
                      'rounded border px-2 py-0.5 font-mono text-[10px] transition-colors',
                      selectedClips.length === project.clips.length
                        ? 'border-teal-500/60 bg-teal-600/20 text-teal-200'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                    )}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMultiClipIds([activeClip.id])
                      setPreviewMultiClipId(activeClip.id)
                    }}
                    className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                  >
                    Current
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMultiClipIds([])}
                    className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                  >
                    None
                  </button>
                </div>
              </div>
              {hasAnyGroup && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-zinc-500">Group:</span>
                  {groupedBuckets.map((b) => {
                    const ids = b.clips.map((c) => c.id)
                    const allSelected = ids.length > 0 && ids.every((id) => selectedClipIdSet.has(id)) && selectedClips.length === ids.length
                    return (
                      <button
                        key={b.group || '__ungrouped__'}
                        type="button"
                        onClick={() => {
                          setSelectedMultiClipIds(ids)
                          if (ids[0]) setPreviewMultiClipId(ids[0])
                        }}
                        className={cn(
                          'rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors',
                          allSelected
                            ? 'border-teal-500/60 bg-teal-600/20 text-teal-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200',
                        )}
                      >
                        {b.label} ({b.clips.length})
                      </button>
                    )
                  })}
                </div>
              )}
              {project.clips.length > 6 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-zinc-500" />
                  <Input
                    value={clipSearch}
                    onChange={(e) => {
                      setClipSearch(e.target.value)
                      setMultiClipRenderLimit(100)
                    }}
                    placeholder={`Filter ${project.clips.length} clips…`}
                    aria-label="Filter clips to export"
                    className="h-7 border-zinc-800 bg-zinc-950 pl-8 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500"
                  />
                </div>
              )}
              <div className="pixelforge-scroll max-h-36 space-y-1 overflow-y-auto pr-0.5">
                {filteredClipsForPicker.length === 0 ? (
                  <p className="py-2 text-center font-mono text-[10px] text-zinc-500">
                    No clips match &ldquo;{clipSearch}&rdquo;.
                  </p>
                ) : (
                  <>
                  {filteredClipsForPicker.slice(0, multiClipRenderLimit).map((c) => {
                    const checked = selectedClipIdSet.has(c.id)
                    const isPreviewed = format !== 'atlas' && multiPreviewClip?.id === c.id
                    return (
                      <div
                        key={c.id}
                        className={cn(
                          'flex items-center gap-2 rounded border px-2 py-1 transition-colors',
                          checked
                            ? 'border-zinc-700/80 bg-zinc-950/80'
                            : 'border-zinc-800/60 bg-zinc-950/30 opacity-65',
                        )}
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleMultiClip(c.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className={cn(
                              'grid size-3.5 shrink-0 place-items-center rounded border',
                              checked
                                ? 'border-teal-500 bg-teal-600/30 text-teal-200'
                                : 'border-zinc-700 bg-zinc-900 text-transparent',
                            )}
                          >
                            <Check className="size-2.5" />
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-200">
                            {c.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                            {c.frames.length}f · {c.fps}fps
                          </span>
                        </button>
                        {format !== 'atlas' && checked && (
                          <button
                            type="button"
                            onClick={() => setPreviewMultiClipId(c.id)}
                            title={`Preview ${c.name}`}
                            aria-label={`Preview ${c.name}`}
                            className={cn(
                              'shrink-0 rounded p-1 transition-colors',
                              isPreviewed
                                ? 'bg-teal-600/20 text-teal-300'
                                : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200',
                            )}
                          >
                            <Eye className="size-3" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                  {filteredClipsForPicker.length > multiClipRenderLimit && (
                    <button
                      type="button"
                      onClick={() => setMultiClipRenderLimit((n) => n + 100)}
                      className="w-full rounded border border-zinc-800 bg-zinc-900/80 py-1 font-mono text-[10px] text-teal-300 transition-colors hover:border-teal-500/40"
                    >
                      Show 100 more ({filteredClipsForPicker.length - multiClipRenderLimit} remaining)
                    </button>
                  )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* scale multiplier */}
          <div className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Scale (nearest-neighbor)</span>
            <Segmented
              className="grid-cols-5"
              ariaLabel="Export scale"
              value={String(exportScale) as '1' | '2' | '4' | '8' | '16'}
              onChange={(v) => {
                setExportScale(Number(v) as ExportScale)
                setScaleAutoSetForGif(false)
              }}
              options={[
                { value: '1', label: '1×' },
                { value: '2', label: '2×' },
                { value: '4', label: '4×' },
                { value: '8', label: '8×' },
                { value: '16', label: '16×' },
              ]}
            />
            <p className="font-mono text-[10px] text-zinc-500">
              Game engines (Godot/Unity): 1× · GIF / Viewing / Social: 4×–16× for razor-sharp pixels.
            </p>
          </div>

          {(format === 'sheet' || format === 'atlas') && (
            <div className="space-y-3 rounded-md border border-zinc-800 bg-zinc-900/40 p-3.5">
              <div>
                <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">
                  {format === 'atlas' ? 'Master atlas details' : 'Sheet details'}
                </h3>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                  {format === 'atlas'
                    ? `Packs ${selectedClips.length} selected clip${selectedClips.length === 1 ? '' : 's'} into one image (one row per clip, or wrapped grid).`
                    : 'Control how frames are packed into one image.'}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Layout</span>
                  <Segmented
                    className="grid-cols-2"
                    ariaLabel="Sheet layout"
                    value={layoutMode}
                    onChange={setLayoutMode}
                    options={[
                      { value: 'horizontal', label: 'Strip' },
                      { value: 'grid', label: 'Grid' },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Columns</span>
                  <StepperInput
                    value={columns}
                    onChange={(v) => setColumns(Math.max(1, Math.min(64, v)))}
                    min={1}
                    max={64}
                    ariaLabel="Sheet columns"
                    disabled={layoutMode === 'horizontal'}
                    className="w-full justify-between"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Padding (outer)</span>
                  <StepperInput
                    value={padding}
                    onChange={(v) => setPadding(Math.max(0, Math.min(64, v)))}
                    min={0}
                    max={64}
                    ariaLabel="Sheet outer padding"
                    className="w-full justify-between"
                  />
                </div>
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Spacing (between)</span>
                  <StepperInput
                    value={spacing}
                    onChange={(v) => setSpacing(Math.max(0, Math.min(64, v)))}
                    min={0}
                    max={64}
                    ariaLabel="Spacing between frames"
                    className="w-full justify-between"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="exp-json" className="font-mono text-xs text-zinc-300">
                  JSON metadata ({format === 'atlas' ? 'combined atlas' : 'per sheet'})
                </Label>
                <Switch id="exp-json" checked={includeJson} onCheckedChange={setIncludeJson} />
              </div>
              {includeJson && (
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">
                    JSON schema
                  </span>
                  <Segmented
                    className="grid-cols-2"
                    ariaLabel="JSON metadata schema"
                    value={jsonFormat}
                    onChange={setJsonFormat}
                    options={[
                      { value: 'aseprite', label: 'Aseprite (Unity/Phaser)' },
                      { value: 'pixelforge', label: 'PixelForge v2' },
                    ]}
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <Label htmlFor="exp-tres" className="font-mono text-xs text-zinc-300">
                    Godot 4 SpriteFrames (.tres)
                  </Label>
                  <p className="text-[10px] text-zinc-500">
                    {format === 'atlas'
                      ? 'Single combined .tres with every clip as an AnimatedSprite2D animation'
                      : 'Resource with sheet frames & animation tags for AnimatedSprite2D'}
                  </p>
                </div>
                <Switch id="exp-tres" checked={includeGodotTres} onCheckedChange={setIncludeGodotTres} />
              </div>
            </div>
          )}

          {format === 'godot-tileset' && (
            <div className="space-y-3 rounded-md border border-teal-500/30 bg-zinc-900/50 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-teal-200">
                    Godot TileSet (.tres) &amp; Autotile Rules
                  </h3>
                  <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                    {godotVersion === '4'
                      ? <>Godot 4.0–4.4+ (<code className="text-zinc-200">format=3</code>) with <code className="text-zinc-200">TileSetAtlasSource</code>, <code className="text-zinc-200">terrain_sets</code> &amp; optional <code className="text-zinc-200">physics_layer_0</code>.</>
                      : <>Godot 3.2–3.6 (<code className="text-zinc-200">format=2</code>) with <code className="text-zinc-200">AUTO_TILE</code> <code className="text-zinc-200">bitmask_flags</code> &amp; optional <code className="text-zinc-200">ConvexPolygonShape2D</code>.</>}
                  </p>
                </div>
                <div className="w-36 shrink-0">
                  <Segmented
                    className="grid-cols-2"
                    ariaLabel="Godot version"
                    value={godotVersion}
                    onChange={setGodotVersion}
                    options={[
                      { value: '4', label: 'Godot 4.x' },
                      { value: '3', label: 'Godot 3.x' },
                    ]}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Tile size (px)</span>
                  <Segmented
                    className="grid-cols-3"
                    ariaLabel="TileSet tile size"
                    value={String(tileSetSize) as '8' | '16' | '24' | '32' | '48' | '64'}
                    onChange={(v) => setTileSetSize(Number(v))}
                    options={[
                      { value: '8', label: '8px' },
                      { value: '16', label: '16px' },
                      { value: '24', label: '24px' },
                      { value: '32', label: '32px' },
                      { value: '48', label: '48px' },
                      { value: '64', label: '64px' },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Autotile terrain rules</span>
                  <Segmented
                    className="grid-cols-2"
                    ariaLabel="Godot autotile mode"
                    value={autotileMode}
                    onChange={setAutotileMode}
                    options={[
                      { value: 'none', label: 'Atlas only' },
                      { value: '3x3-basic', label: '3×3 (9-tile)' },
                      { value: 'wang-16', label: '4-Bit (16)' },
                      { value: 'blob-47', label: '3×3 Blob (47)' },
                    ]}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">
                    Godot resource folder
                  </span>
                  <Input
                    value={godotResPath}
                    onChange={(e) => setGodotResPath(e.target.value)}
                    placeholder="res://assets/tiles/"
                    aria-label="Godot resource folder"
                    className="h-8 border-zinc-800 bg-zinc-950 font-mono text-xs text-zinc-100"
                  />
                </div>
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">
                    {autotileMode !== 'none' ? 'Terrain name' : 'TileSet name'}
                  </span>
                  <Input
                    value={terrainName}
                    onChange={(e) => setTerrainName(e.target.value)}
                    placeholder={targetClip.name || project.name || 'Terrain'}
                    aria-label="Terrain name"
                    className="h-8 border-zinc-800 bg-zinc-950 font-mono text-xs text-zinc-100"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 rounded border border-zinc-800/80 bg-zinc-950/60 px-2.5 py-2">
                <div>
                  <Label htmlFor="exp-tileset-collision" className="font-mono text-xs text-zinc-200">
                    Solid physics collision boxes
                  </Label>
                  <p className="font-mono text-[10px] text-zinc-500">
                    Auto-adds full-tile collision shapes on every non-empty tile (off for background decor).
                  </p>
                </div>
                <Switch
                  id="exp-tileset-collision"
                  checked={includeCollision}
                  onCheckedChange={setIncludeCollision}
                />
              </div>
            </div>
          )}

          {format === 'gif' && (
            <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
              <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">GIF background</span>
                  <Segmented
                    className="grid-cols-4"
                    ariaLabel="GIF background"
                    value={gifBg}
                    onChange={setGifBg}
                    options={[
                      { value: 'transparent', label: 'Trans' },
                      { value: '#101014', label: 'Dark' },
                      { value: '#000000', label: 'Black' },
                      { value: '#ffffff', label: 'White' },
                    ]}
                  />
                </div>
                <p className="font-mono text-[10px] leading-snug text-zinc-400">
                  Animated GIF of &ldquo;{targetClip.name}&rdquo; ({targetClip.frames.length} frames · loop) — per-frame durations apply. Scale {exportScale}×.
                  GIF has no soft transparency: color modes flatten alpha onto the background; Trans dithers soft alpha into hard pixels.
                </p>
              </div>
            </div>
          )}

          {/* naming */}
          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">File name base</span>
              <Input
                value={baseName}
                onChange={(e) => setBaseName(e.target.value)}
                placeholder={slugify(project.name)}
                aria-label="Export file name base"
                className="h-8 border-zinc-800 bg-zinc-900 font-mono text-xs text-zinc-200 placeholder:text-zinc-400"
              />
            </div>
            {format === 'png-frames' && (
              <div className="space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-400">Frame # digits</span>
                <Select value={zeroPad} onValueChange={setZeroPad}>
                  {/* same-variant height override: the base trigger ships
                      data-[size=default]:h-9 which beats a plain h-7 */}
                  <SelectTrigger
                    aria-label="Frame number digits"
                    className="data-[size=default]:h-8 w-[84px] border-zinc-800 bg-zinc-900 font-mono text-xs text-zinc-300"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-zinc-800 bg-zinc-950">
                    <SelectItem value="0">off (0)</SelectItem>
                    <SelectItem value="1">1 digit</SelectItem>
                    <SelectItem value="2">2 digits</SelectItem>
                    <SelectItem value="3">3 digits</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* asset set consistency */}
          {isMultiClipExport && selectedClips.length > 0 && (
            <details className="rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
              <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-wide text-zinc-300">
                Asset set check · {setIssues === 0 ? `${setReview.length} clips checked` : `${setIssues} clip${setIssues === 1 ? '' : 's'} need attention`}
              </summary>
              <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-500">
                A representative frame of each clip is checked against the project palette. Mark characters and enemies as actors to compare their height, ground line, and outline with the pinned Hero Style Anchor. These checks are advisory.
              </p>
              {!project.settings.styleProfile?.anchor && (
                <p className="mt-1.5 rounded border border-amber-800/50 px-2 py-1 text-[10px] text-amber-300">
                  Pin an approved hero frame in Layers to enable actor comparisons.
                </p>
              )}
              <div className="pixelforge-scroll mt-2 max-h-44 space-y-1.5 overflow-y-auto">
                {setReview.map((row) => {
                  const isAnchor = row.clipId === project.settings.styleProfile?.anchor?.clipId
                  return (
                    <div key={row.clipId} className="rounded border border-zinc-800 bg-zinc-950/60 p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-[10px] text-zinc-200">{row.clipName}{isAnchor ? ' · anchor' : ''}</span>
                        <button
                          type="button"
                          disabled={isAnchor || !project.settings.styleProfile?.anchor}
                          aria-pressed={row.actor}
                          aria-label={`Compare ${row.clipName} as an actor`}
                          onClick={() => setActorClipIds((ids) => ids.includes(row.clipId) ? ids.filter((id) => id !== row.clipId) : [...ids, row.clipId])}
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-400 disabled:opacity-50 ${row.actor ? 'border-teal-600 text-teal-300' : 'border-zinc-700 text-zinc-500 hover:text-zinc-200'}`}
                        >Actor</button>
                      </div>
                      <p className="mt-0.5 font-mono text-[9px] text-zinc-500">
                        {row.width === null ? 'Empty frame' : `${row.width}×${row.height}px · ground ${row.groundMargin}px · ${row.outline}`}
                      </p>
                      {row.issues.length === 0 ? <p className="mt-0.5 text-[9px] text-emerald-400">No technical drift detected</p> : row.issues.map((issue) => <p key={issue} className="mt-0.5 text-[9px] text-amber-300">• {issue}</p>)}
                    </div>
                  )
                })}
              </div>
            </details>
          )}

          {/* destination */}
          <div className="space-y-1 rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wide text-zinc-400">
              <FolderDown className="h-3 w-3" /> Destination
            </div>
            <p className="font-mono text-[10px] leading-relaxed text-zinc-400">
              {desktop
                ? 'Native dialog — save as one file, or pick a folder for multi-file exports.'
                : 'Web prototype — files go to your browser downloads folder.'}
            </p>
            {desktop && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <Label htmlFor="exp-overwrite" className="font-mono text-xs text-zinc-300">
                  Overwrite existing files
                </Label>
                <Switch id="exp-overwrite" checked={overwrite} onCheckedChange={setOverwrite} />
              </div>
            )}
          </div>

          </section>
        </div>

        {/* Sticky export footer — always pinned & bounded even with 50+ clips */}
        <div className="shrink-0 min-w-0 space-y-2 border-t border-zinc-800/80 bg-zinc-950/95 px-5 py-3">
          {filesExpanded && planned.ok && namesPreview.length > 2 && (
            <div className="pixelforge-scroll max-h-28 overflow-y-auto rounded border border-zinc-800 bg-zinc-900/70 p-2 font-mono text-[10px] text-zinc-300">
              <div className="grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-2">
                {namesPreview.map((name) => (
                  <div key={name} className="truncate" title={name}>
                    {name}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-0.5">
              {!planned.ok ? (
                <p className="font-mono text-[10px] leading-relaxed text-red-400" role="alert">
                  {planned.message}
                </p>
              ) : (
                <div className="flex min-w-0 items-center gap-2 font-mono text-[10px] text-zinc-300">
                  <span className="min-w-0 truncate" title={namesPreview.join('\n')}>
                    {namesPreview.length} file{namesPreview.length > 1 ? 's' : ''}:{' '}
                    {namesPreview.slice(0, 2).join(', ')}
                    {namesPreview.length > 2 ? ` +${namesPreview.length - 2} more` : ''}
                  </span>
                  {namesPreview.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setFilesExpanded((v) => !v)}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[9px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    >
                      {filesExpanded ? (
                        <>
                          Hide <ChevronDown className="size-2.5" />
                        </>
                      ) : (
                        <>
                          List <ChevronUp className="size-2.5" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
              <p className="flex items-center gap-1 font-mono text-[10px] text-zinc-500">
                <FileImage className="h-3 w-3 shrink-0" /> Files never overwrite silently — conflicts are reported before writing.
              </p>
            </div>
            <Button
              className="h-9 shrink-0 bg-teal-600 px-5 font-mono text-xs text-white hover:bg-teal-500"
              onClick={run}
              disabled={exportDisabled}
            >
              {busy ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <LayoutGrid className="mr-1.5 h-4 w-4" />
              )}
              Export {planned.ok ? `${planned.plan.artifacts.length} file${planned.plan.artifacts.length > 1 ? 's' : ''}` : 'assets'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
