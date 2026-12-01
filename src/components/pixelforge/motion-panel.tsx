// PixelForge AI — Motion Composer panel (Task 10, v3.1 §4.1).
//
// Deterministic part-based animation workflow:
//   Select source clip + anchor frame → Tag parts (marquee or manual rect,
//   regions never cuts) → Pick preset (Idle/Walk/Run/Attack/Jump) →
//   Adjust parameters → Preview (pure plan, NEVER committed until Accept) →
//   QA warnings → Accept (one undoable bus command) → edit frames as usual.
//
// The preview is the same pure composer the bus command runs — what you
// accept is byte-identical to what you previewed. Nothing here mutates the
// document except the two CommandBus actions (part.set / motion.apply).

'use client'

import {
  analyzeMotionPlan,
  composeFrameRgba,
  MOTION_PARAMS_DEFAULTS,
  MOTION_PRESETS,
  PRESET_IDS,
  planMotion,
  roleKey,
  type MotionParams,
  type MotionPlan,
  type MotionPresetId,
  type PartRect,
  type PresetDef,
  type QAIssue,
} from '@pixelforge/core'
import { useEffect, useRef, useState } from 'react'
import { getActiveClip, useEditor } from '@/lib/pixelforge/store'
import { friendlyError } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import {
  AlertTriangle,
  Crosshair,
  Eraser,
  Info,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'

/** Canonical role names offered for tagging (plan §4.1); custom names allowed. */
const CANONICAL_ROLES = ['head', 'body', 'armL', 'armR', 'legL', 'legR', 'hair'] as const

const PART_COLORS = ['#2ce8f5', '#a7f070', '#ffcd75', '#ef7d57', '#f4f4f4', '#73eff7', '#b13e53', '#38b764']

interface DraftPart {
  name: string
  layerId: string
  rect?: PartRect
}

/** Composited display buffer for one preview frame (plan + static layers). */
function displayBuffer(
  project: Parameters<typeof composeFrameRgba>[0],
  clip: Parameters<typeof composeFrameRgba>[1],
  anchorFrame: Parameters<typeof composeFrameRgba>[2],
  plan: MotionPlan,
  frameIndex: number
): Uint8ClampedArray {
  const cels = { ...anchorFrame.cels }
  for (const [layerId, buf] of Object.entries(plan.frames[frameIndex].cels)) {
    cels[layerId] = { buffer: buf, linked: false }
  }
  return composeFrameRgba(project, clip, { id: anchorFrame.id, durationMs: 0, cels })
}

export function MotionPanel() {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const selection = useEditor((s) => s.selection)
  const rightTab = useEditor((s) => s.rightTab)
  const setRightTab = useEditor((s) => s.setRightTab)
  const setClipParts = useEditor((s) => s.setClipParts)
  const applyMotionPreset = useEditor((s) => s.applyMotionPreset)
  const docVersion = useEditor((s) => s.docVersion)
  const { toast } = useToast()
  const isMotionVisible = rightTab === 'motion'

  const clip = getActiveClip({ project, activeClipId })
  const layerId = clip.layers.at(-1)?.id ?? ''

  // --- source / parts state ------------------------------------------------
  const [anchorIndex, setAnchorIndex] = useState(0)
  const [draftName, setDraftName] = useState('body')
  const [draftRect, setDraftRect] = useState<PartRect>({ x: 8, y: 8, w: 16, h: 16 })
  const [draftWholeLayer, setDraftWholeLayer] = useState(false)
  const [dirtyDraft, setDirtyDraft] = useState(false)

  // --- preview state (declared before the sync effect reads setPlan) --------
  const [plan, setPlan] = useState<MotionPlan | null>(null)
  const [issues, setIssues] = useState<QAIssue[]>([])
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1)
  const [previewIdx, setPreviewIdx] = useState(0)
  const [showOverlay, setShowOverlay] = useState(true)
  const [targetMode, setTargetMode] = useState<'new' | 'overwrite'>('new')
  const [newClipName, setNewClipName] = useState('idle-1')

  // leaving the Motion panel (or unmounting the studio) clears the timeline
  // QA badges coming from the live plan preview + on-canvas draft part boxes
  useEffect(() => {
    return () => {
      useEditor.getState().setMotionPreviewIssues([])
      useEditor.getState().setMotionDraftParts([])
    }
  }, [])

  // draft parts start as a copy of the committed clip parts; draft state is
  // reset whenever the clip or the document changes (render-time adjustment —
  // the React-endorsed pattern for derived-state resets, no sync effect)
  const [draftParts, setDraftParts] = useState<DraftPart[]>(() =>
    clip.parts.map((p) => ({ name: p.name, layerId: p.layerId, ...(p.rect ? { rect: { ...p.rect } } : {}) }))
  )
  const syncKey = `${clip.id}:${docVersion}`
  const [lastSyncKey, setLastSyncKey] = useState(syncKey)
  if (lastSyncKey !== syncKey) {
    setLastSyncKey(syncKey)
    setDraftParts(clip.parts.map((p) => ({ name: p.name, layerId: p.layerId, ...(p.rect ? { rect: { ...p.rect } } : {}) })))
    setDirtyDraft(false)
    setAnchorIndex((i) => Math.min(i, clip.frames.length - 1))
    setPlan(null)
  }

  useEffect(() => {
    useEditor.getState().setMotionDraftParts(draftParts)
  }, [draftParts])

  // --- preset state ----------------------------------------------------------
  const [presetId, setPresetId] = useState<MotionPresetId>('idle')
  // play-once default for attack/jump/death (matches preset.playOnceSuggested)
  const [loopMode, setLoopMode] = useState<'forward' | 'reverse' | 'pingpong' | 'once'>(
    presetId === 'attack' || presetId === 'jump' || presetId === 'death' ? 'once' : 'forward'
  )
  const preset: PresetDef = MOTION_PRESETS[presetId]
  const [params, setParams] = useState<MotionParams>({ ...MOTION_PARAMS_DEFAULTS, frameCount: 4 })
  // switching presets snaps frameCount back to the new preset's default
  const [lastPresetId, setLastPresetId] = useState(presetId)
  if (lastPresetId !== presetId) {
    setLastPresetId(presetId)
    setParams((p) => ({ ...p, frameCount: preset.defaultFrameCount }))
  }

  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const stripRefs = useRef<Array<HTMLCanvasElement | null>>([])

  const anchorFrame = clip.frames[Math.min(anchorIndex, clip.frames.length - 1)]

  // --- preview rendering -----------------------------------------------------
  // plain function — the React Compiler memoizes; no hand-rolled dep arrays
  const renderPlan = () => {
    if (!anchorFrame) return
    // the composer reads the SAVED clip parts — silently previewing without
    // unsaved draft edits would surprise ("my new part didn't animate")
    if (dirtyDraft) {
      toast({ title: 'Draft parts not saved', description: 'Preview uses the SAVED parts — press "Save parts" to include your edits.' })
    }
    let p: MotionPlan
    try {
      p = planMotion(project, clip, { preset: presetId, params, anchorFrameIndex: anchorIndex })
    } catch (err) {
      toast({ title: 'Preview failed', description: friendlyError(err), variant: 'destructive' })
      return
    }
    setPlan(p)
    const planIssues = analyzeMotionPlan(project, clip, p)
    setIssues(planIssues)
    // Phase-1 Task 10 QA: mirror plan issues into the store so the timeline
    // can badge the affected source frames while the preview is live
    useEditor.getState().setMotionPreviewIssues(planIssues)
    setPreviewIdx(0)
    setPlaying(true) // show the motion immediately — pause is one click away
    // the suggested clip name follows the preset; the user can still edit it
    // before accepting (every fresh preview resets it)
    setNewClipName(`${presetId}-${project.clips.length}`)
  }

  // draw the source canvas (anchor composite + part rects overlay) — skipped while tab is hidden
  useEffect(() => {
    if (!isMotionVisible) return
    const canvas = sourceCanvasRef.current
    if (!canvas || !anchorFrame) return
    canvas.width = project.width
    canvas.height = project.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const rgba = composeFrameRgba(project, clip, anchorFrame)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), project.width, project.height), 0, 0)
    if (!showOverlay) return
    // part rects (1px, color per part) + ground line + center axis
    draftParts.forEach((p, i) => {
      const r = p.rect ?? { x: 0, y: 0, w: project.width, h: project.height }
      ctx.strokeStyle = PART_COLORS[i % PART_COLORS.length]
      ctx.lineWidth = 1
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1)
    })
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.55)'
    ctx.beginPath()
    ctx.moveTo(0, project.height - 0.5)
    ctx.lineTo(project.width, project.height - 0.5)
    ctx.moveTo(project.width / 2 + 0.5, 0)
    ctx.lineTo(project.width / 2 + 0.5, project.height)
    ctx.stroke()
  }, [isMotionVisible, project, clip, anchorFrame, draftParts, showOverlay, docVersion])

  // draw the current preview frame (only when Motion tab is visible)
  useEffect(() => {
    if (!isMotionVisible || !plan || !previewCanvasRef.current) return
    const canvas = previewCanvasRef.current
    canvas.width = project.width
    canvas.height = project.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const rgba = displayBuffer(project, clip, anchorFrame, plan, previewIdx)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), project.width, project.height), 0, 0)
    // preview frame part rects at their OFFSET positions (visual debugging)
    if (showOverlay) {
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.55)'
      ctx.beginPath()
      ctx.moveTo(0, project.height - 0.5)
      ctx.lineTo(project.width, project.height - 0.5)
      ctx.stroke()
    }
  }, [isMotionVisible, plan, previewIdx, showOverlay, docVersion, project, clip, anchorFrame])

  // draw the strip thumbnails ONLY when the plan or document changes (never on every previewIdx playback tick!)
  useEffect(() => {
    if (!isMotionVisible || !plan) return
    plan.frames.forEach((_f, i) => {
      const c = stripRefs.current[i]
      if (!c) return
      c.width = project.width
      c.height = project.height
      const cctx = c.getContext('2d')
      if (!cctx) return
      const r = displayBuffer(project, clip, anchorFrame, plan, i)
      cctx.putImageData(new ImageData(new Uint8ClampedArray(r), project.width, project.height), 0, 0)
    })
  }, [isMotionVisible, plan, docVersion, project, clip, anchorFrame])

  // playback timer (clip fps; paused when Motion tab is hidden or window is hidden)
  useEffect(() => {
    if (!isMotionVisible || !playing || !plan || plan.frames.length <= 1) return
    const ms = Math.max(30, Math.round((1000 / clip.fps) / speed))
    let curIdx = previewIdx
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      const next = curIdx + 1
      if (next >= plan.frames.length) {
        if (preset.playOnceSuggested) {
          setPlaying(false)
          return
        }
        curIdx = 0
      } else {
        curIdx = next
      }
      setPreviewIdx(curIdx)
    }, ms)
    return () => clearInterval(t)
  }, [isMotionVisible, playing, plan, clip.fps, preset, speed])

  // --- actions -----------------------------------------------------------------
  const addDraftPart = () => {
    const name = draftName.trim()
    if (!name) return
    if (draftParts.some((p) => roleKey(p.name) === roleKey(name))) {
      toast({ title: 'Duplicate part name', description: `A part named "${name}" already exists — names are roles.`, variant: 'destructive' })
      return
    }
    if (draftParts.length >= 32) {
      toast({ title: 'Too many parts', description: 'At most 32 parts per clip.', variant: 'destructive' })
      return
    }
    setDraftParts((ps) => [...ps, { name, layerId, ...(draftWholeLayer ? {} : { rect: { ...draftRect } }) }])
    setDirtyDraft(true)
  }

  const useSelectionAsRect = () => {
    if (!selection) {
      toast({ title: 'No selection', description: 'Drag a marquee on the canvas first, then press "Use selection".', variant: 'destructive' })
      return
    }
    setDraftRect({ ...selection })
    setDraftWholeLayer(false)
  }

  const saveParts = () => {
    if (!setClipParts(clip.id, draftParts.map((p) => ({ ...p })))) return
    setDirtyDraft(false)
    toast({ title: 'Parts saved', description: `${draftParts.length} part${draftParts.length === 1 ? '' : 's'} tagged on "${clip.name}".` })
  }

  const autoDetectParts = () => {
    if (!anchorFrame || !layerId) return
    const W = project.width
    const H = project.height
    const rgba = composeFrameRgba(project, clip, anchorFrame)
    let minX = W
    let minY = H
    let maxX = -1
    let maxY = -1
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (rgba[(y * W + x) * 4 + 3] > 0) {
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX < minX || maxY < minY) {
      minX = Math.floor(W * 0.2)
      minY = Math.floor(H * 0.15)
      maxX = Math.max(minX + 3, Math.floor(W * 0.8) - 1)
      maxY = Math.max(minY + 5, Math.floor(H * 0.85) - 1)
    }
    const clampR = (x: number, y: number, w: number, h: number): PartRect => {
      const cx = Math.max(0, Math.min(W - 1, Math.round(x)))
      const cy = Math.max(0, Math.min(H - 1, Math.round(y)))
      const cw = Math.max(1, Math.min(W - cx, Math.round(w)))
      const ch = Math.max(1, Math.min(H - cy, Math.round(h)))
      return { x: cx, y: cy, w: cw, h: ch }
    }
    const boxW = Math.max(4, maxX - minX + 1)
    const boxH = Math.max(6, maxY - minY + 1)
    const headH = Math.max(1, Math.round(boxH * 0.35))
    const bodyY = Math.min(H - 2, minY + headH)
    const bodyH = Math.max(1, Math.round(boxH * 0.35))
    const legY = Math.min(H - 1, bodyY + bodyH)
    const legH = Math.max(1, maxY + 1 - legY)
    const armW = Math.max(1, Math.round(boxW * 0.25))
    const midW = Math.max(1, boxW - armW * 2)
    const halfW = Math.max(1, Math.floor(boxW / 2))

    const detected: DraftPart[] = [
      { name: 'head', layerId, rect: clampR(minX + Math.floor(boxW * 0.15), minY, Math.max(2, Math.round(boxW * 0.7)), headH) },
      { name: 'body', layerId, rect: clampR(minX + armW, bodyY, midW, bodyH) },
      { name: 'armL', layerId, rect: clampR(minX, bodyY, armW, bodyH) },
      { name: 'armR', layerId, rect: clampR(minX + boxW - armW, bodyY, armW, bodyH) },
      { name: 'legL', layerId, rect: clampR(minX, legY, halfW, legH) },
      { name: 'legR', layerId, rect: clampR(minX + halfW, legY, Math.max(1, boxW - halfW), legH) },
    ]
    setDraftParts(detected)
    if (setClipParts(clip.id, detected.map((p) => ({ ...p })))) {
      setDirtyDraft(false)
      toast({
        title: '6 parts auto-detected & saved',
        description: `Silhouette (${boxW}×${boxH}px) split into head, body, armL, armR, legL, legR.`,
      })
    } else {
      setDirtyDraft(true)
    }
  }

  const accept = () => {
    if (!plan) return
    const target =
      targetMode === 'new'
        ? ({
            kind: 'new',
            name: newClipName.trim() || `${presetId}-clip`,
            fps: clip.fps,
            loop: loopMode !== 'once',
            ...(loopMode !== 'once' ? { loopMode } : { loopMode: 'forward' as const }),
          } as const)
        : ({ kind: 'existing', clipId: clip.id, overwrite: true } as const)
    const createdClipId = applyMotionPreset({
      sourceClipId: clip.id,
      preset: presetId,
      params: { amplitude: params.amplitude, frameCount: plan.report.frameCount, gapFill: params.gapFill, smear: params.smear },
      anchorFrameIndex: anchorIndex,
      target,
    })
    if (!createdClipId) return
    const skipped = plan.report.skipped.length
    toast({
      title: 'Motion applied',
      description:
        targetMode === 'new'
          ? `New clip "${target.kind === 'new' ? target.name : ''}" created with ${plan.report.frameCount} frames.${skipped ? ` ${skipped} absent role(s) skipped.` : ''}`
          : `${plan.report.frameCount} frame${plan.report.frameCount === 1 ? '' : 's'} of "${clip.name}" rewritten (undoable).`,
    })
    setPlan(null)
    setIssues([])
    useEditor.getState().setMotionPreviewIssues([])
    setPlaying(false)
    if (targetMode === 'new' && createdClipId) {
      const st = useEditor.getState()
      const created = st.project.clips.find((c) => c.id === createdClipId)
      useEditor.setState({
        activeClipId: createdClipId,
        activeFrameIndex: 0,
        activeLayerId: created?.layers.at(-1)?.id ?? st.activeLayerId,
      })
    }
  }

  // --- dev probe for browser smokes (mirrors window.__pfAi discipline) ----------
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>
    w.__pfMotion = {
      draftParts: () => draftParts.length,
      savedParts: () => clip.parts.map((p) => ({ name: p.name, rect: p.rect ?? null })),
      tagPart: (name: string, rect?: PartRect) =>
        setDraftParts((ps) => [...ps, { name, layerId, ...(rect ? { rect } : {}) }]),
      saveParts,
      selectPreset: (id: string) => {
        if ((PRESET_IDS as string[]).includes(id)) setPresetId(id as MotionPresetId)
      },
      setParam: (k: 'amplitude' | 'frameCount' | 'gapFill' | 'smear', v: number | string | boolean) =>
        setParams((p) => ({ ...p, [k]: v } as MotionParams)),
      preview: renderPlan,
      report: () => plan?.report ?? null,
      issues: () => issues,
      setTarget: (m: 'new' | 'overwrite') => setTargetMode(m),
      accept,
    }
    return () => {
      delete w.__pfMotion
    }
  })

  // --------------------------------------------------------------------------------
  if (!anchorFrame) {
    return <div className="p-4 text-xs text-zinc-500">This clip has no frames.</div>
  }

  return (
    <div className="pixelforge-scroll mx-auto h-full min-h-0 w-full max-w-[520px] space-y-3 overflow-y-auto p-3" data-testid="motion-panel">
      {/* ---------------------------- step 1 · source ---------------------------- */}
      <section aria-label="Source" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-frost-500/15 text-[10px] font-semibold text-frost-300">1</span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Source clip</span>
        </header>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-medium text-zinc-200">{clip.name}</span>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-500">Anchor frame</span>
            <Select value={String(anchorIndex)} onValueChange={(v) => setAnchorIndex(Number(v))}>
              <SelectTrigger className="h-7 w-[70px] text-xs" aria-label="Anchor frame">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-48">
                {clip.frames.map((f, i) => (
                  <SelectItem key={f.id} value={String(i)} className="text-xs">
                    {i + 1}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-zinc-500">
          Every generated frame derives from frame {anchorIndex + 1} · {clip.fps} fps
        </p>
      </section>

      {/* ---------------------------- step 2 · parts ---------------------------- */}
      <section aria-label="Body parts" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center justify-between gap-1">
          <span className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-frost-500/15 text-[10px] font-semibold text-frost-300">2</span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Tag body parts</span>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 rounded-md border-frost-500/40 bg-frost-500/10 px-2 text-[11px] font-medium text-frost-300 hover:bg-frost-500/20"
              onClick={autoDetectParts}
              title="Automatically slice the sprite's silhouette into head, body, arms, and legs"
            >
              <Sparkles className="h-3 w-3" /> Auto-detect
            </Button>
            {dirtyDraft && (
              <>
                <Button size="sm" className="h-7 rounded-md bg-frost-600 px-2.5 text-xs font-medium hover:bg-frost-500" onClick={saveParts}>
                  Save parts
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 rounded-md px-2 text-xs text-zinc-400"
                  onClick={() => {
                    setDraftParts(clip.parts.map((p) => ({ name: p.name, layerId: p.layerId, ...(p.rect ? { rect: { ...p.rect } } : {}) })))
                    setDirtyDraft(false)
                  }}
                >
                  Revert
                </Button>
              </>
            )}
          </div>
        </header>

        {/* source preview with part rects */}
        <div className="mb-2.5 flex gap-2.5">
          <canvas
            ref={sourceCanvasRef}
            className="h-[96px] w-[96px] shrink-0 rounded-lg border border-zinc-700 bg-zinc-950"
            style={{ imageRendering: 'pixelated' }}
            aria-label="Anchor frame with part rectangles"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[11px] leading-snug text-zinc-500">
              Regions only — never cuts. Click a chip to inspect its box.
            </p>
            <div className="flex flex-wrap gap-1">
              {draftParts.map((p, i) => (
                <span
                  key={`${p.name}-${i}`}
                  onClick={() => {
                    setDraftName(p.name)
                    if (p.rect) {
                      setDraftRect({ ...p.rect })
                      setDraftWholeLayer(false)
                    } else {
                      setDraftWholeLayer(true)
                    }
                  }}
                  title={p.rect ? `${p.name}: (${p.rect.x}, ${p.rect.y}) ${p.rect.w}×${p.rect.h} — click to load` : `${p.name}: whole layer`}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:border-frost-500/50"
                >
                  <span className="h-2 w-2 rounded-sm" style={{ background: PART_COLORS[i % PART_COLORS.length] }} />
                  {p.name}
                  <button
                    className="text-zinc-500 hover:text-red-400"
                    aria-label={`Remove part ${p.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setDraftParts((ps) => ps.filter((_, j) => j !== i))
                      setDirtyDraft(true)
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {draftParts.length === 0 && (
                <span className="text-[11px] text-zinc-600">No parts tagged yet — press Auto-detect or drag a selection</span>
              )}
            </div>
          </div>
        </div>

        {/* tag form */}
        <div className="space-y-2.5 rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2.5">
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <div className="min-w-0">
              <Label className="text-[11px] font-medium text-zinc-400">Part name</Label>
              <Select value={draftName} onValueChange={setDraftName}>
                <SelectTrigger className="h-7 w-full min-w-0 text-xs" aria-label="Part name">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-48">
                  {CANONICAL_ROLES.map((r) => (
                    <SelectItem key={r} value={r} className="text-xs">
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0">
              <Label className="text-[11px] font-medium text-zinc-400">Position x / y</Label>
              <div className="flex gap-1">
                <Input
                  className="h-7 font-mono text-[11px]"
                  aria-label="Rect x"
                  type="number"
                  min={0}
                  max={project.width - 1}
                  value={draftRect.x}
                  disabled={draftWholeLayer}
                  onChange={(e) => setDraftRect((r) => ({ ...r, x: Number(e.target.value) }))}
                />
                <Input
                  className="h-7 font-mono text-[11px]"
                  aria-label="Rect y"
                  type="number"
                  min={0}
                  max={project.height - 1}
                  value={draftRect.y}
                  disabled={draftWholeLayer}
                  onChange={(e) => setDraftRect((r) => ({ ...r, y: Number(e.target.value) }))}
                />
              </div>
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <div className="min-w-0">
              <Label className="text-[11px] font-medium text-zinc-400">Width</Label>
              <Input
                className="h-7 font-mono text-[11px]"
                aria-label="Rect width"
                type="number"
                min={1}
                max={project.width}
                value={draftRect.w}
                disabled={draftWholeLayer}
                onChange={(e) => setDraftRect((r) => ({ ...r, w: Number(e.target.value) }))}
              />
            </div>
            <div className="min-w-0">
              <Label className="text-[11px] font-medium text-zinc-400">Height</Label>
              <Input
                className="h-7 font-mono text-[11px]"
                aria-label="Rect height"
                type="number"
                min={1}
                max={project.height}
                value={draftRect.h}
                disabled={draftWholeLayer}
                onChange={(e) => setDraftRect((r) => ({ ...r, h: Number(e.target.value) }))}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" variant="outline" className="h-7 gap-1 rounded-md border-zinc-700 px-2.5 text-xs font-medium hover:border-frost-500 hover:text-frost-300" onClick={useSelectionAsRect}>
              <Square className="h-3 w-3" /> Use selection
            </Button>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Switch checked={draftWholeLayer} onCheckedChange={setDraftWholeLayer} className="scale-90" aria-label="Whole layer part" />
              Whole layer
            </label>
            <Button size="sm" className="h-7 gap-1 rounded-md bg-frost-600 px-2.5 text-xs font-medium hover:bg-frost-500" onClick={addDraftPart}>
              <Plus className="h-3 w-3" /> Tag part
            </Button>
          </div>
        </div>
      </section>

      {/* ---------------------------- step 3 · motion ---------------------------- */}
      <section aria-label="Motion preset" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-frost-500/15 text-[10px] font-semibold text-frost-300">3</span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Pick motion</span>
        </header>
        <div className="mb-2 grid grid-cols-3 gap-1 rounded-lg bg-zinc-800/60 p-1 @[300px]:grid-cols-5">
          {PRESET_IDS.map((id) => (
            <button
              key={id}
              onClick={() => {
                setPresetId(id)
                const p = MOTION_PRESETS[id]
                if (p.playOnceSuggested) setLoopMode('once')
                else if (loopMode === 'once') setLoopMode('forward')
              }}
              aria-pressed={presetId === id}
              className={`rounded-md px-1 py-1.5 text-[11px] font-medium capitalize transition-all ${
                presetId === id
                  ? 'bg-frost-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-200'
              }`}
            >
              {id}
            </button>
          ))}
        </div>
        <p className="mb-2.5 text-[11px] leading-snug text-zinc-500">{preset.description}</p>

        <div className="grid min-w-0 grid-cols-1 gap-2 @min-[340px]:grid-cols-2">
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Frames</Label>
            <Select
              value={String(params.frameCount || preset.defaultFrameCount)}
              onValueChange={(v) => setParams((p) => ({ ...p, frameCount: Number(v) }))}
            >
              <SelectTrigger className="h-7 w-full min-w-0 text-xs" aria-label="Frame count">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {preset.frameCounts.map((n) => (
                  <SelectItem key={n} value={String(n)} className="text-xs">
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Gap fill</Label>
            <Select
              value={params.gapFill}
              onValueChange={(v) => setParams((p) => ({ ...p, gapFill: v as MotionParams['gapFill'] }))}
            >
              <SelectTrigger className="h-7 w-full min-w-0 text-xs" aria-label="Gap fill mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-xs">none</SelectItem>
                <SelectItem value="edge-extend" className="text-xs">edge-extend</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="mt-2.5">
          <Label className="flex items-center justify-between text-[11px] font-medium text-zinc-400">
            Amplitude <span className="font-mono text-frost-300">{params.amplitude.toFixed(2)}×</span>
          </Label>
          <Slider
            value={[params.amplitude]}
            min={0.25}
            max={3}
            step={0.25}
            onValueChange={([v]) => setParams((p) => ({ ...p, amplitude: v }))}
            aria-label="Amplitude"
            className="mt-1.5"
          />
        </div>
        {presetId === 'attack' && (
          <label className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-400">
            1-px smear frame (swing)
            <Switch checked={params.smear} onCheckedChange={(v) => setParams((p) => ({ ...p, smear: v }))} aria-label="Smear frame" />
          </label>
        )}
        {preset.playOnceSuggested && (
          <p className="mt-2.5 text-[11px] leading-snug text-amber-400/90">
            {preset.label} plays once — turn the clip loop off for correct playback.
          </p>
        )}

        <div className="mt-3 flex gap-2">
          <Button className="h-8 flex-1 gap-1.5 rounded-md bg-frost-600 text-xs font-medium hover:bg-frost-500" onClick={renderPlan}>
            <Play className="h-3.5 w-3.5" /> Generate preview
          </Button>
          <Button
            variant={showOverlay ? 'secondary' : 'ghost'}
            size="icon"
            className={`h-8 w-8 shrink-0 rounded-md ${showOverlay ? 'bg-frost-500/15 text-frost-300 ring-1 ring-frost-500/40' : 'text-zinc-400'}`}
            onClick={() => setShowOverlay((v) => !v)}
            aria-pressed={showOverlay}
            aria-label={showOverlay ? 'Hide anchor guides' : 'Show anchor guides'}
            title="Anchor guides: ground line + center axis + part rects"
          >
            <Crosshair className="h-4 w-4" />
          </Button>
        </div>
      </section>

      {/* ---------------------------- step 4 · preview & commit ---------------------------- */}
      {plan && (
        <section aria-label="Preview" className="rounded-xl border border-frost-700/50 bg-zinc-900/60 p-3">
          <header className="mb-2.5 flex flex-wrap items-center justify-between gap-y-1">
            <span className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-frost-500/15 text-[10px] font-semibold text-frost-300">4</span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Preview</span>
              <span className="rounded-full bg-zinc-800/80 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">not committed</span>
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 rounded-md text-zinc-300 hover:text-frost-300"
                onClick={() => setPlaying((v) => !v)}
                aria-label={playing ? 'Pause preview' : 'Play preview'}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </Button>
              <span className="font-mono text-[10px] text-zinc-500">
                {previewIdx + 1}/{plan.frames.length}
              </span>
              <div className="ml-auto flex items-center gap-0.5" role="group" aria-label="Preview speed">
                {([0.5, 1, 2] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSpeed(s)}
                    aria-pressed={speed === s}
                    className={`h-5 rounded px-1 font-mono text-[9px] ${
                      speed === s ? 'bg-frost-900/40 text-frost-300 ring-1 ring-frost-500/40' : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {s === 0.5 ? '½×' : `${s}×`}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    if (!plan || !anchorFrame) return
                    const { width: W, height: H } = project
                    const strip = document.createElement('canvas')
                    strip.width = W * plan.frames.length
                    strip.height = H
                    const sctx = strip.getContext('2d')
                    if (!sctx) return
                    plan.frames.forEach((_, i) => {
                      const rgba = displayBuffer(project, clip, anchorFrame, plan, i)
                      const fc = document.createElement('canvas')
                      fc.width = W
                      fc.height = H
                      fc.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), W, H), 0, 0)
                      sctx.drawImage(fc, i * W, 0)
                    })
                    strip.toBlob((blob) => {
                      if (!blob) return
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `${clip.name}-${presetId}-strip.png`
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(url), 4000)
                    }, 'image/png')
                  }}
                  className="h-5 rounded px-1 font-mono text-[9px] text-zinc-500 hover:text-zinc-300"
                  aria-label="Download preview frames as a spritesheet strip"
                  title="Download frames as a spritesheet strip (PNG)"
                >
                  ⬇ strip
                </button>
              </div>
            </div>
          </header>

          <div className="flex flex-wrap items-start gap-2.5">
            <figure className="shrink-0">
              <canvas
                ref={previewCanvasRef}
                className="h-[96px] w-[96px] rounded-lg border border-zinc-700 bg-zinc-950"
                style={{ imageRendering: 'pixelated' }}
                aria-label={`Generated frame ${previewIdx + 1}`}
              />
              <figcaption className="mt-1 text-center text-[10px] font-medium text-frost-400/90">generated</figcaption>
            </figure>
            <figure className="shrink-0">
              <canvas
                className="h-[96px] w-[96px] rounded-lg border border-zinc-800 bg-zinc-950"
                style={{ imageRendering: 'pixelated' }}
                ref={(c) => {
                  // static source thumbnail for A/B compare
                  if (c && anchorFrame) {
                    c.width = project.width
                    c.height = project.height
                    const ctx = c.getContext('2d')
                    if (ctx) {
                      ctx.putImageData(
                        new ImageData(new Uint8ClampedArray(composeFrameRgba(project, clip, anchorFrame)), project.width, project.height),
                        0,
                        0
                      )
                    }
                  }
                }}
                aria-label="Source anchor frame"
              />
              <figcaption className="mt-1 text-center text-[10px] font-medium text-zinc-500">source</figcaption>
            </figure>
            <div className="pixelforge-scroll flex w-full min-w-0 items-center gap-1.5 overflow-x-auto pb-1">
              {plan.frames.map((_, i) => (
                <button key={i} onClick={() => { setPreviewIdx(i); setPlaying(false) }} aria-label={`Show frame ${i + 1}`} className="shrink-0">
                  <canvas
                    ref={(c) => { stripRefs.current[i] = c }}
                    className={`h-[52px] w-[52px] rounded-md border bg-zinc-950 ${i === previewIdx ? 'border-frost-400' : 'border-zinc-800'}`}
                    style={{ imageRendering: 'pixelated' }}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* QA issues */}
          <ul className="mt-2.5 space-y-1" aria-label="Quality checks">
            {issues.map((iss, i) => (
              <li key={`${iss.code}-${i}`} className={`flex items-start gap-1.5 rounded-md px-2 py-1.5 text-[11px] leading-snug ${iss.level === 'warning' ? 'bg-amber-500/10 text-amber-300' : 'bg-zinc-800/60 text-zinc-400'}`}>
                {iss.level === 'warning' ? <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> : <Info className="mt-0.5 h-3 w-3 shrink-0" />}
                <span>{iss.message}</span>
              </li>
            ))}
            {issues.length === 0 && (
              <li className="flex items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-300">
                <Info className="h-3 w-3" /> QA clean — no flicker, gaps or overlap issues detected.
              </li>
            )}
            {plan.report.skipped.length > 0 && (
              <li className="flex items-center gap-1.5 rounded-md bg-zinc-800/60 px-2 py-1.5 text-[11px] text-zinc-400">
                <Info className="h-3 w-3 shrink-0" />
                <span>Skipped: {plan.report.skipped.map((s) => s.role).join(', ')} — not tagged on this clip</span>
              </li>
            )}
          </ul>

          {/* commit target */}
          <div className="mt-3 space-y-2.5 rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Apply to</p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
                <input type="radio" checked={targetMode === 'new'} onChange={() => setTargetMode('new')} className="accent-frost-500" />
                New clip
              </label>
              {targetMode === 'new' && (
                <Input
                  className="h-7 flex-1 rounded-md text-xs"
                  value={newClipName}
                  onChange={(e) => setNewClipName(e.target.value)}
                  aria-label="New clip name"
                  placeholder="clip name"
                />
              )}
            </div>
            <label className="flex items-start gap-1.5 text-[11px] leading-snug text-zinc-300">
              <input type="radio" checked={targetMode === 'overwrite'} onChange={() => setTargetMode('overwrite')} className="mt-0.5 accent-frost-500" />
              <span>
                Overwrite {Math.min(plan.report.frameCount, clip.frames.length)} frame
                {Math.min(plan.report.frameCount, clip.frames.length) === 1 ? '' : 's'} of "{clip.name}"
                <span className="block text-zinc-500">
                  extra frames stay untouched, missing frames become holds
                </span>
              </span>
            </label>
            {targetMode === 'new' && (
              <div className="flex items-center gap-1.5">
                <span className="w-14 shrink-0 font-mono text-[10px] text-zinc-400">LOOP</span>
                <Select value={loopMode} onValueChange={(v) => setLoopMode(v as 'forward' | 'reverse' | 'pingpong' | 'once')}>
                  <SelectTrigger size="sm" aria-label="New clip looping" className="h-7 w-full border-zinc-800 bg-zinc-900 font-mono text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="forward" className="font-mono text-[11px]">forward · loop</SelectItem>
                    <SelectItem value="reverse" className="font-mono text-[11px]">reverse · loop</SelectItem>
                    <SelectItem value="pingpong" className="font-mono text-[11px]">ping-pong · loop</SelectItem>
                    <SelectItem value="once" className="font-mono text-[11px]">play once</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button className="h-8 min-w-0 flex-1 rounded-md bg-frost-600 text-xs font-medium hover:bg-frost-500" onClick={accept}>
              Accept &amp; create {targetMode === 'new' ? 'clip' : 'frames'}
            </Button>
            <Button
              variant="ghost"
              className="h-8 gap-1 rounded-md px-3 text-xs text-zinc-400 hover:text-red-400"
              onClick={() => { setPlan(null); setIssues([]); setPlaying(false) }}
            >
              <Eraser className="h-3.5 w-3.5" /> Discard
            </Button>
          </div>
        </section>
      )}

      <p className="hidden px-1 text-[10px] leading-snug text-zinc-600 @min-[380px]:block">
        Deterministic composer · integer pixels · no interpolation · source colors preserved
      </p>
    </div>
  )
}
