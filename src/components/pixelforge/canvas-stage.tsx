// PixelForge AI — pixel canvas stage
// Deterministic Canvas 2D rendering: composite → scaled draw with smoothing
// off, checkerboard backdrop, pixel grid, onion skin, hover cursor, zoom/pan.

'use client'

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DEFAULT_NORMALIZE2_OPTIONS,
  ONION_MAX,
  applyShadeBrush,
  applyShadeLine,
  drawDitherGradientPixels,
  drawLineWrapped,
  floodFillDither,
  hitTestVectorShapes,
  magicWandBounds,
  normalizeV2,
  pixelPerfectStroke,
  stampBrushWrapped,
  stampTileOntoBuffer,
  uid,
  wrapCoord,
  type PixelPerfectState,
  type ShadeMode,
  type VectorShape,
} from '@pixelforge/core'
import { useEditor, getActiveClip, getActiveFrame, MIN_ZOOM, MAX_ZOOM } from '@/lib/pixelforge/store'
import {
  computeAnchoredZoom,
  computeCenteredZoomViewport,
  computeFitViewport,
  computeSafeStageRect,
  computeSmartPanForBBox,
} from '@/lib/pixelforge/viewport'
import { useIsMobile } from '@/components/pixelforge/use-is-mobile'
import { useToast } from '@/hooks/use-toast'
import { friendlyError } from '@/lib/utils'
import { hexToRgba } from '@/lib/pixelforge/color'
import {
  stampBrush,
  stampCustomBuffer,
  drawLinePixels,
  drawRectPixels,
  drawEllipsePixels,
  floodFill,
  moveBuffer,
} from '@/lib/pixelforge/pixels'
import {
  composeSelectionMove,
  rectFromPoints,
  pointInSelection,
  shiftRectClamped,
} from '@/lib/pixelforge/selection-ops'
import { drawFrame, type OnionGhost } from '@/lib/pixelforge/render'
import { useAppSettings } from '@/lib/pixelforge/settings'
import type { SelectionRect, StrokeHandle } from '@/lib/pixelforge/store'
import type { ToolId } from '@/lib/pixelforge/types'
import { PreviewOverlay } from '@/components/pixelforge/preview-overlay'
import { ViewToolbar } from '@/components/pixelforge/view-toolbar'
import { ToolOptionsBar } from '@/components/pixelforge/tool-options-bar'
import { AiLiveCanvasOverlay, AiLiveStatusPill } from '@/components/pixelforge/ai-live-overlay'
import {
  composeProgressiveReveal,
  finishActiveReveals,
  getAiActivitySnapshot,
  isAiAutoFollow,
  subscribeAiActivity,
} from '@/lib/pixelforge/ai-live-activity'
import { PalettePanel } from '@/components/pixelforge/palette-panel'
import { ReferenceOverlay } from '@/components/pixelforge/reference-overlay'

// Memoized floating overlays: CanvasStage re-renders on pixel hover moves,
// so wrapping these prevents hover from reconciling 5 unrelated UI panels.
const MemoPreviewOverlay = memo(PreviewOverlay)
const MemoPalettePanel = memo(PalettePanel)
const MemoReferenceOverlay = memo(ReferenceOverlay)
const MemoViewToolbar = memo(ViewToolbar)
const MemoToolOptionsBar = memo(ToolOptionsBar)

// --------------------------------------------------------- free-scale handles
// The marquee selection gets 8 handles (corners + edge midpoints). The dots
// are a visual overlay; the CANVAS hit-tests them in onPointerDown so they
// never block painting, and dragging one resizes the selection square freely
// — on release the content is NN-resampled into the new footprint (scaleTo).

type ScaleHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const HANDLE_ANCHORS: Array<{ id: ScaleHandleId; fx: 0 | 0.5 | 1; fy: 0 | 0.5 | 1 }> = [
  { id: 'nw', fx: 0, fy: 0 },
  { id: 'n', fx: 0.5, fy: 0 },
  { id: 'ne', fx: 1, fy: 0 },
  { id: 'e', fx: 1, fy: 0.5 },
  { id: 'se', fx: 1, fy: 1 },
  { id: 's', fx: 0.5, fy: 1 },
  { id: 'sw', fx: 0, fy: 1 },
  { id: 'w', fx: 0, fy: 0.5 },
]

const HANDLE_CURSOR: Record<ScaleHandleId, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
}

/** The 8 scale-handle points of a rect, in canvas coordinates. */
function handlePoints(r: SelectionRect): Array<{ id: ScaleHandleId; x: number; y: number }> {
  return HANDLE_ANCHORS.map((h) => ({ id: h.id, x: r.x + r.w * h.fx, y: r.y + r.h * h.fy }))
}

/** Shrink a rect into the canvas, never smaller than 1×1. */
function clampSelRect(r: SelectionRect, W: number, H: number): SelectionRect {
  const x = Math.max(0, Math.min(r.x, W - 1))
  const y = Math.max(0, Math.min(r.y, H - 1))
  return {
    x,
    y,
    w: Math.max(1, Math.min(r.x + r.w, W) - x),
    h: Math.max(1, Math.min(r.y + r.h, H) - y),
  }
}

interface Interaction {
  mode: 'paint' | 'shape' | 'move' | 'pan' | 'marquee-create' | 'sel-move' | 'sel-scale' | 'vec-create' | 'vec-handle' | 'vec-move'
  tool?: ToolId
  start: { x: number; y: number }
  last: { x: number; y: number }
  handle?: StrokeHandle
  snapshot?: Uint8ClampedArray
  changed: boolean
  /** paint: which pointer button started the stroke (2 = secondary color) */
  btn?: number
  /** shape: last observed shiftKey state so toggling Shift updates without pixel movement */
  lastShift?: boolean
  /** paint: pixel-perfect freehand state (pencil/eraser, 1px, no mirror) */
  pp?: PixelPerfectState
  /** shade: visited pixel indices so one stroke steps each pixel at most once */
  shadeVisited?: Set<number>
  shadeMode?: ShadeMode
  panStart?: { cx: number; cy: number; panX: number; panY: number }
  /** marquee-create / sel-move / sel-scale */
  selectionStart?: SelectionRect
  /** sel-scale: which handle is being dragged */
  scaleHandle?: ScaleHandleId
  /** sel-move: currently applied pixel offset (committed on pointer-up). */
  moveDx?: number
  moveDy?: number
  /** vector drag state (committed as one undoable cel.setVectors on pointerup) */
  vecBase?: VectorShape[]
  vecShapeId?: string
  vecPointIndex?: number
}

export function CanvasStage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tileWrapRef = useRef<HTMLCanvasElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const offRef = useRef<HTMLCanvasElement | null>(null)
  const revealOffRef = useRef<HTMLCanvasElement | null>(null)
  const revealImageDataRef = useRef<ImageData | null>(null)
  const tileGhostRef = useRef<{ canvas: HTMLCanvasElement; data: Uint8ClampedArray | null; size: number } | null>(null)
  const userMovedViewportRef = useRef(false)
  const paintBoardRef = useRef<((source: HTMLCanvasElement) => void) | null>(null)
  const aiDisplayOverrideRef = useRef(false)
  const lastAutoPannedPulseIdRef = useRef(0)
  const interactionRef = useRef<Interaction | null>(null)
  const wheelZoomRef = useRef<{ factor: number; cx: number; cy: number } | null>(null)
  const wheelZoomRafRef = useRef<number | null>(null)
  const isMobile = useIsMobile()

  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const activeFrameIndex = useEditor((s) => s.activeFrameIndex)
  const zoom = useEditor((s) => s.zoom)
  const panX = useEditor((s) => s.panX)
  const panY = useEditor((s) => s.panY)
  const showGrid = useEditor((s) => s.showGrid)
  const tileSize = useEditor((s) => s.tileSize)
  const tileSnap = useEditor((s) => s.tileSnap)
  const tileGridColor = useEditor((s) => s.tileGridColor)
  const tileStamp = useEditor((s) => s.tileStamp)
  const tileBrush = useEditor((s) => s.tileBrush)
  const tiledWrap = useEditor((s) => s.tiledWrap)
  const onionSkin = useEditor((s) => s.onionSkin)
  const onionOpacity = useAppSettings((s) => s.onionOpacity)
  const onionPrevTint = useAppSettings((s) => s.onionPrevTint)
  const onionNextTint = useAppSettings((s) => s.onionNextTint)
  const tool = useEditor((s) => s.tool)
  const brushSize = useEditor((s) => s.brushSize)
  const brushShape = useEditor((s) => s.brushShape)
  const customBrush = useEditor((s) => s.customBrush)
  const grayscale = useEditor((s) => s.grayscale)
  const [dragOver, setDragOver] = useState(false)
  const dragDepthRef = useRef(0)
  const { toast } = useToast()
  const mirrorX = useEditor((s) => s.mirrorX)
  const mirrorY = useEditor((s) => s.mirrorY)
  const rightTab = useEditor((s) => s.rightTab)
  const motionDraftParts = useEditor((s) => s.motionDraftParts)
  const craftPins = useEditor((s) => s.craftPins)
  const ellipseFilled = useEditor((s) => s.ellipseFilled)
  const selectedVectorId = useEditor((s) => s.selectedVectorId)
  const activeLayerId = useEditor((s) => s.activeLayerId)
  const selection = useEditor((s) => s.selection)
  const playing = useEditor((s) => s.playing)
  const renderTick = useEditor((s) => s.renderTick)
  const hover = useEditor((s) => s.hover)
  const loadEpoch = useEditor((s) => s.loadEpoch)
  const fitEpoch = useEditor((s) => s.fitEpoch)
  const zoomByRequest = useEditor((s) => s.zoomByRequest)
  const centerZoomRequest = useEditor((s) => s.centerZoomRequest)
  const paletteOpen = useEditor((s) => s.paletteOpen)
  const [hoveredScaleHandle, setHoveredScaleHandle] = useState<ScaleHandleId | null>(null)
  // marching-ants animation phase (ref-driven to avoid 8fps React re-renders of CanvasStage)
  const antsPhaseRef = useRef(0)
  // free-scale draft: the in-progress selection rect while a scale handle is
  // being dragged (drives the ants overlay; commits as ONE scaleTo op on
  // release). The ref mirrors the state so pointerup reads the latest value.
  const [scaleDraft, setScaleDraft] = useState<SelectionRect | null>(null)
  const scaleDraftRef = useRef<SelectionRect | null>(null)
  // vector drag draft: live preview while dragging a handle or drawing a new
  // pixel-perfect vector shape; commits as ONE undoable cel.setVectors on release.
  const [vectorDraft, setVectorDraft] = useState<VectorShape[] | null>(null)
  const vectorDraftRef = useRef<VectorShape[] | null>(null)
  // true when the composited active frame is fully transparent — we show a
  // "this frame is empty" hint so a blank canvas is never mistaken for lost
  // pixel data (top user confusion after adding an empty frame)
  const [frameEmpty, setFrameEmpty] = useState(false)

  // zoom anchored at the safe-area center (buttons & +/- shortcuts keep canvas centered)
  const zoomBy = useCallback(
    (factor: number) => {
      userMovedViewportRef.current = true
      const st = useEditor.getState()
      const container = containerRef.current
      if (!container) {
        st.setZoom(st.zoom * factor)
        return
      }
      const rect = container.getBoundingClientRect()
      const safe = computeSafeStageRect({
        stageW: rect.width,
        stageH: rect.height,
        paletteOpen: st.paletteOpen,
        isMobile,
      })
      const next = computeAnchoredZoom({
        zoom: st.zoom,
        panX: st.panX,
        panY: st.panY,
        nextZoom: st.zoom * factor,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        anchorX: safe.left + safe.width / 2,
        anchorY: safe.top + safe.height / 2,
      })
      useEditor.setState(next)
    },
    [isMobile],
  )

  useEffect(() => {
    if (!zoomByRequest) return
    zoomBy(zoomByRequest.factor)
  }, [zoomByRequest, zoomBy])

  const { width: W, height: H } = project

  useLayoutEffect(() => {
    if (!centerZoomRequest) return
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const st = useEditor.getState()
    const next = computeCenteredZoomViewport({
      stageW: rect.width,
      stageH: rect.height,
      canvasW: W,
      canvasH: H,
      zoom: centerZoomRequest.zoom,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: st.paletteOpen,
      isMobile,
    })
    if (!next) return
    userMovedViewportRef.current = true
    useEditor.setState({ ...next, centerZoomRequest: null })
  }, [centerZoomRequest, W, H, isMobile])
  const activeClipForOverlay = getActiveClip({ project, activeClipId })
  const activeFrameForOverlay =
    activeClipForOverlay.frames[Math.min(activeFrameIndex, activeClipForOverlay.frames.length - 1)] ??
    activeClipForOverlay.frames[0]
  const activeFrameId = activeFrameForOverlay?.id ?? ''

  // ------------------------------------------------------------- composite
  useEffect(() => {
    if (!offRef.current) offRef.current = document.createElement('canvas')
    const off = offRef.current
    if (off.width !== W || off.height !== H) {
      off.width = W
      off.height = H
    }
    const ctx = off.getContext('2d')
    if (!ctx) return
    const st = useEditor.getState()
    const clip = getActiveClip(st)
    const len = clip.frames.length
    const idx = Math.min(activeFrameIndex, len - 1)
    const frame = clip.frames[idx]
    if (!frame) {
      ctx.clearRect(0, 0, W, H)
      return
    }
    // Onion skin (Task 6 §4): prev/next counts are DOCUMENT settings
    // (undoable via settings.setOnion); opacity + tints are view prefs.
    // Ghosts wrap the loop seam only when the clip actually loops.
    const ghosts: OnionGhost[] = []
    if (onionSkin && len > 1) {
      const { prev: prevCount, next: nextCount } = st.project.settings.onion
      for (let d = 1; d <= Math.min(prevCount, ONION_MAX); d++) {
        const i = idx - d
        if (i < 0 && !clip.loop) break
        const f = clip.frames[((i % len) + len) % len]
        if (f && f !== frame) {
          ghosts.push({ frame: f, depth: d - 1, dir: 'prev', tint: onionPrevTint, opacity: onionOpacity })
        }
      }
      for (let d = 1; d <= Math.min(nextCount, ONION_MAX); d++) {
        const i = idx + d
        if (i > len - 1 && !clip.loop) break
        const f = clip.frames[i % len]
        if (f && f !== frame) {
          ghosts.push({ frame: f, depth: d - 1, dir: 'next', tint: onionNextTint, opacity: onionOpacity })
        }
      }
    }
    const resolvedLayerId = clip.layers.some((l) => l.id === st.activeLayerId)
      ? st.activeLayerId
      : (clip.layers.at(-1)?.id ?? '')
    const frameToDraw =
      vectorDraft && resolvedLayerId
        ? {
            ...frame,
            cels: {
              ...frame.cels,
              [resolvedLayerId]: {
                buffer: frame.cels[resolvedLayerId]?.buffer ?? new Uint8ClampedArray(W * H * 4),
                linked: frame.cels[resolvedLayerId]?.linked ?? false,
                vectors: vectorDraft,
              },
            },
          }
        : frame
    drawFrame(ctx, clip, frameToDraw, W, H, { ghosts })
    // detect a fully-empty ACTIVE frame — scan the cel buffers directly so
    // onion-skin ghosts don't mask the "empty frame" hint. Skip scanning while
    // actively playing (the empty-frame hint is hidden during playback anyway).
    if (!st.playing) {
      let hasPixel = false
      for (const layer of clip.layers) {
        if (!layer.visible) continue
        const cel = frameToDraw.cels[layer.id]
        if (!cel) continue // absent cel = transparent (C2)
        if (cel.vectors && cel.vectors.length > 0) {
          hasPixel = true
          break
        }
        const d = cel.buffer
        for (let i = 3; i < d.length; i += 4) {
          if (d[i] > 0) {
            hasPixel = true
            break
          }
        }
        if (hasPixel) break
      }
      setFrameEmpty((cur) => (cur === !hasPixel ? cur : !hasPixel))
    }
  }, [project, activeClipId, activeFrameIndex, activeLayerId, vectorDraft, renderTick, onionSkin, onionOpacity, onionPrevTint, onionNextTint, W, H])

  // marching ants: step the dash offset imperatively (zero React re-renders while a selection is active)
  useEffect(() => {
    if (!selection || playing) return
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      antsPhaseRef.current = antsPhaseRef.current === 0 ? 1 : 0
      const src = aiDisplayOverrideRef.current && revealOffRef.current ? revealOffRef.current : offRef.current
      if (src) paintBoardRef.current?.(src)
    }, 180)
    return () => clearInterval(t)
  }, [selection, playing])

  // ----------------------------------------------------------------- paint
  useEffect(() => {
    const canvas = canvasRef.current
    const board = boardRef.current
    if (!canvas || !board || !offRef.current) return

    const paintFromSource = (source: HTMLCanvasElement) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cw = W * zoom
      const ch = H * zoom
      board.style.width = `${cw}px`
      board.style.height = `${ch}px`
      board.style.transform = `translate(${panX}px, ${panY}px)`

      // Viewport-bounded backing store: when the scaled canvas exceeds 2048px on
      // either axis (e.g. 256×256 at 16×–64× zoom), clip the <canvas> element to
      // the visible stage intersection so GPU memory stays O(viewport) instead of
      // allocating multi-gigabyte textures that blank out or crash Chromium.
      const MAX_UNCLIPPED_BACKING = 2048
      let visX0 = 0
      let visY0 = 0
      let visW = cw
      let visH = ch
      const container = containerRef.current
      if (container && (cw * dpr > MAX_UNCLIPPED_BACKING || ch * dpr > MAX_UNCLIPPED_BACKING)) {
        const vw = container.clientWidth || window.innerWidth
        const vh = container.clientHeight || window.innerHeight
        const pad = 16
        visX0 = Math.max(0, Math.floor(-panX - pad))
        visY0 = Math.max(0, Math.floor(-panY - pad))
        const visX1 = Math.min(cw, Math.ceil(vw - panX + pad))
        const visY1 = Math.min(ch, Math.ceil(vh - panY + pad))
        visW = Math.max(1, visX1 - visX0)
        visH = Math.max(1, visY1 - visY0)
      }

      const bw = Math.max(1, Math.min(4096, Math.round(visW * dpr)))
      const bh = Math.max(1, Math.min(4096, Math.round(visH * dpr)))
      const scaleX = bw / Math.max(1e-6, visW)
      const scaleY = bh / Math.max(1e-6, visH)
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      canvas.style.left = `${visX0}px`
      canvas.style.top = `${visY0}px`
      canvas.style.width = `${visW}px`
      canvas.style.height = `${visH}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(scaleX, 0, 0, scaleY, -visX0 * scaleX, -visY0 * scaleY)
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(visX0, visY0, visW, visH)
      ctx.drawImage(source, 0, 0, cw, ch)

      // 3×3 live seamless tile wrap preview (native 3W×3H backing store -> sharp at any zoom)
      const wrapCanvas = tileWrapRef.current
      if (tiledWrap && wrapCanvas) {
        const tw = W * 3
        const th = H * 3
        if (wrapCanvas.width !== tw || wrapCanvas.height !== th) {
          wrapCanvas.width = tw
          wrapCanvas.height = th
        }
        wrapCanvas.style.width = `${cw * 3}px`
        wrapCanvas.style.height = `${ch * 3}px`
        wrapCanvas.style.left = `${-cw}px`
        wrapCanvas.style.top = `${-ch}px`
        const wctx = wrapCanvas.getContext('2d')
        if (wctx) {
          wctx.imageSmoothingEnabled = false
          wctx.clearRect(0, 0, tw, th)
          for (let ty = 0; ty < 3; ty++) {
            for (let tx = 0; tx < 3; tx++) {
              if (tx === 1 && ty === 1) continue
              wctx.drawImage(source, tx * W, ty * H)
            }
          }
        }
      }

      // Visible pixel bounds for fast grid culling at high zoom
      const minPxX = Math.max(0, Math.floor(visX0 / zoom))
      const maxPxX = Math.min(W, Math.ceil((visX0 + visW) / zoom))
      const minPxY = Math.max(0, Math.floor(visY0 / zoom))
      const maxPxY = Math.min(H, Math.ceil((visY0 + visH) / zoom))

      // pixel grid (only visible rows/columns)
      if (showGrid && zoom >= 2) {
        ctx.lineWidth = 1
        for (const strong of [false, true]) {
          ctx.strokeStyle = strong ? 'rgba(25, 57, 61, 0.62)' : 'rgba(25, 57, 61, 0.28)'
          ctx.beginPath()
          for (let x = minPxX; x <= maxPxX; x++) {
            if ((x % 8 === 0) !== strong) continue
            const px = Math.round(x * zoom * dpr) / dpr + 0.5 / dpr
            ctx.moveTo(px, visY0)
            ctx.lineTo(px, visY0 + visH)
          }
          for (let y = minPxY; y <= maxPxY; y++) {
            if ((y % 8 === 0) !== strong) continue
            const py = Math.round(y * zoom * dpr) / dpr + 0.5 / dpr
            ctx.moveTo(visX0, py)
            ctx.lineTo(visX0 + visW, py)
          }
          ctx.stroke()
        }
      }

      // Task 10b tilemap grid: high-contrast dual-stroke tile-boundary lines
      // (dark halo + thick colored stroke) so tile seams remain clearly visible
      // over both dark and bright pixel art, even at lower zoom levels.
      if (tileSnap && zoom * tileSize >= 4) {
        const startTX = Math.floor(minPxX / tileSize) * tileSize
        const startTY = Math.floor(minPxY / tileSize) * tileSize
        const traceTileLines = () => {
          ctx.beginPath()
          for (let x = startTX; x <= maxPxX; x += tileSize) {
            const px = Math.round(x * zoom * dpr) / dpr
            ctx.moveTo(px, visY0)
            ctx.lineTo(px, visY0 + visH)
          }
          for (let y = startTY; y <= maxPxY; y += tileSize) {
            const py = Math.round(y * zoom * dpr) / dpr
            ctx.moveTo(visX0, py)
            ctx.lineTo(visX0 + visW, py)
          }
          ctx.stroke()
        }
        ctx.save()
        ctx.lineWidth = 4
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.78)'
        traceTileLines()
        ctx.lineWidth = 2
        ctx.strokeStyle = tileGridColor || '#fbbf24'
        ctx.globalAlpha = 0.92
        traceTileLines()
        ctx.restore()
      }

      // Symmetry centerline guides (Mirror X / Mirror Y)
      if ((mirrorX || mirrorY) && !playing) {
        ctx.save()
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.65)'
        ctx.beginPath()
        if (mirrorX) {
          const mx = Math.round((W / 2) * zoom * dpr) / dpr + 0.5 / dpr
          ctx.moveTo(mx, 0)
          ctx.lineTo(mx, ch)
        }
        if (mirrorY) {
          const my = Math.round((H / 2) * zoom * dpr) / dpr + 0.5 / dpr
          ctx.moveTo(0, my)
          ctx.lineTo(cw, my)
        }
        ctx.stroke()
        ctx.restore()
      }

      // Motion part bounding boxes overlay when the Motion tab is active
      if (rightTab === 'motion' && !playing) {
        const clip = getActiveClip(useEditor.getState())
        const parts = motionDraftParts.length > 0 ? motionDraftParts : clip.parts
        const partColors = ['#2ce8f5', '#a7f070', '#ffcd75', '#ef7d57', '#f4f4f4', '#73eff7', '#b13e53', '#38b764']
        ctx.save()
        parts.forEach((p, idx) => {
          const r = p.rect ?? { x: 0, y: 0, w: W, h: H }
          const color = partColors[idx % partColors.length]
          const rx = r.x * zoom
          const ry = r.y * zoom
          const rw = r.w * zoom
          const rh = r.h * zoom
          ctx.strokeStyle = color
          ctx.lineWidth = 1.5
          ctx.setLineDash([3, 2])
          ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1))
          if (zoom >= 4) {
            ctx.setLineDash([])
            ctx.font = '600 9px monospace'
            const tw = ctx.measureText(p.name).width + 6
            ctx.fillStyle = 'rgba(9, 9, 11, 0.82)'
            ctx.fillRect(rx, Math.max(0, ry - 12), tw, 12)
            ctx.fillStyle = color
            ctx.fillText(p.name, rx + 3, Math.max(9, ry - 3))
          }
        })
        ctx.restore()
      }

      // Interactive Craft Check defect pins overlay (doubles = amber, orphans = red, jaggies = cyan)
      if (craftPins.length > 0 && !playing) {
        ctx.save()
        const pinColor: Record<'doubles' | 'orphans' | 'jaggies', { stroke: string; fill: string }> = {
          doubles: { stroke: 'rgba(251, 191, 36, 0.95)', fill: 'rgba(251, 191, 36, 0.28)' },
          orphans: { stroke: 'rgba(248, 113, 113, 0.95)', fill: 'rgba(248, 113, 113, 0.32)' },
          jaggies: { stroke: 'rgba(34, 211, 238, 0.95)', fill: 'rgba(34, 211, 238, 0.25)' },
        }
        ctx.lineWidth = Math.max(1.5, Math.min(2.5, zoom / 4))
        for (const pin of craftPins) {
          const col = pinColor[pin.kind]
          const px = pin.x * zoom
          const py = pin.y * zoom
          ctx.fillStyle = col.fill
          ctx.fillRect(px, py, zoom, zoom)
          ctx.strokeStyle = col.stroke
          ctx.strokeRect(px + 0.5, py + 0.5, Math.max(2, zoom - 1), Math.max(2, zoom - 1))
        }
        ctx.restore()
      }

      // hover cursor (paint tools), grey like the frame-thumb hover border
      if (
        hover &&
        !playing &&
        tool !== 'eyedropper' &&
        tool !== 'move' &&
        tool !== 'marquee' &&
        tool !== 'wand' &&
        tool !== 'gradient'
      ) {
        const size = tool === 'fill' ? 1 : brushSize
        const off2 = Math.floor((Math.max(1, size) - 1) / 2)
        const hx = (hover.x - off2) * zoom
        const hy = (hover.y - off2) * zoom
        const hs = Math.max(1, size) * zoom
        ctx.strokeStyle = tool === 'shade' ? 'rgba(251, 191, 36, 0.9)' : 'rgba(113, 113, 122, 0.9)'
        ctx.lineWidth = 1
        if (tileSnap && tileStamp && tool === 'pencil' && tileBrush && tileBrush.tileSize === tileSize) {
          const tx = Math.floor(hover.x / tileSize) * tileSize
          const ty = Math.floor(hover.y / tileSize) * tileSize
          let cached = tileGhostRef.current
          if (!cached || cached.size !== tileSize) {
            const ghostCanvas = cached?.canvas ?? document.createElement('canvas')
            ghostCanvas.width = tileSize
            ghostCanvas.height = tileSize
            cached = { canvas: ghostCanvas, data: null, size: tileSize }
            tileGhostRef.current = cached
          }
          if (cached.data !== tileBrush.data) {
            const gctx = cached.canvas.getContext('2d')
            if (gctx) {
              gctx.putImageData(new ImageData(new Uint8ClampedArray(tileBrush.data), tileSize, tileSize), 0, 0)
              cached.data = tileBrush.data
            }
          }
          ctx.save()
          ctx.globalAlpha = 0.72
          ctx.imageSmoothingEnabled = false
          ctx.drawImage(cached.canvas, tx * zoom, ty * zoom, tileSize * zoom, tileSize * zoom)
          ctx.globalAlpha = 1
          ctx.strokeStyle = 'rgba(45, 212, 191, 0.95)'
          ctx.lineWidth = 1.5
          ctx.strokeRect(tx * zoom + 0.5, ty * zoom + 0.5, tileSize * zoom - 1, tileSize * zoom - 1)
          ctx.restore()
        } else if (customBrush && tool !== 'shade') {
          ctx.strokeRect(
            (hover.x - Math.floor(customBrush.w / 2)) * zoom + 0.5,
            (hover.y - Math.floor(customBrush.h / 2)) * zoom + 0.5,
            customBrush.w * zoom - 1,
            customBrush.h * zoom - 1,
          )
        } else if (brushShape === 'circle') {
          ctx.beginPath()
          ctx.arc(hx + hs / 2, hy + hs / 2, hs / 2, 0, Math.PI * 2)
          ctx.stroke()
        } else {
          ctx.strokeRect(hx + 0.5, hy + 0.5, hs - 1, hs - 1)
        }
      }

      // pixel-perfect vector handles & Bézier guide lines (Vector tool)
      if (tool === 'vector' && !playing) {
        const stNow = useEditor.getState()
        const clipNow = getActiveClip(stNow)
        const frameNow = getActiveFrame(stNow)
        const lid = clipNow.layers.some((l) => l.id === stNow.activeLayerId)
          ? stNow.activeLayerId
          : (clipNow.layers.at(-1)?.id ?? '')
        const shapes = vectorDraft ?? frameNow.cels[lid]?.vectors ?? []
        if (shapes.length > 0) {
          ctx.save()
          for (const shape of shapes) {
            const isSel = shape.id === selectedVectorId
            const ptScreen = (p: { x: number; y: number }) => ({
              x: (p.x + 0.5) * zoom,
              y: (p.y + 0.5) * zoom,
            })
            // Guide lines for Bézier control handles or polygon edges
            if (shape.kind === 'curve' && shape.points.length >= 3) {
              ctx.strokeStyle = isSel ? 'rgba(251, 191, 36, 0.85)' : 'rgba(56, 189, 248, 0.45)'
              ctx.lineWidth = 1
              ctx.setLineDash([4, 3])
              ctx.beginPath()
              if (shape.points.length === 3) {
                const a = ptScreen(shape.points[0]!)
                const c = ptScreen(shape.points[1]!)
                const b = ptScreen(shape.points[2]!)
                ctx.moveTo(a.x, a.y)
                ctx.lineTo(c.x, c.y)
                ctx.lineTo(b.x, b.y)
              } else {
                const a = ptScreen(shape.points[0]!)
                const c1 = ptScreen(shape.points[1]!)
                const c2 = ptScreen(shape.points[2]!)
                const b = ptScreen(shape.points[3]!)
                ctx.moveTo(a.x, a.y)
                ctx.lineTo(c1.x, c1.y)
                ctx.moveTo(b.x, b.y)
                ctx.lineTo(c2.x, c2.y)
              }
              ctx.stroke()
              ctx.setLineDash([])
            } else if ((shape.kind === 'rect' || shape.kind === 'ellipse') && isSel && shape.points.length === 2) {
              const a = ptScreen(shape.points[0]!)
              const b = ptScreen(shape.points[1]!)
              ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)'
              ctx.lineWidth = 1
              ctx.setLineDash([3, 3])
              ctx.strokeRect(
                Math.min(a.x, b.x),
                Math.min(a.y, b.y),
                Math.abs(b.x - a.x),
                Math.abs(b.y - a.y),
              )
              ctx.setLineDash([])
            }

            // Anchor & control handles
            shape.points.forEach((pt, idx) => {
              const s = ptScreen(pt)
              const isBezierCtrl =
                shape.kind === 'curve' &&
                ((shape.points.length === 3 && idx === 1) ||
                  (shape.points.length === 4 && (idx === 1 || idx === 2)))
              const r = isSel ? 4.5 : 3.5
              ctx.lineWidth = 1.5
              ctx.strokeStyle = '#09090b'
              if (isBezierCtrl) {
                // Warm amber circle handle for curve bending
                ctx.fillStyle = isSel ? '#fbbf24' : '#f59e0b'
                ctx.beginPath()
                ctx.arc(s.x, s.y, r, 0, Math.PI * 2)
                ctx.fill()
                ctx.stroke()
              } else {
                // Crisp square anchor handle
                ctx.fillStyle = isSel ? '#38bdf8' : '#e4e4e7'
                ctx.fillRect(Math.round(s.x - r), Math.round(s.y - r), r * 2, r * 2)
                ctx.strokeRect(Math.round(s.x - r) + 0.5, Math.round(s.y - r) + 0.5, r * 2 - 1, r * 2 - 1)
              }
            })
          }
          ctx.restore()
        }
      }

      // marching-ants selection outline (two alternating dashed passes);
      // while a scale handle is dragged the DRAFT rect is outlined instead
      if (selection && !playing) {
        const ants = scaleDraft ?? selection
        const sx = ants.x * zoom
        const sy = ants.y * zoom
        const sw = ants.w * zoom
        const sh = ants.h * zoom
        const dash = Math.max(3, Math.round(zoom / 2))
        ctx.save()
        ctx.lineWidth = 1
        ctx.setLineDash([dash, dash])
        ctx.lineDashOffset = -antsPhaseRef.current * dash // crawl
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.95)'
        ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1)
        ctx.lineDashOffset = -antsPhaseRef.current * dash + dash / 2
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
        ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1)
        ctx.restore()
      }
    }

    paintBoardRef.current = paintFromSource
    const source = aiDisplayOverrideRef.current && revealOffRef.current ? revealOffRef.current : offRef.current
    paintFromSource(source)
    // NOTE: activeFrameIndex must be a dep — selectFrame() only composites the
    // offscreen buffer; without this dep the visible canvas keeps showing the
    // previous frame until the next hover/tick change ("frame click delay").
    // NOTE: the onion values must be deps too — toggling the switch or changing
    // opacity/tints re-composites the offscreen buffer only; without these deps
    // the visible canvas keeps showing the pre-onion blit (stale ghosts).
  }, [project, W, H, zoom, panX, panY, showGrid, tileSnap, tileGridColor, tileStamp, tileBrush, tileSize, tiledWrap, mirrorX, mirrorY, rightTab, motionDraftParts, craftPins, renderTick, hover, tool, brushSize, brushShape, customBrush, playing, activeFrameIndex, activeLayerId, selectedVectorId, vectorDraft, selection, scaleDraft, ellipseFilled, onionSkin, onionOpacity, onionPrevTint, onionNextTint])

  // ------------------------------------------- live AI progressive reveal + before/after peek
  // Runs completely outside React state (zero re-renders during the 60fps reveal sweep).
  // Renders unrevealed pixels from `before` and reveals them progressively along the AI brush
  // so checkerboard transparency, pixel grid, and hover cursor all stay 100% crisp.
  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    let raf = 0

    const ensureRevealCanvas = () => {
      if (!revealOffRef.current) revealOffRef.current = document.createElement('canvas')
      const rcv = revealOffRef.current
      if (rcv.width !== W || rcv.height !== H) {
        rcv.width = W
        rcv.height = H
        revealImageDataRef.current = null
      }
      const rctx = rcv.getContext('2d')
      if (!rctx) return null
      if (!revealImageDataRef.current || revealImageDataRef.current.width !== W || revealImageDataRef.current.height !== H) {
        revealImageDataRef.current = rctx.createImageData(W, H)
      }
      return { rcv, rctx, imgData: revealImageDataRef.current }
    }

    const restoreRealFrame = () => {
      if (!aiDisplayOverrideRef.current) return
      aiDisplayOverrideRef.current = false
      if (offRef.current) paintBoardRef.current?.(offRef.current)
    }

    const syncAiFrame = () => {
      cancelAnimationFrame(raf)
      raf = 0
      if (playing || !activeFrameId) {
        restoreRealFrame()
        return
      }
      const snap = getAiActivitySnapshot()

      // 1. Before/After compare (Hold peek OR Interactive Wipe Slider) takes precedence
      const cmp = snap.comparePreview
      if (cmp && cmp.clipId === activeClipId && cmp.frameId === activeFrameId && cmp.width === W && cmp.height === H) {
        const target = ensureRevealCanvas()
        if (!target) return
        if (cmp.mode === 'wipe') {
          // Composite BEFORE on x < splitCol, AFTER (captured or live frame) on x >= splitCol
          const splitCol = Math.round(Math.max(0, Math.min(1, cmp.splitRatio)) * W)
          const afterBuf =
            cmp.after && cmp.after.length === cmp.before.length
              ? cmp.after
              : offRef.current?.getContext('2d')?.getImageData(0, 0, W, H).data ?? cmp.before
          const dst = target.imgData.data
          for (let y = 0; y < H; y++) {
            const rowStart = y * W * 4
            const splitByte = rowStart + splitCol * 4
            const rowEnd = rowStart + W * 4
            if (splitCol > 0) {
              dst.set(cmp.before.subarray(rowStart, splitByte), rowStart)
            }
            if (splitCol < W) {
              dst.set(afterBuf.subarray(splitByte, rowEnd), splitByte)
            }
          }
        } else {
          target.imgData.data.set(cmp.before)
        }
        target.rctx.putImageData(target.imgData, 0, 0)
        aiDisplayOverrideRef.current = true
        paintBoardRef.current?.(target.rcv)
        return
      }

      // 2. Smart Auto-Pan: if Auto-Follow is ON and a new AI draw pulse landed off-screen,
      //    bring the canvas (or edited bbox when deeply zoomed in) cleanly into the safe area.
      const newestDrawPulse = [...snap.pulses]
        .reverse()
        .find(
          (p) =>
            !p.highlightOnly &&
            p.bbox !== null &&
            p.id > lastAutoPannedPulseIdRef.current &&
            (!p.clipId || (p.clipId === activeClipId && (!p.frameId || p.frameId === activeFrameId))),
        )
      if (newestDrawPulse?.bbox && isAiAutoFollow() && !interactionRef.current && containerRef.current) {
        lastAutoPannedPulseIdRef.current = newestDrawPulse.id
        const rect = containerRef.current.getBoundingClientRect()
        const stNow = useEditor.getState()
        const nextPan = computeSmartPanForBBox({
          panX: stNow.panX,
          panY: stNow.panY,
          zoom: stNow.zoom,
          stageW: rect.width,
          stageH: rect.height,
          canvasW: W,
          canvasH: H,
          bbox: newestDrawPulse.bbox,
          paletteOpen: stNow.paletteOpen,
          isMobile,
        })
        if (nextPan) {
          useEditor.setState(nextPan)
        }
      }

      // 3. Progressive pixel reveal for the newest active reveal pulse on this frame
      if (reducedMotion) {
        restoreRealFrame()
        return
      }
      const revealPulse = [...snap.pulses]
        .reverse()
        .find(
          (p) =>
            p.reveal &&
            p.reveal.clipId === activeClipId &&
            p.reveal.frameId === activeFrameId &&
            p.reveal.width === W &&
            p.reveal.height === H,
        )
      if (!revealPulse?.reveal) {
        restoreRealFrame()
        return
      }

      const step = () => {
        const now = Date.now()
        const reveal = revealPulse.reveal
        if (!reveal) {
          restoreRealFrame()
          return
        }
        const elapsed = now - revealPulse.startedAt
        const t = Math.max(0, Math.min(1, elapsed / revealPulse.durationMs))
        const sweep = Math.min(1, t / 0.68)
        if (sweep >= 1) {
          revealPulse.reveal = undefined
          restoreRealFrame()
          return
        }
        const target = ensureRevealCanvas()
        if (!target) return
        composeProgressiveReveal(reveal, sweep, target.imgData.data)
        target.rctx.putImageData(target.imgData, 0, 0)
        aiDisplayOverrideRef.current = true
        paintBoardRef.current?.(target.rcv)
        raf = requestAnimationFrame(step)
      }
      step()
    }

    syncAiFrame()
    const unsub = subscribeAiActivity(syncAiFrame)
    return () => {
      unsub()
      cancelAnimationFrame(raf)
      aiDisplayOverrideRef.current = false
    }
  }, [activeClipId, activeFrameId, W, H, playing])

  // ------------------------------------------------------------ fit / zoom
  const fitView = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const st = useEditor.getState()
    const next = computeFitViewport({
      stageW: rect.width,
      stageH: rect.height,
      canvasW: W,
      canvasH: H,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: st.paletteOpen,
      isMobile,
    })
    if (!next) return
    userMovedViewportRef.current = false
    useEditor.setState(next)
  }, [W, H, isMobile])

  // Run before paint so new/loaded/resized canvases never flash at stale zoom/pan
  useLayoutEffect(() => {
    fitView()
  }, [W, H, loadEpoch, fitEpoch, fitView])

  // When PalettePanel opens/closes while in auto-fit mode, re-center cleanly
  useEffect(() => {
    if (!userMovedViewportRef.current) {
      fitView()
    }
  }, [paletteOpen, fitView])

  // Keep canvas centered on stage resize: re-fit when in auto-fit mode, or
  // shift pan proportionally when the user has manually zoomed/panned so
  // dragging RightDock or toggling Timeline never wipes their zoom.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let lastW = container.clientWidth
    let lastH = container.clientHeight
    let raf = 0
    const check = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const w = container.clientWidth
        const h = container.clientHeight
        if (w <= 0 || h <= 0) return
        if (Math.abs(w - lastW) > 2 || Math.abs(h - lastH) > 2) {
          const dw = w - lastW
          const dh = h - lastH
          lastW = w
          lastH = h
          if (!userMovedViewportRef.current) {
            fitView()
          } else {
            const st = useEditor.getState()
            useEditor.setState({ panX: st.panX + dw / 2, panY: st.panY + dh / 2 })
          }
        }
      })
    }
    const ro = new ResizeObserver(check)
    ro.observe(container)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [fitView])

  // wheel zoom (anchored at cursor)
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      userMovedViewportRef.current = true
      const rect = container.getBoundingClientRect()
      const pending = wheelZoomRef.current
      wheelZoomRef.current = {
        factor: (pending?.factor ?? 1) * Math.exp(-e.deltaY * 0.0015),
        cx: e.clientX - rect.left,
        cy: e.clientY - rect.top,
      }
      if (wheelZoomRafRef.current !== null) return
      wheelZoomRafRef.current = requestAnimationFrame(() => {
        wheelZoomRafRef.current = null
        const input = wheelZoomRef.current
        wheelZoomRef.current = null
        if (!input) return
        const st = useEditor.getState()
        useEditor.setState(
          computeAnchoredZoom({
            zoom: st.zoom,
            panX: st.panX,
            panY: st.panY,
            nextZoom: st.zoom * input.factor,
            minZoom: MIN_ZOOM,
            maxZoom: MAX_ZOOM,
            anchorX: input.cx,
            anchorY: input.cy,
          }),
        )
      })
    }
    container.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      container.removeEventListener('wheel', onWheel)
      if (wheelZoomRafRef.current !== null) cancelAnimationFrame(wheelZoomRafRef.current)
      wheelZoomRafRef.current = null
      wheelZoomRef.current = null
    }
  }, [])

  // ------------------------------------------------------------- pointers
  const cancelInteraction = useCallback(() => {
    const it = interactionRef.current
    interactionRef.current = null
    if (scaleDraftRef.current) {
      scaleDraftRef.current = null
      setScaleDraft(null)
    }
    if (vectorDraftRef.current) {
      vectorDraftRef.current = null
      setVectorDraft(null)
    }
    if (!it) return
    if (it.mode === 'paint' || it.mode === 'shape' || it.mode === 'move' || it.mode === 'sel-move') {
      useEditor.getState().cancelStroke()
    }
  }, [])

  // Sync Escape cancellation from useKeyboardShortcuts with in-progress canvas interactions
  useEffect(() => {
    const onCancel = () => {
      cancelInteraction()
    }
    window.addEventListener('pixelforge:cancel-interaction', onCancel)
    return () => window.removeEventListener('pixelforge:cancel-interaction', onCancel)
  }, [cancelInteraction])

  // Clear drag-over highlight if drag ends outside the window or focus is lost
  useEffect(() => {
    const clearDrag = () => {
      dragDepthRef.current = 0
      setDragOver(false)
    }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('blur', clearDrag)
    }
  }, [])

  // pinch-zoom: track two touch pointers on the container; spread → zoom anchored at midpoint
  const pinchRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; zoom: number; panX: number; panY: number; midX: number; midY: number } | null>(null)

  const onContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return
    pinchRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinchRef.current.size === 2) {
      const [a, b] = Array.from(pinchRef.current.values())
      const rect = containerRef.current?.getBoundingClientRect()
      const st = useEditor.getState()
      pinchStartRef.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: st.zoom,
        panX: st.panX,
        panY: st.panY,
        midX: (a.x + b.x) / 2 - (rect?.left ?? 0),
        midY: (a.y + b.y) / 2 - (rect?.top ?? 0),
      }
      // cancel (never commit) any in-progress paint when the second finger lands
      cancelInteraction()
    }
  }

  const onContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !pinchRef.current.has(e.pointerId)) return
    pinchRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const start = pinchStartRef.current
    if (pinchRef.current.size !== 2 || !start) return
    const [a, b] = Array.from(pinchRef.current.values())
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    if (start.dist > 0) {
      userMovedViewportRef.current = true
      useEditor.setState(
        computeAnchoredZoom({
          zoom: start.zoom,
          panX: start.panX,
          panY: start.panY,
          nextZoom: start.zoom * (dist / start.dist),
          minZoom: MIN_ZOOM,
          maxZoom: MAX_ZOOM,
          anchorX: start.midX,
          anchorY: start.midY,
        }),
      )
    }
  }

  const onContainerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchRef.current.delete(e.pointerId) && pinchRef.current.size < 2) pinchStartRef.current = null
  }

  const toPixel = useCallback(
    (clientX: number, clientY: number) => {
      const container = containerRef.current
      if (!container) return { x: 0, y: 0 }
      const rect = container.getBoundingClientRect()
      const x = Math.floor((clientX - rect.left - panX) / zoom)
      const y = Math.floor((clientY - rect.top - panY) / zoom)
      // Task 10b tilemap mode: snap raw pixels to the tile grid so strokes,
      // fills and rects land on tile boundaries (top-left of the tile).
      const snap = useEditor.getState()
      if (snap.tileSnap && snap.tileStamp === false) {
        const t = snap.tileSize
        return { x: Math.floor(x / t) * t, y: Math.floor(y / t) * t }
      }
      return { x, y }
    },
    [panX, panY, zoom]
  )

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (playing) return
    const canvas = canvasRef.current
    if (!canvas) return
    // Immediately reveal all real pixels if the artist starts interacting mid-AI-sweep
    finishActiveReveals()
    const st = useEditor.getState()
    const px = toPixel(e.clientX, e.clientY)
    canvas.setPointerCapture(e.pointerId)

    // pan: middle button only — right button paints the secondary color (Aseprite)
    if (e.button === 1) {
      interactionRef.current = {
        mode: 'pan',
        start: px,
        last: px,
        changed: false,
        panStart: { cx: e.clientX, cy: e.clientY, panX: st.panX, panY: st.panY },
      }
      return
    }
    if (e.button !== 0 && e.button !== 2) return

    const { width: w, height: h } = st.project
    const color = hexToRgba(e.button === 2 ? st.secondary : st.primary)

    // Task 10b + Phase 3: tile stamp — stamps either the selected Tileset Stamp
    // (with rotation/flip) OR a solid-color tile onto exact tile boundaries.
    // Right-click or Eraser clears the entire tile cell cleanly.
    if (st.tileSnap && st.tileStamp && st.tileSize <= w && st.tileSize <= h && (st.tool === 'pencil' || st.tool === 'eraser')) {
      const t = st.tileSize
      const handle = st.beginStroke()
      if (!handle) return
      const tx = Math.floor(px.x / t) * t
      const ty = Math.floor(px.y / t) * t
      const isClear = st.tool === 'eraser' || e.button === 2
      let tileData: Uint8ClampedArray
      if (isClear) {
        tileData = new Uint8ClampedArray(t * t * 4)
      } else if (st.tileBrush && st.tileBrush.tileSize === t) {
        tileData = st.tileBrush.data
      } else {
        tileData = new Uint8ClampedArray(t * t * 4)
        for (let i = 0; i < t * t; i++) {
          tileData[i * 4] = color[0]
          tileData[i * 4 + 1] = color[1]
          tileData[i * 4 + 2] = color[2]
          tileData[i * 4 + 3] = color[3]
        }
      }
      const tileCols = Math.floor(w / t)
      const tileRows = Math.floor(h / t)
      const mx = Math.max(0, (tileCols - 1) * t - tx)
      const my = Math.max(0, (tileRows - 1) * t - ty)
      stampTileOntoBuffer(handle.buffer, w, h, tileData, t, tx, ty, { mode: 'replace' })
      if (st.mirrorX && tileCols > 0) {
        stampTileOntoBuffer(handle.buffer, w, h, tileData, t, mx, ty, { mode: 'replace' })
      }
      if (st.mirrorY && tileRows > 0) {
        stampTileOntoBuffer(handle.buffer, w, h, tileData, t, tx, my, { mode: 'replace' })
        if (st.mirrorX && tileCols > 0) {
          stampTileOntoBuffer(handle.buffer, w, h, tileData, t, mx, my, { mode: 'replace' })
        }
      }
      interactionRef.current = {
        mode: 'paint',
        tool: st.tool,
        start: px,
        last: { x: tx, y: ty },
        handle,
        changed: true,
        btn: e.button,
      }
      st.bump()
      return
    }

    switch (st.tool) {
      case 'pencil':
      case 'eraser': {
        const handle = st.beginStroke()
        if (!handle) return
        const c: [number, number, number, number] = st.tool === 'eraser' ? [0, 0, 0, 0] : color
        if (st.customBrush) {
          stampCustomBuffer(handle.buffer, w, h, px.x, px.y, st.customBrush, st.mirrorX, st.tool === 'eraser')
          if (st.mirrorY) {
            stampCustomBuffer(handle.buffer, w, h, px.x, h - 1 - px.y, st.customBrush, st.mirrorX, st.tool === 'eraser')
          }
        } else if (st.tiledWrap) {
          stampBrushWrapped(handle.buffer, w, h, px.x, px.y, st.brushSize, c, st.mirrorX, st.mirrorY, st.brushShape)
        } else {
          stampBrush(handle.buffer, w, h, px.x, px.y, st.brushSize, c, st.mirrorX, st.brushShape)
          if (st.mirrorY) {
            stampBrush(handle.buffer, w, h, px.x, h - 1 - px.y, st.brushSize, c, st.mirrorX, st.brushShape)
          }
        }
        interactionRef.current = {
          mode: 'paint',
          tool: st.tool,
          start: px,
          last: px,
          handle,
          changed: true,
          btn: e.button,
          pp: st.brushSize === 1 && !st.customBrush && !st.mirrorX && !st.mirrorY && !st.dither && !st.tiledWrap
            ? { p2: null, p1: px, patch: new Map() }
            : undefined,
        }
        st.bump()
        break
      }
      case 'shade': {
        const handle = st.beginStroke()
        if (!handle) return
        const invert = e.button === 2 || e.shiftKey
        const mode: ShadeMode = invert
          ? (st.shadeMode === 'darken' ? 'lighten' : 'darken')
          : st.shadeMode
        const visited = new Set<number>()
        const changed = applyShadeBrush(
          handle.buffer,
          w,
          h,
          px.x,
          px.y,
          st.brushSize,
          st.project.palette,
          mode,
          { mirrorX: st.mirrorX, mirrorY: st.mirrorY, wrap: st.tiledWrap, shape: st.brushShape, visited },
        )
        interactionRef.current = {
          mode: 'paint',
          tool: 'shade',
          start: px,
          last: px,
          handle,
          changed,
          btn: e.button,
          shadeVisited: visited,
          shadeMode: mode,
        }
        if (changed) st.bump()
        break
      }
      case 'fill': {
        const handle = st.beginStroke()
        if (!handle) return
        const sec = hexToRgba(st.secondary)
        let changed = st.dither
          ? floodFillDither(handle.buffer, w, h, px.x, px.y, color, sec, st.mirrorX)
          : floodFill(handle.buffer, w, h, px.x, px.y, color, st.mirrorX)
        if (st.mirrorY) {
          const my = h - 1 - px.y
          const changedY = st.dither
            ? floodFillDither(handle.buffer, w, h, px.x, my, color, sec, st.mirrorX)
            : floodFill(handle.buffer, w, h, px.x, my, color, st.mirrorX)
          changed = changed || changedY
        }
        st.endStroke('Fill', changed)
        break
      }
      case 'eyedropper': {
        if (px.x >= 0 && px.y >= 0 && px.x < w && px.y < h) {
          // Composite ONLY the active frame's layers (no onion-skin ghosts) so
          // sampling never picks up tinted ghost colors.
          const clip = getActiveClip(st)
          const frame = getActiveFrame(st)
          const sample = document.createElement('canvas')
          sample.width = w
          sample.height = h
          const sctx = sample.getContext('2d', { willReadFrequently: true })
          if (sctx) {
            drawFrame(sctx, clip, frame, w, h)
            const d = sctx.getImageData(px.x, px.y, 1, 1).data
            if (d[3] > 0) {
              const hex = `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`
              st.setPrimary(hex)
            }
          }
        }
        break
      }
      case 'line':
      case 'rect':
      case 'ellipse':
      case 'gradient': {
        const handle = st.beginStroke()
        if (!handle) return
        interactionRef.current = {
          mode: 'shape',
          tool: st.tool,
          start: px,
          last: px,
          handle,
          snapshot: new Uint8ClampedArray(handle.buffer),
          changed: false,
          btn: e.button,
          lastShift: e.shiftKey,
        }
        break
      }
      case 'vector': {
        const clip = getActiveClip(st)
        const frame = getActiveFrame(st)
        const lid = clip.layers.some((l) => l.id === st.activeLayerId)
          ? st.activeLayerId
          : (clip.layers.at(-1)?.id ?? '')
        const activeLayerObj = clip.layers.find((l) => l.id === lid)
        if (activeLayerObj?.locked) {
          toast({ title: 'Layer is locked', description: 'Unlock it in the Layers panel to edit vectors.', variant: 'destructive' })
          break
        }
        const curVecs = frame.cels[lid]?.vectors ?? []
        const container = containerRef.current
        const rect = container?.getBoundingClientRect()
        const fx = rect ? (e.clientX - rect.left - panX) / zoom - 0.5 : px.x
        const fy = rect ? (e.clientY - rect.top - panY) / zoom - 0.5 : px.y
        const handleRadius = Math.max(0.85, (e.pointerType === 'touch' ? 14 : 9) / zoom)
        const edgeRadius = Math.max(0.95, 7 / zoom)

        // Shift+click with a polygon selected appends a new vertex right away
        if (e.shiftKey && st.selectedVectorId) {
          const selPoly = curVecs.find((v) => v.id === st.selectedVectorId && v.kind === 'polygon')
          if (selPoly && selPoly.points.length < 64) {
            const nextVecs = curVecs.map((v) =>
              v.id === selPoly.id ? { ...v, points: [...v.points, { x: px.x, y: px.y }] } : v,
            )
            st.setActiveCelVectors(nextVecs, 'Add polygon vertex')
            break
          }
        }

        const hit = hitTestVectorShapes(curVecs, fx, fy, handleRadius, edgeRadius)
        if (hit?.kind === 'handle') {
          st.setSelectedVectorId(hit.shapeId)
          const draft = curVecs.map((v) => ({ ...v, points: v.points.map((p) => ({ ...p })) }))
          vectorDraftRef.current = draft
          setVectorDraft(draft)
          interactionRef.current = {
            mode: 'vec-handle',
            tool: 'vector',
            start: px,
            last: px,
            changed: false,
            vecBase: draft,
            vecShapeId: hit.shapeId,
            vecPointIndex: hit.pointIndex,
          }
          break
        }
        if (hit?.kind === 'shape') {
          st.setSelectedVectorId(hit.shapeId)
          const draft = curVecs.map((v) => ({ ...v, points: v.points.map((p) => ({ ...p })) }))
          vectorDraftRef.current = draft
          setVectorDraft(draft)
          interactionRef.current = {
            mode: 'vec-move',
            tool: 'vector',
            start: px,
            last: px,
            changed: false,
            vecBase: draft,
            vecShapeId: hit.shapeId,
          }
          break
        }

        // Create a brand-new pixel-perfect vector shape
        const strokeHex = e.button === 2 ? st.secondary : st.primary
        const fillHex =
          st.vectorFilled && (st.vectorKind === 'rect' || st.vectorKind === 'ellipse' || st.vectorKind === 'polygon')
            ? st.secondary
            : null
        const newId = uid('vec')
        const initialPoints =
          st.vectorKind === 'curve'
            ? [
                { x: px.x, y: px.y },
                { x: px.x, y: px.y },
                { x: px.x, y: px.y },
              ]
            : st.vectorKind === 'polygon'
              ? [
                  { x: px.x, y: px.y },
                  { x: px.x, y: px.y },
                  { x: px.x, y: px.y },
                ]
              : [
                  { x: px.x, y: px.y },
                  { x: px.x, y: px.y },
                ]
        const created: VectorShape = {
          id: newId,
          kind: st.vectorKind,
          points: initialPoints,
          stroke: strokeHex,
          ...(fillHex ? { fill: fillHex } : {}),
          strokeWidth: st.vectorStrokeWidth,
          ...(st.vectorKind === 'polygon' ? { closed: true } : {}),
        }
        const draft = [...curVecs.map((v) => ({ ...v, points: v.points.map((p) => ({ ...p })) })), created]
        st.setSelectedVectorId(newId)
        vectorDraftRef.current = draft
        setVectorDraft(draft)
        interactionRef.current = {
          mode: 'vec-create',
          tool: 'vector',
          start: px,
          last: px,
          changed: false,
          vecBase: draft,
          vecShapeId: newId,
        }
        break
      }
      case 'wand': {
        const clip = getActiveClip(st)
        const frame = getActiveFrame(st)
        const layerId = clip.layers.some((l) => l.id === st.activeLayerId)
          ? st.activeLayerId
          : (clip.layers.at(-1)?.id ?? '')
        const cel = frame.cels[layerId]
        const src = cel ? cel.buffer : new Uint8ClampedArray(w * h * 4)
        const res = magicWandBounds(src, w, h, px.x, px.y, { diagonal: st.wandDiagonal })
        if (!res) break
        const nextRect: SelectionRect = { x: res.x, y: res.y, w: res.w, h: res.h }
        if (e.shiftKey && st.selection) {
          const x0 = Math.min(st.selection.x, nextRect.x)
          const y0 = Math.min(st.selection.y, nextRect.y)
          const x1 = Math.max(st.selection.x + st.selection.w, nextRect.x + nextRect.w)
          const y1 = Math.max(st.selection.y + st.selection.h, nextRect.y + nextRect.h)
          st.setSelection({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
        } else {
          st.setSelection(nextRect)
        }
        break
      }
      case 'marquee': {
        const sel = st.selection
        // free-scale handles first — screen-space proximity around the 8
        // handle points wins over move/create so the dots feel sticky
        if (sel) {
          const container = containerRef.current
          if (container) {
            const rect = container.getBoundingClientRect()
            const fx = (e.clientX - rect.left - panX) / zoom
            const fy = (e.clientY - rect.top - panY) / zoom
            const radius = (e.pointerType === 'touch' ? 14 : 6) / zoom
            const hit = handlePoints(sel).find(
              (h) => Math.abs(h.x - fx) <= radius && Math.abs(h.y - fy) <= radius
            )
            if (hit) {
              interactionRef.current = {
                mode: 'sel-scale',
                tool: 'marquee',
                start: px,
                last: px,
                changed: false,
                selectionStart: sel,
                scaleHandle: hit.id,
              }
              scaleDraftRef.current = { ...sel }
              setScaleDraft({ ...sel })
              return
            }
          }
        }
        if (sel && pointInSelection(sel, px.x, px.y)) {
          // drag INSIDE an existing selection → move those pixels (stroke
          // flow: preview mutates only the handed-out working buffer)
          const handle = st.beginStroke()
          if (!handle) return
          interactionRef.current = {
            mode: 'sel-move',
            tool: 'marquee',
            start: px,
            last: px,
            handle,
            snapshot: new Uint8ClampedArray(handle.buffer),
            changed: false,
            selectionStart: sel,
          }
        } else {
          // drag OUTSIDE → draw a new selection rect (view state only)
          interactionRef.current = {
            mode: 'marquee-create',
            tool: 'marquee',
            start: px,
            last: px,
            changed: false,
          }
          st.setSelection(rectFromPoints(px.x, px.y, px.x, px.y))
        }
        break
      }
      case 'move': {
        const handle = st.beginStroke()
        if (!handle) return
        interactionRef.current = {
          mode: 'move',
          tool: 'move',
          start: px,
          last: px,
          handle,
          snapshot: new Uint8ClampedArray(handle.buffer),
          changed: false,
        }
        break
      }
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = useEditor.getState()
    const px = toPixel(e.clientX, e.clientY)
    st.setHover({ x: px.x, y: px.y })

    // Hit-test marquee scale handles in exact fractional canvas coords so the
    // resize cursor remains reachable at 16×, 32×, and 64× zoom.
    const activeScaleRect = st.tool === 'marquee' && !playing ? (scaleDraftRef.current ?? st.selection) : null
    if (activeScaleRect && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect()
      const fx = (e.clientX - rect.left - st.panX) / st.zoom
      const fy = (e.clientY - rect.top - st.panY) / st.zoom
      const radius = (e.pointerType === 'touch' ? 14 : 6) / st.zoom
      const hit = handlePoints(activeScaleRect).find(
        (h) => Math.abs(h.x - fx) <= radius && Math.abs(h.y - fy) <= radius,
      )
      const nextId = hit?.id ?? null
      setHoveredScaleHandle((cur) => (cur === nextId ? cur : nextId))
    } else {
      setHoveredScaleHandle((cur) => (cur === null ? cur : null))
    }

    const it = interactionRef.current
    if (!it || playing) return

    if (it.mode === 'pan' && it.panStart) {
      userMovedViewportRef.current = true
      st.setPan(it.panStart.panX + (e.clientX - it.panStart.cx), it.panStart.panY + (e.clientY - it.panStart.cy))
      return
    }

    // marquee-create runs without a stroke handle (view state only)
    if (it.mode === 'marquee-create') {
      const rect = rectFromPoints(it.start.x, it.start.y, px.x, px.y)
      st.setSelection(rect)
      it.changed = true
      return
    }

    // free-scale: resize the draft square (content commits once on release)
    if (it.mode === 'sel-scale' && it.selectionStart && it.scaleHandle) {
      const s = it.selectionStart
      let x0 = s.x
      let y0 = s.y
      let x1 = s.x + s.w
      let y1 = s.y + s.h
      if (it.scaleHandle.includes('w')) x0 = px.x
      if (it.scaleHandle.includes('e')) x1 = px.x
      if (it.scaleHandle.startsWith('n')) y0 = px.y
      if (it.scaleHandle.startsWith('s')) y1 = px.y
      const draft = clampSelRect(
        {
          x: Math.min(x0, x1),
          y: Math.min(y0, y1),
          w: Math.max(1, Math.abs(x1 - x0)),
          h: Math.max(1, Math.abs(y1 - y0)),
        },
        st.project.width,
        st.project.height
      )
      const cur = scaleDraftRef.current
      if (
        !cur ||
        draft.x !== cur.x ||
        draft.y !== cur.y ||
        draft.w !== cur.w ||
        draft.h !== cur.h
      ) {
        scaleDraftRef.current = draft
        setScaleDraft(draft)
      }
      it.changed =
        draft.x !== s.x || draft.y !== s.y || draft.w !== s.w || draft.h !== s.h
      return
    }

    // vector interactions run via local draft preview & commit ONCE on pointerup
    if (
      (it.mode === 'vec-create' || it.mode === 'vec-handle' || it.mode === 'vec-move') &&
      it.vecBase &&
      it.vecShapeId
    ) {
      if (px.x === it.last.x && px.y === it.last.y) return
      let nextDraft: VectorShape[]
      if (it.mode === 'vec-handle' && it.vecPointIndex !== undefined) {
        nextDraft = it.vecBase.map((v) =>
          v.id === it.vecShapeId
            ? {
                ...v,
                points: v.points.map((pt, idx) => (idx === it.vecPointIndex ? { x: px.x, y: px.y } : pt)),
              }
            : v,
        )
      } else if (it.mode === 'vec-move') {
        const dx = px.x - it.start.x
        const dy = px.y - it.start.y
        nextDraft = it.vecBase.map((v) =>
          v.id === it.vecShapeId
            ? {
                ...v,
                points: v.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
              }
            : v,
        )
      } else {
        // vec-create: update endpoints (and gentle initial bend for curves)
        nextDraft = it.vecBase.map((v) => {
          if (v.id !== it.vecShapeId) return v
          if (v.kind === 'curve') {
            const dx = px.x - it.start.x
            const dy = px.y - it.start.y
            const mx = (it.start.x + px.x) / 2
            const my = (it.start.y + px.y) / 2
            // Auto-bend perpendicular by 25% so the artist immediately sees the curve & amber handle
            const cx = Math.round(mx - dy * 0.25)
            const cy = Math.round(my + dx * 0.25)
            return {
              ...v,
              points: [
                { x: it.start.x, y: it.start.y },
                { x: cx, y: cy },
                { x: px.x, y: px.y },
              ],
            }
          }
          if (v.kind === 'polygon') {
            return {
              ...v,
              points: [
                { x: Math.round((it.start.x + px.x) / 2), y: it.start.y },
                { x: px.x, y: px.y },
                { x: it.start.x, y: px.y },
              ],
            }
          }
          return {
            ...v,
            points: [
              { x: it.start.x, y: it.start.y },
              { x: px.x, y: px.y },
            ],
          }
        })
      }
      it.last = px
      it.changed = true
      vectorDraftRef.current = nextDraft
      setVectorDraft(nextDraft)
      return
    }

    const handle = it.handle
    if (!handle) return
    const { width: w, height: h } = st.project

    if (it.mode === 'paint' && it.tool) {
      // Phase 3: drag-stamping tiles snapped to tileSize grid
      if (st.tileSnap && st.tileStamp && st.tileSize <= w && st.tileSize <= h && (it.tool === 'pencil' || it.tool === 'eraser')) {
        const t = st.tileSize
        const tx = Math.floor(px.x / t) * t
        const ty = Math.floor(px.y / t) * t
        if (tx === it.last.x && ty === it.last.y) return
        const isClear = it.tool === 'eraser' || it.btn === 2
        let tileData: Uint8ClampedArray
        if (isClear) {
          tileData = new Uint8ClampedArray(t * t * 4)
        } else if (st.tileBrush && st.tileBrush.tileSize === t) {
          tileData = st.tileBrush.data
        } else {
          const solid = hexToRgba(it.btn === 2 ? st.secondary : st.primary)
          tileData = new Uint8ClampedArray(t * t * 4)
          for (let i = 0; i < t * t; i++) {
            tileData[i * 4] = solid[0]
            tileData[i * 4 + 1] = solid[1]
            tileData[i * 4 + 2] = solid[2]
            tileData[i * 4 + 3] = solid[3]
          }
        }
        const tileCols = Math.floor(w / t)
        const tileRows = Math.floor(h / t)
        const mx = Math.max(0, (tileCols - 1) * t - tx)
        const my = Math.max(0, (tileRows - 1) * t - ty)
        stampTileOntoBuffer(handle.buffer, w, h, tileData, t, tx, ty, { mode: 'replace' })
        if (st.mirrorX && tileCols > 0) {
          stampTileOntoBuffer(handle.buffer, w, h, tileData, t, mx, ty, { mode: 'replace' })
        }
        if (st.mirrorY && tileRows > 0) {
          stampTileOntoBuffer(handle.buffer, w, h, tileData, t, tx, my, { mode: 'replace' })
          if (st.mirrorX && tileCols > 0) {
            stampTileOntoBuffer(handle.buffer, w, h, tileData, t, mx, my, { mode: 'replace' })
          }
        }
        it.last = { x: tx, y: ty }
        it.changed = true
        st.bump()
        return
      }
      if (px.x === it.last.x && px.y === it.last.y) return
      if (it.tool === 'shade') {
        const mode: ShadeMode = it.shadeMode ?? 'darken'
        const stepChanged = applyShadeLine(
          handle.buffer,
          w,
          h,
          it.last.x,
          it.last.y,
          px.x,
          px.y,
          st.brushSize,
          st.project.palette,
          mode,
          {
            mirrorX: st.mirrorX,
            mirrorY: st.mirrorY,
            wrap: st.tiledWrap,
            shape: st.brushShape,
            visited: it.shadeVisited,
          },
        )
        it.last = px
        if (stepChanged) {
          it.changed = true
          st.bump()
        }
        return
      }
      const c: [number, number, number, number] = it.tool === 'eraser'
        ? [0, 0, 0, 0]
        : hexToRgba(it.btn === 2 ? st.secondary : st.primary)
      // dither pencil/eraser: 1px + dither ON → checker stamps (own path —
      // the pixel-perfect tracker assumes every adjacent cell)
      if (st.dither && st.brushSize === 1 && !st.customBrush && !st.mirrorX && !st.mirrorY &&
        (it.tool === 'pencil' || it.tool === 'eraser')) {
        const pts: Array<{ x: number; y: number }> = []
        let x = it.last.x, y = it.last.y
        const dx = Math.abs(px.x - x), dy = Math.abs(px.y - y)
        const sx = it.last.x < px.x ? 1 : -1, sy = it.last.y < px.y ? 1 : -1
        let err = dx - dy
        for (let i = 0; i <= dx + dy + 1; i++) {
          const wx = st.tiledWrap ? wrapCoord(x, w) : x
          const wy = st.tiledWrap ? wrapCoord(y, h) : y
          if ((wx + wy) % 2 === 0) pts.push({ x: wx, y: wy })
          if (x === px.x && y === px.y) break
          const e2 = 2 * err
          if (e2 > -dy) { err -= dy; x += sx }
          if (e2 < dx) { err += dx; y += sy }
        }
        for (const p of pts) stampBrush(handle.buffer, w, h, p.x, p.y, 1, c, false, st.brushShape)
        it.last = px
        it.changed = true
        st.bump()
        return
      }
      // pixel-perfect freehand: 1px pencil/eraser, no custom brush, no mirror, no wrap
      if (it.pp && !st.customBrush && !st.mirrorX && !st.mirrorY && !st.tiledWrap && st.brushSize === 1) {
        pixelPerfectStroke(it.pp, px, handle.buffer, w, h, c, st.brushShape)
        it.last = px
        it.changed = true
        st.bump()
        return
      }
      if (st.customBrush) {
        // interpolate stamps along the segment so fast strokes stay connected
        const steps = Math.max(1, Math.hypot(px.x - it.last.x, px.y - it.last.y))
        for (let s = 0; s <= steps; s++) {
          const sx = Math.round(it.last.x + ((px.x - it.last.x) * s) / steps)
          const sy = Math.round(it.last.y + ((px.y - it.last.y) * s) / steps)
          stampCustomBuffer(
            handle.buffer, w, h,
            sx, sy,
            st.customBrush, st.mirrorX, st.tool === 'eraser',
          )
          if (st.mirrorY) {
            stampCustomBuffer(
              handle.buffer, w, h,
              sx, h - 1 - sy,
              st.customBrush, st.mirrorX, st.tool === 'eraser',
            )
          }
        }
      } else if (st.tiledWrap) {
        const lineC: [number, number, number, number] = it.tool === 'eraser' ? [0, 0, 0, 0] : c
        drawLineWrapped(handle.buffer, w, h, it.last.x, it.last.y, px.x, px.y, st.brushSize, lineC, st.mirrorX, st.mirrorY, st.brushShape)
      } else {
        const lineC: [number, number, number, number] = it.tool === 'eraser' ? [0, 0, 0, 0] : c
        drawLinePixels(handle.buffer, w, h, it.last.x, it.last.y, px.x, px.y, st.brushSize, lineC, st.mirrorX, st.brushShape)
        if (st.mirrorY) {
          drawLinePixels(handle.buffer, w, h, it.last.x, h - 1 - it.last.y, px.x, h - 1 - px.y, st.brushSize, lineC, st.mirrorX, st.brushShape)
        }
      }
      it.last = px
      it.changed = true
      st.bump()
      return
    }

    if (it.mode === 'shape' && it.snapshot) {
      if (px.x === it.last.x && px.y === it.last.y && e.shiftKey === it.lastShift) return
      it.lastShift = e.shiftKey
      handle.buffer.set(it.snapshot)
      if (it.tool === 'line') {
        const c = hexToRgba(st.primary)
        drawLinePixels(handle.buffer, w, h, it.start.x, it.start.y, px.x, px.y, st.brushSize, c, st.mirrorX, st.brushShape)
        if (st.mirrorY) {
          drawLinePixels(handle.buffer, w, h, it.start.x, h - 1 - it.start.y, px.x, h - 1 - px.y, st.brushSize, c, st.mirrorX, st.brushShape)
        }
      } else if (it.tool === 'rect') {
        const filled = e.shiftKey ? !st.ellipseFilled : st.ellipseFilled
        const c = hexToRgba(filled ? st.secondary : st.primary)
        drawRectPixels(handle.buffer, w, h, it.start.x, it.start.y, px.x, px.y, st.brushSize, c, filled, st.mirrorX, st.brushShape)
        if (st.mirrorY) {
          drawRectPixels(handle.buffer, w, h, it.start.x, h - 1 - it.start.y, px.x, h - 1 - px.y, st.brushSize, c, filled, st.mirrorX, st.brushShape)
        }
      } else if (it.tool === 'gradient') {
        const fromC = hexToRgba(st.primary)
        const toC: [number, number, number, number] =
          st.gradientToAlpha || it.btn === 2 ? [0, 0, 0, 0] : hexToRgba(st.secondary)
        drawDitherGradientPixels(handle.buffer, w, h, it.start.x, it.start.y, px.x, px.y, fromC, toC, {
          mirrorX: st.mirrorX,
          mirrorY: st.mirrorY,
          clipRect: st.selection,
        })
      } else {
        // ellipse: outline uses the primary color; filled uses the secondary
        // (v3.1 §2.1 shape convention). Shift inverts the fill toggle.
        const filled = e.shiftKey ? !st.ellipseFilled : st.ellipseFilled
        const c = hexToRgba(filled ? st.secondary : st.primary)
        drawEllipsePixels(handle.buffer, w, h, it.start.x, it.start.y, px.x, px.y, st.brushSize, c, filled, st.mirrorX)
        if (st.mirrorY) {
          drawEllipsePixels(handle.buffer, w, h, it.start.x, h - 1 - it.start.y, px.x, h - 1 - px.y, st.brushSize, c, filled, st.mirrorX)
        }
      }
      it.last = px
      it.changed = true
      st.bump()
      return
    }

    if (it.mode === 'sel-move' && it.snapshot && it.selectionStart) {
      const dx = px.x - it.start.x
      const dy = px.y - it.start.y
      if (dx === (it.moveDx ?? 0) && dy === (it.moveDy ?? 0)) {
        return
      }
      composeSelectionMove(
        handle.buffer,
        it.snapshot,
        w,
        h,
        it.selectionStart,
        dx,
        dy
      )
      it.moveDx = dx
      it.moveDy = dy
      it.changed = dx !== 0 || dy !== 0
      it.last = px
      st.bump()
      return
    }

    if (it.mode === 'move' && it.snapshot) {
      if (px.x === it.last.x && px.y === it.last.y) return
      const dx = px.x - it.start.x
      const dy = px.y - it.start.y
      const moved = moveBuffer(it.snapshot, w, h, dx, dy)
      handle.buffer.set(moved)
      it.last = px
      it.changed = dx !== 0 || dy !== 0
      st.bump()
    }
  }

  const finishInteraction = () => {
    const st = useEditor.getState()
    const it = interactionRef.current
    interactionRef.current = null
    if (!it || it.mode === 'pan') return
    if (it.mode === 'paint' && it.tool) {
      const label =
        it.tool === 'eraser'
          ? 'Eraser'
          : it.tool === 'shade'
            ? it.shadeMode === 'lighten'
              ? 'Shade (lighten)'
              : 'Shade (darken)'
            : 'Pencil'
      st.endStroke(label, it.changed)
    } else if (it.mode === 'shape' && it.tool) {
      const shapeLabel =
        it.tool === 'line'
          ? 'Line'
          : it.tool === 'ellipse'
            ? 'Ellipse'
            : it.tool === 'gradient'
              ? 'Bayer gradient'
              : 'Rect'
      st.endStroke(shapeLabel, it.changed)
    } else if (it.mode === 'move') {
      st.endStroke('Move layer', it.changed)
    } else if (it.mode === 'marquee-create') {
      // a click without a drag collapses to a deselect (predictable UX)
      const st2 = useEditor.getState()
      if (st2.selection && st2.selection.w <= 1 && st2.selection.h <= 1 && !it.changed) {
        st2.setSelection(null)
      }
    } else if (it.mode === 'sel-scale' && it.selectionStart) {
      // commit: NN-resample the content into the dragged footprint (one
      // undoable scaleTo op; the store clamps + no-ops identical footprints)
      const draft = scaleDraftRef.current
      scaleDraftRef.current = null
      setScaleDraft(null)
      if (draft) {
        const changed =
          draft.x !== it.selectionStart.x ||
          draft.y !== it.selectionStart.y ||
          draft.w !== it.selectionStart.w ||
          draft.h !== it.selectionStart.h
        if (changed) useEditor.getState().selectionScaleTo(draft)
      }
    } else if (it.mode === 'vec-create' || it.mode === 'vec-handle' || it.mode === 'vec-move') {
      const draft = vectorDraftRef.current
      vectorDraftRef.current = null
      setVectorDraft(null)
      if (draft && it.changed) {
        const label =
          it.mode === 'vec-create'
            ? 'Add vector shape'
            : it.mode === 'vec-handle'
              ? 'Move vector node'
              : 'Move vector shape'
        useEditor.getState().setActiveCelVectors(draft, label)
      }
    } else if (it.mode === 'sel-move' && it.selectionStart) {
      // commit the final offset into history (the working buffer already
      // holds the preview; endStroke diffs it against the stroke start)
      useEditor
        .getState()
        .endStroke('Move selection', it.changed)
      if (it.changed) {
        const project = useEditor.getState().project
        useEditor.setState({
          selection: shiftRectClamped(
            it.selectionStart,
            it.moveDx ?? 0,
            it.moveDy ?? 0,
            project.width,
            project.height
          ),
        })
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishInteraction()
    const canvas = canvasRef.current
    if (canvas?.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
  }

  const onPointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    cancelInteraction()
    const canvas = canvasRef.current
    if (canvas?.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
  }

  const scaleRect = tool === 'marquee' && !playing ? scaleDraft ?? selection : null
  const activeScaleHandle = scaleRect ? hoveredScaleHandle : null

  const cursor = playing
    ? 'default'
    : activeScaleHandle
      ? HANDLE_CURSOR[activeScaleHandle]
      : tool === 'move'
        ? 'move'
        : tool === 'marquee' && selection && hover && pointInSelection(selection, hover.x, hover.y)
          ? 'move'
          : 'crosshair'

  return (
    <div
      className={`@container relative min-w-0 flex-1 overflow-hidden bg-zinc-900/60 ${
        dragOver ? 'ring-2 ring-inset ring-frost-400/60' : ''
      }`}
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        dragDepthRef.current += 1
        setDragOver(true)
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepthRef.current = 0
        setDragOver(false)
        const f = e.dataTransfer.files?.[0]
        if (!f || !f.type.startsWith('image/')) return
        void f.arrayBuffer().then(async (buf) => {
          try {
            const bmp = await createImageBitmap(new Blob([buf], { type: f.type }))
            const project = useEditor.getState().project
            // Extract native source RGBA (capped to 2048px) and run deterministic
            // pixel conversion + auto-centering via normalizeV2 instead of raw 2D resample.
            const maxSrc = 2048
            const preScale = bmp.width > maxSrc || bmp.height > maxSrc ? Math.min(maxSrc / bmp.width, maxSrc / bmp.height) : 1
            const sw = Math.max(1, Math.round(bmp.width * preScale))
            const sh = Math.max(1, Math.round(bmp.height * preScale))
            const off = document.createElement('canvas')
            off.width = sw
            off.height = sh
            const octx = off.getContext('2d')
            if (!octx) return
            octx.imageSmoothingEnabled = false
            octx.drawImage(bmp, 0, 0, sw, sh)
            bmp.close()
            const srcRgba = new Uint8ClampedArray(octx.getImageData(0, 0, sw, sh).data)
            const finalBuf =
              sw === project.width && sh === project.height
                ? srcRgba
                : normalizeV2(srcRgba, sw, sh, {
                    ...DEFAULT_NORMALIZE2_OPTIONS,
                    targetW: project.width,
                    targetH: project.height,
                    removeBg: false,
                    paletteMode: 'off',
                    outlineCleanup: false,
                    gridSnap: 'auto',
                    fit: 'contain',
                    paddingPct: 0,
                  }).buffer
            const ref = useEditor.getState().importCandidateAsLayer(
              finalBuf,
              `dropped: ${f.name.slice(0, 24)}`,
            )
            if (ref) toast({ title: 'Image imported as layer', description: f.name.slice(0, 40) })
          } catch (err) {
            toast({ title: 'Drop import failed', description: friendlyError(err), variant: 'destructive' })
          }
        })
      }}
    >
      <div
        ref={containerRef}
        className="absolute inset-0 overflow-hidden"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={onContainerPointerDown}
        onPointerMove={onContainerPointerMove}
        onPointerUp={onContainerPointerUp}
        onPointerCancel={onContainerPointerUp}
      >
        <div
          ref={boardRef}
          className={`pixelforge-canvas-checker absolute left-0 top-0 rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.12),0_12px_40px_rgba(0,0,0,0.45)] ${
            tiledWrap ? 'ring-1 ring-teal-400/75' : ''
          }`}
        >
          {/* 3×3 seamless tiled wrap preview: 8 live neighbor copies around the active tile */}
          {tiledWrap && (
            <canvas
              ref={tileWrapRef}
              className="pointer-events-none absolute select-none opacity-65"
              style={{ imageRendering: 'pixelated', filter: grayscale ? 'grayscale(1)' : undefined }}
              aria-hidden
            />
          )}
          {/* signature: soft focus halo hugging the board (system blue) */}
          <div className="pf-ticks pointer-events-none absolute inset-0 rounded-md" aria-hidden />
          <canvas
            ref={canvasRef}
            className="absolute left-0 top-0 touch-none select-none"
            style={{ cursor, imageRendering: 'pixelated', filter: grayscale ? 'grayscale(1)' : undefined }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            onPointerLeave={(e) => {
              useEditor.getState().setHover(null)
              setHoveredScaleHandle(null)
              onPointerUp(e)
            }}
          />

          {/* live AI artist cursor + pixel-glow trail while an IDE agent draws */}
          <AiLiveCanvasOverlay
            width={W}
            height={H}
            zoom={zoom}
            clipId={activeClipForOverlay.id}
            frameId={activeFrameId}
          />

          {/* free-scale handles — visual only (pointer-events-none; the canvas
              hit-tests them) — they track the live draft while dragging */}
          {scaleRect && (
            <div className="pointer-events-none absolute inset-0">
              {handlePoints(scaleRect).map((h) => (
                <div
                  key={h.id}
                  className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-zinc-900 bg-teal-300 shadow"
                  style={{ left: h.x * zoom, top: h.y * zoom }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* floating animation preview — lives on the edit area itself */}
      <MemoPreviewOverlay />

      {/* floating palette — draggable + hideable (same pattern as preview) */}
      <MemoPalettePanel />

      {/* floating reference image — draw "under" a semi-transparent picture */}
      <MemoReferenceOverlay />

      {/* floating view controls — draggable + hideable (persisted) */}
      <MemoViewToolbar onZoomBy={zoomBy} onFit={fitView} />

      {/* top-center HUD stack — AI Live pill, contextual tool options, and empty-frame hint
          stack vertically in one flex column with corner clearance for Palette (left) and Ref (right) */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex flex-col items-center gap-1.5 md:left-[236px] md:right-[104px]">
        <AiLiveStatusPill />
        <MemoToolOptionsBar />
        {frameEmpty && !playing && (
          <div
            role="status"
            className="pointer-events-none rounded-md border border-zinc-700 bg-zinc-950/95 px-3 py-1.5 text-center shadow-lg"
          >
            <p className="text-[11px] text-zinc-100">
              Frame {Math.min(activeFrameIndex + 1, getActiveClip(useEditor.getState()).frames.length)} is empty
            </p>
            <p className="mt-0.5 text-[10px] text-zinc-400">
              draw here — your other frames are safe on the timeline below
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
