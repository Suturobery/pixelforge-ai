// PixelForge AI — Phase 3+: Tileset Stamp Picker + Live Animated Level Mockup
//
// Features:
//   • Tile sizes: 8, 16, 24, 32, 48, 64px
//   • Live auto-refreshing active Tile Brush as you edit the tileset
//   • Rotate 90° CW (Q), Flip H, Flip V, Reset + Main Canvas Ghost Stamp
//   • 2-Layer Level Mockup Room (Ground + alpha-composited Overlay/Props)
//   • Room Undo / Redo + live Hover Ghost Preview + Alt+click Eyedropper
//   • Animated multi-frame tiles playback + Expandable Theater Modal
//   • Full-room Bake to Clip (with optional auto-resize up to 256×256) + Export PNG

'use client'

import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  TILE_SIZES,
  composeFrameRgba,
  composeLevelMockup,
  encodePng,
  extractTilesetGrid,
  patchLevelMockupCell,
  transformTileBuffer,
  type LevelMockupCell,
  type SlicedTile,
  type TileRotation,
} from '@pixelforge/core'
import { useEditor, type TileBrush } from '@/lib/pixelforge/store'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useToast } from '@/hooks/use-toast'
import {
  Grid3X3,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  RotateCcw,
  Stamp,
  Play,
  Pause,
  Trash2,
  Download,
  Layers,
  Eye,
  EyeOff,
  SquareDashed,
  Undo2,
  Redo2,
  Maximize2,
} from 'lucide-react'

const ROOM_PRESETS = [
  { label: '6×4', cols: 6, rows: 4 },
  { label: '8×6', cols: 8, rows: 6 },
  { label: '12×8', cols: 12, rows: 8 },
  { label: '16×12', cols: 16, rows: 12 },
  { label: '24×16', cols: 24, rows: 16 },
  { label: '32×24', cols: 32, rows: 24 },
] as const

const ROOM_MIN_DIM = 1
const ROOM_MAX_DIM = 32
const ROOM_ZOOMS = ['fit', 1, 2, 3] as const
type RoomZoom = (typeof ROOM_ZOOMS)[number]

type RoomLayerId = 'ground' | 'overlay'

interface RoomSnapshot {
  ground: Array<LevelMockupCell | null>
  overlay: Array<LevelMockupCell | null>
}

const ROOM_UNDO_CAP = 40

function cloneSnapshot(s: RoomSnapshot): RoomSnapshot {
  return {
    ground: s.ground.map((c) => (c ? { ...c } : null)),
    overlay: s.overlay.map((c) => (c ? { ...c } : null)),
  }
}

function buffersDiffer(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return true
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return true
  }
  return false
}

function TileThumb({
  buffer,
  size,
  displayPx = 36,
}: {
  buffer: Uint8ClampedArray
  size: number
  displayPx?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, size, size)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), size, size), 0, 0)
  }, [buffer, size])
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      style={{ width: displayPx, height: displayPx, imageRendering: 'pixelated' }}
      className="pixelforge-checker rounded-sm"
      aria-hidden
    />
  )
}

/**
 * Zero-lag viewport-virtualized Tileset Sheet Picker.
 * - Uploads the tileset frame ONCE to a tiny offscreen GPU canvas (<=256×256)
 *   so scrolling does pure GPU-to-GPU drawImage blits with ZERO putImageData!
 * - Draws ONLY the visible rows synchronously on scroll (zero 1-frame rAF rubber-band lag).
 * - Updates the hover highlight box imperatively via DOM ref (zero React re-renders on mousemove/scroll).
 */
const TilesetSheetCanvas = memo(function TilesetSheetCanvas({
  tiles,
  sourceRgba,
  sourceW,
  sourceH,
  tileSize,
  minCellPx,
  selectedTileIndex,
  onPickTile,
  maxHeightClass,
}: {
  tiles: readonly SlicedTile[]
  sourceRgba: Uint8ClampedArray | null
  sourceW: number
  sourceH: number
  tileSize: number
  minCellPx: number
  selectedTileIndex: number | null
  onPickTile: (tileIndex: number) => void
  maxHeightClass: string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hoverBoxRef = useRef<HTMLDivElement>(null)
  const hitAreaRef = useRef<HTMLDivElement>(null)
  const sourceSheetRef = useRef<{ canvas: HTMLCanvasElement; imgData: ImageData; w: number; h: number } | null>(null)
  const checkerPatRef = useRef<{ chk: number; pattern: CanvasPattern | null } | null>(null)
  const scrollTopRef = useRef(0)
  const hoverIdxRef = useRef<number | null>(null)
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 250, h: 220 })

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => {
      // Subtract padding (p-1 = 8px) so the canvas never triggers horizontal scroll
      const w = Math.max(120, el.clientWidth - 8)
      const h = Math.max(120, el.clientHeight || 220)
      setViewport((prev) =>
        Math.abs(prev.w - w) > 1 || Math.abs(prev.h - h) > 1 ? { w, h } : prev,
      )
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Upload the full tileset frame ONCE per sprite edit (not per tile, not per scroll!)
  useEffect(() => {
    if (!sourceRgba || sourceW <= 0 || sourceH <= 0 || sourceRgba.length < sourceW * sourceH * 4) return
    let sheet = sourceSheetRef.current
    if (!sheet || sheet.w !== sourceW || sheet.h !== sourceH) {
      const sc = document.createElement('canvas')
      sc.width = sourceW
      sc.height = sourceH
      const sctx = sc.getContext('2d')
      if (!sctx) return
      sheet = { canvas: sc, imgData: sctx.createImageData(sourceW, sourceH), w: sourceW, h: sourceH }
      sourceSheetRef.current = sheet
    }
    const sctx = sheet.canvas.getContext('2d')
    if (!sctx) return
    sheet.imgData.data.set(sourceRgba)
    sctx.putImageData(sheet.imgData, 0, 0)
  }, [sourceRgba, sourceW, sourceH])

  const gap = 4
  const pad = 4
  const availW = Math.max(112, viewport.w - pad * 2)
  const columns = Math.max(3, Math.floor((availW + gap) / (minCellPx + gap)))
  const cellPx = Math.max(28, Math.floor((availW - (columns - 1) * gap) / columns))
  const stride = cellPx + gap
  const rows = Math.max(1, Math.ceil(tiles.length / columns))
  const cssW = pad * 2 + columns * cellPx + Math.max(0, columns - 1) * gap
  const totalH = pad * 2 + rows * cellPx + Math.max(0, rows - 1) * gap
  const canvasCssH = Math.min(totalH, Math.max(120, viewport.h))

  const drawVisibleRows = useCallback(() => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    const bw = Math.max(1, Math.round(cssW * dpr))
    const bh = Math.max(1, Math.round(canvasCssH * dpr))
    if (cv.width !== bw || cv.height !== bh) {
      cv.width = bw
      cv.height = bh
      checkerPatRef.current = null
    }

    const chk = Math.max(4, Math.floor(cellPx / 6))
    if (!checkerPatRef.current || checkerPatRef.current.chk !== chk) {
      const patCv = document.createElement('canvas')
      patCv.width = chk * 2
      patCv.height = chk * 2
      const pctx = patCv.getContext('2d')
      if (pctx) {
        pctx.fillStyle = '#18181b'
        pctx.fillRect(0, 0, chk * 2, chk * 2)
        pctx.fillStyle = '#222227'
        pctx.fillRect(0, 0, chk, chk)
        pctx.fillRect(chk, chk, chk, chk)
        checkerPatRef.current = { chk, pattern: ctx.createPattern(patCv, 'repeat') }
      }
    }

    const scrollTop = Math.max(0, Math.min(Math.max(0, totalH - canvasCssH), scrollTopRef.current))
    const startRow = Math.max(0, Math.floor((scrollTop - pad) / stride))
    const endRow = Math.min(rows - 1, Math.ceil((scrollTop + canvasCssH - pad) / stride))
    const startIdx = startRow * columns
    const endIdx = Math.min(tiles.length - 1, (endRow + 1) * columns - 1)

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, canvasCssH)
    ctx.imageSmoothingEnabled = false
    ctx.font = '600 8px monospace'

    const checkerFill = checkerPatRef.current?.pattern ?? '#1c1c20'
    const sheetCanvas = sourceSheetRef.current?.canvas ?? null

    for (let i = startIdx; i <= endIdx; i++) {
      const tile = tiles[i]!
      const col = i % columns
      const row = Math.floor(i / columns)
      const x = pad + col * stride
      const y = pad + row * stride - scrollTop

      // Single-call checkerboard backdrop via cached pattern
      ctx.fillStyle = checkerFill
      ctx.fillRect(x, y, cellPx, cellPx)

      if (!tile.empty && sheetCanvas) {
        // Pure GPU-to-GPU blit from pre-uploaded source tileset (zero putImageData on scroll!)
        ctx.drawImage(
          sheetCanvas,
          tile.col * tileSize,
          tile.row * tileSize,
          tileSize,
          tileSize,
          x + 2,
          y + 2,
          cellPx - 4,
          cellPx - 4,
        )
      }

      const isSelected = selectedTileIndex === tile.index
      ctx.lineWidth = isSelected ? 1.5 : 1
      ctx.strokeStyle = isSelected ? '#2dd4bf' : 'rgba(63, 63, 70, 0.85)'
      ctx.strokeRect(x + 0.5, y + 0.5, cellPx - 1, cellPx - 1)

      // Compact index badge (fast digit width estimate avoids per-tile measureText)
      const label = String(tile.index)
      const tw = label.length * 5 + 5
      ctx.fillStyle = isSelected ? 'rgba(13, 148, 136, 0.85)' : 'rgba(0, 0, 0, 0.72)'
      ctx.fillRect(x + cellPx - tw - 1, y + cellPx - 11, tw, 10)
      ctx.fillStyle = isSelected ? '#f0fdfa' : '#a1a1aa'
      ctx.fillText(label, x + cellPx - tw + 1, y + cellPx - 3)
    }
  }, [tiles, sourceRgba, tileSize, columns, rows, cellPx, selectedTileIndex, cssW, canvasCssH, totalH, stride])

  useEffect(() => {
    drawVisibleRows()
  }, [drawVisibleRows])

  // Synchronous draw on scroll eliminates the 1-frame rAF rubber-band lag with position:sticky
  const handleScroll = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    scrollTopRef.current = el.scrollTop
    drawVisibleRows()
  }, [drawVisibleRows])

  const slotAt = (e: React.MouseEvent<HTMLDivElement>): number | null => {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const lx = e.clientX - rect.left - pad
    const ly = e.clientY - rect.top - pad
    if (lx < 0 || ly < 0) return null
    const col = Math.floor(lx / stride)
    const row = Math.floor(ly / stride)
    if (col < 0 || col >= columns || row < 0 || row >= rows) return null
    if (lx - col * stride > cellPx || ly - row * stride > cellPx) return null
    const idx = row * columns + col
    return idx >= 0 && idx < tiles.length ? idx : null
  }

  const updateHoverOverlay = (idx: number | null) => {
    if (hoverIdxRef.current === idx) return
    hoverIdxRef.current = idx
    const box = hoverBoxRef.current
    const hit = hitAreaRef.current
    if (!box) return
    if (idx === null || !tiles[idx]) {
      box.style.display = 'none'
      if (hit) hit.removeAttribute('title')
      return
    }
    const tile = tiles[idx]!
    const hc = idx % columns
    const hr = Math.floor(idx / columns)
    box.style.display = 'block'
    box.style.transform = `translate3d(${pad + hc * stride}px, ${pad + hr * stride}px, 0)`
    box.style.width = `${cellPx}px`
    box.style.height = `${cellPx}px`
    if (hit) hit.title = `Tile #${tile.index} (col ${tile.col}, row ${tile.row})`
  }

  return (
    <div
      ref={wrapRef}
      onScroll={handleScroll}
      className={`pixelforge-scroll w-full overflow-y-auto overflow-x-hidden rounded border border-zinc-800/80 bg-zinc-950/70 p-1 ${maxHeightClass}`}
    >
      <div
        ref={hitAreaRef}
        style={{ width: cssW, height: totalH }}
        className="relative mx-auto cursor-pointer"
        onMouseMove={(e) => updateHoverOverlay(slotAt(e))}
        onMouseLeave={() => updateHoverOverlay(null)}
        onClick={(e) => {
          const idx = slotAt(e)
          if (idx !== null && tiles[idx]) onPickTile(tiles[idx]!.index)
        }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: cssW, height: canvasCssH, imageRendering: 'pixelated' }}
          className="pointer-events-none sticky top-0 block"
        />
        <div
          ref={hoverBoxRef}
          aria-hidden
          style={{ display: 'none' }}
          className="pointer-events-none absolute left-0 top-0 border border-zinc-400/90 will-change-transform"
        />
      </div>
    </div>
  )
})

interface InteractiveRoomCanvasHandle {
  patchCell: (col: number, row: number) => void
}

function InteractiveRoomCanvas({
  mockup,
  cols,
  rows,
  tileSize,
  tileBrush,
  showGrid,
  handleRef,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  className,
}: {
  mockup: { width: number; height: number; buffer: Uint8ClampedArray }
  cols: number
  rows: number
  tileSize: number
  tileBrush: TileBrush | null
  showGrid: boolean
  handleRef?: React.RefObject<InteractiveRoomCanvasHandle | null>
  onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>, cell: { col: number; row: number }) => void
  onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>, cell: { col: number; row: number }) => void
  onPointerUp: () => void
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const baseCanvasRef = useRef<{ canvas: HTMLCanvasElement; imgData: ImageData; w: number; h: number } | null>(null)
  const ghostCanvasRef = useRef<{ canvas: HTMLCanvasElement; data: Uint8ClampedArray | null; size: number } | null>(null)
  const [hoverCell, setHoverCell] = useState<{ col: number; row: number } | null>(null)
  const hoverCellRef = useRef<{ col: number; row: number } | null>(null)
  const mockupRef = useRef(mockup)
  const tileBrushRef = useRef(tileBrush)
  const tileSizeRef = useRef(tileSize)

  useEffect(() => {
    hoverCellRef.current = hoverCell
  }, [hoverCell])
  useEffect(() => {
    mockupRef.current = mockup
    tileBrushRef.current = tileBrush
    tileSizeRef.current = tileSize
  }, [mockup, tileBrush, tileSize])

  const blitToScreen = useCallback(() => {
    const cv = canvasRef.current
    const base = baseCanvasRef.current
    const curMockup = mockupRef.current
    if (!cv || !base || curMockup.width <= 0 || curMockup.height <= 0) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    if (cv.width !== curMockup.width || cv.height !== curMockup.height) {
      cv.width = curMockup.width
      cv.height = curMockup.height
    }
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, curMockup.width, curMockup.height)
    ctx.drawImage(base.canvas, 0, 0)

    const hc = hoverCellRef.current
    const brush = tileBrushRef.current
    const tSize = tileSizeRef.current
    if (hc && brush && brush.tileSize === tSize) {
      let ghost = ghostCanvasRef.current
      if (!ghost || ghost.size !== tSize) {
        const gc = document.createElement('canvas')
        gc.width = tSize
        gc.height = tSize
        ghost = { canvas: gc, data: null, size: tSize }
        ghostCanvasRef.current = ghost
      }
      if (ghost.data !== brush.data) {
        const gctx = ghost.canvas.getContext('2d')
        if (gctx) {
          gctx.putImageData(new ImageData(new Uint8ClampedArray(brush.data), tSize, tSize), 0, 0)
          ghost.data = brush.data
        }
      }
      ctx.save()
      ctx.globalAlpha = 0.72
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(ghost.canvas, hc.col * tSize, hc.row * tSize)
      ctx.restore()
    }
  }, [])

  // O(1) incremental tile upload during pointer drag: copies & uploads ONLY the 1 changed cell!
  useImperativeHandle(
    handleRef,
    () => ({
      patchCell(col: number, row: number) {
        const base = baseCanvasRef.current
        const curMockup = mockupRef.current
        const tSize = tileSizeRef.current
        if (!base || base.w !== curMockup.width || base.h !== curMockup.height) return
        const ox = col * tSize
        const oy = row * tSize
        if (ox < 0 || oy < 0 || ox + tSize > base.w || oy + tSize > base.h) return
        const bctx = base.canvas.getContext('2d')
        if (!bctx) return
        const dst = base.imgData.data
        const src = curMockup.buffer
        const rowStride = base.w * 4
        const cellBytes = tSize * 4
        for (let dy = 0; dy < tSize; dy++) {
          const start = (oy + dy) * rowStride + ox * 4
          dst.set(src.subarray(start, start + cellBytes), start)
        }
        bctx.putImageData(base.imgData, 0, 0, ox, oy, tSize, tSize)
        blitToScreen()
      },
    }),
    [blitToScreen],
  )

  // Step 1: Upload room RGBA into cached offscreen base canvas ONLY when full mockup changes
  useEffect(() => {
    if (mockup.width <= 0 || mockup.height <= 0 || mockup.buffer.length < mockup.width * mockup.height * 4) return
    let base = baseCanvasRef.current
    if (!base || base.w !== mockup.width || base.h !== mockup.height) {
      const bc = document.createElement('canvas')
      bc.width = mockup.width
      bc.height = mockup.height
      const bctx = bc.getContext('2d')
      if (!bctx) return
      base = { canvas: bc, imgData: bctx.createImageData(mockup.width, mockup.height), w: mockup.width, h: mockup.height }
      baseCanvasRef.current = base
    }
    const bctx = base.canvas.getContext('2d')
    if (!bctx) return
    base.imgData.data.set(mockup.buffer)
    bctx.putImageData(base.imgData, 0, 0)
  }, [mockup])

  // Step 2: Blit cached base + cached hover ghost
  useEffect(() => {
    blitToScreen()
  }, [mockup, hoverCell, tileBrush, tileSize, blitToScreen])

  const cellAt = (e: React.PointerEvent<HTMLCanvasElement>): { col: number; row: number } | null => {
    const cv = canvasRef.current
    if (!cv) return null
    const rect = cv.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * cols)
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * rows)
    if (col < 0 || row < 0 || col >= cols || row >= rows) return null
    return { col, row }
  }

  return (
    <div className={`relative overflow-hidden rounded-md border border-zinc-800 bg-zinc-950 ${className ?? ''}`}>
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.preventDefault()
          const c = cellAt(e)
          if (!c) return
          setHoverCell((prev) => (prev && prev.col === c.col && prev.row === c.row ? prev : c))
          e.currentTarget.setPointerCapture(e.pointerId)
          onPointerDown(e, c)
        }}
        onPointerMove={(e) => {
          const c = cellAt(e)
          setHoverCell((prev) => {
            if (!c && !prev) return prev
            if (c && prev && prev.col === c.col && prev.row === c.row) return prev
            return c
          })
          if (c) onPointerMove(e, c)
        }}
        onPointerLeave={() => setHoverCell(null)}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
        className="pixelforge-checker block w-full cursor-crosshair touch-none"
        style={{
          aspectRatio: `${cols} / ${rows}`,
          imageRendering: 'pixelated',
        }}
      />
      {showGrid && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
            backgroundSize: `${100 / cols}% ${100 / rows}%`,
          }}
        />
      )}
      {hoverCell && (
        <div
          aria-hidden
          className="pointer-events-none absolute border border-teal-400/90 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
          style={{
            left: `${(hoverCell.col / cols) * 100}%`,
            top: `${(hoverCell.row / rows) * 100}%`,
            width: `${100 / cols}%`,
            height: `${100 / rows}%`,
          }}
        />
      )}
    </div>
  )
}

export function TilesPanel() {
  const project = useEditor((s) => s.project)
  const activeClipId = useEditor((s) => s.activeClipId)
  const activeFrameIndex = useEditor((s) => s.activeFrameIndex)
  const docVersion = useEditor((s) => s.docVersion)
  const renderTick = useEditor((s) => s.renderTick)
  const rightTab = useEditor((s) => s.rightTab)
  const rightOpen = useEditor((s) => s.rightOpen)
  const tileSize = useEditor((s) => s.tileSize)
  const setTileSize = useEditor((s) => s.setTileSize)
  const tileSnap = useEditor((s) => s.tileSnap)
  const tileStamp = useEditor((s) => s.tileStamp)
  const setTileSnap = useEditor((s) => s.setTileSnap)
  const setTileStamp = useEditor((s) => s.setTileStamp)
  const setTool = useEditor((s) => s.setTool)
  const tileBrush = useEditor((s) => s.tileBrush)
  const setTileBrush = useEditor((s) => s.setTileBrush)
  const rotateTileBrushCW = useEditor((s) => s.rotateTileBrushCW)
  const flipTileBrushH = useEditor((s) => s.flipTileBrushH)
  const flipTileBrushV = useEditor((s) => s.flipTileBrushV)
  const resetTileBrushTransform = useEditor((s) => s.resetTileBrushTransform)
  const bakeMockupToNewClip = useEditor((s) => s.bakeMockupToNewClip)
  const { toast } = useToast()

  const [sourceClipId, setSourceClipId] = useState<string>('')
  const [hideEmpty, setHideEmpty] = useState(false)
  const [roomDims, setRoomDims] = useState<{ cols: number; rows: number }>({ cols: 8, rows: 6 })
  const [roomZoom, setRoomZoom] = useState<RoomZoom>('fit')

  // 2-Layer Room State (Ground + Overlay/Props) with full Undo/Redo stacks
  const [room, setRoom] = useState<RoomSnapshot>(() => ({
    ground: new Array<LevelMockupCell | null>(8 * 6).fill(null),
    overlay: new Array<LevelMockupCell | null>(8 * 6).fill(null),
  }))
  const roomRef = useRef<RoomSnapshot>(room)
  useEffect(() => {
    roomRef.current = room
  }, [room])

  const [roomUndo, setRoomUndo] = useState<RoomSnapshot[]>([])
  const [roomRedo, setRoomRedo] = useState<RoomSnapshot[]>([])
  const [activeRoomLayer, setActiveRoomLayer] = useState<RoomLayerId>('ground')
  const [showOverlay, setShowOverlay] = useState(true)
  const [theaterOpen, setTheaterOpen] = useState(false)

  const [animPlaying, setAnimPlaying] = useState(true)
  const [animFrame, setAnimFrame] = useState(0)
  const [showRoomGrid, setShowRoomGrid] = useState(true)
  const paintingRoomRef = useRef<'stamp' | 'erase' | null>(null)
  const strokeSavedRef = useRef(false)
  const strokeDirtyRef = useRef(false)
  const roomCanvasHandleRef = useRef<InteractiveRoomCanvasHandle | null>(null)
  const theaterStageRef = useRef<HTMLDivElement | null>(null)
  const [theaterStageSize, setTheaterStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  // Measure Theater stage container so "Fit" scales cleanly to BOTH width and height (zero vertical clipping)
  useEffect(() => {
    if (!theaterOpen) return
    let ro: ResizeObserver | null = null
    let raf = 0
    const attach = () => {
      const el = theaterStageRef.current
      if (!el) {
        raf = requestAnimationFrame(attach)
        return
      }
      const measure = () => {
        const w = Math.max(0, el.clientWidth - 16)
        const h = Math.max(0, el.clientHeight - 16)
        setTheaterStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
      }
      measure()
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(measure)
        ro.observe(el)
      }
    }
    attach()
    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
    }
  }, [theaterOpen])

  const panelVisible = (rightOpen && rightTab === 'tiles') || theaterOpen
  // Only subscribe to live stroke renderTick when panel is visible OR live tile stamp is active
  const activeTick = panelVisible ? renderTick : tileBrush && tileStamp ? docVersion : 0

  // Reset room state cleanly when switching/creating a new project (external store subscription)
  const roomDimsRef = useRef(roomDims)
  useEffect(() => {
    roomDimsRef.current = roomDims
  }, [roomDims])

  useEffect(() => {
    return useEditor.subscribe((state, prev) => {
      if (state.loadEpoch === prev.loadEpoch) return
      const dims = roomDimsRef.current
      const empty: RoomSnapshot = {
        ground: new Array<LevelMockupCell | null>(dims.cols * dims.rows).fill(null),
        overlay: new Array<LevelMockupCell | null>(dims.cols * dims.rows).fill(null),
      }
      roomRef.current = empty
      setRoom(empty)
      setRoomUndo([])
      setRoomRedo([])
      setSourceClipId('')
    })
  }, [])

  const sourceClip = useMemo(() => {
    const found = project.clips.find((c) => c.id === sourceClipId)
    return found ?? project.clips.find((c) => c.id === activeClipId) ?? project.clips[0]!
  }, [project.clips, sourceClipId, activeClipId])

  const frameCount = sourceClip.frames.length
  const previewFrameIdx =
    sourceClip.id === activeClipId
      ? Math.min(activeFrameIndex, Math.max(0, frameCount - 1))
      : 0

  // Composite ONLY the single displayed picker frame (not all 64 frames on every pointermove!)
  const pickerFrameRgba = useMemo(() => {
    void activeTick
    if (!panelVisible && !(tileBrush && tileStamp)) return null
    const frame = sourceClip.frames[previewFrameIdx] ?? sourceClip.frames[0]
    if (!frame) return null
    return composeFrameRgba(project, sourceClip, frame)
  }, [panelVisible, tileBrush, tileStamp, project, sourceClip, previewFrameIdx, activeTick])

  const sliced = useMemo(() => {
    if (!pickerFrameRgba) {
      return { tileSize, cols: 0, rows: 0, tiles: [], nonEmptyCount: 0 }
    }
    return extractTilesetGrid(pickerFrameRgba, project.width, project.height, tileSize)
  }, [pickerFrameRgba, project.width, project.height, tileSize])

  // Live auto-sync: when you paint pixels onto the tileset on the main canvas,
  // refresh the active TileBrush automatically so stamps never go stale!
  useEffect(() => {
    if (!tileBrush) return
    if (tileBrush.sourceClipId !== sourceClip.id || tileBrush.tileSize !== tileSize) return
    const latest = sliced.tiles[tileBrush.tileIndex]
    if (!latest) return
    if (!buffersDiffer(tileBrush.rawData, latest.buffer)) return
    const rawData = new Uint8ClampedArray(latest.buffer)
    const data = transformTileBuffer(rawData, tileSize, {
      rotation: tileBrush.rotation,
      flipH: tileBrush.flipH,
      flipV: tileBrush.flipV,
    })
    setTileBrush({ ...tileBrush, rawData, data })
  }, [sliced, tileBrush, sourceClip.id, tileSize, setTileBrush])

  // Keep animated tile mockup ticking ONLY when the Tiles panel or Theater modal is visible
  useEffect(() => {
    if (!panelVisible || !animPlaying || frameCount <= 1) return
    const ms = Math.max(50, Math.round(1000 / Math.max(1, sourceClip.fps || 8)))
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      setAnimFrame((f) => (f + 1) % frameCount)
    }, ms)
    return () => window.clearInterval(id)
  }, [panelVisible, animPlaying, frameCount, sourceClip.fps])

  const pushRoomUndo = useCallback((snapshot: RoomSnapshot) => {
    setRoomUndo((prev) => [...prev.slice(-(ROOM_UNDO_CAP - 1)), cloneSnapshot(snapshot)])
    setRoomRedo([])
  }, [])

  const handleRoomUndo = useCallback(() => {
    if (roomUndo.length === 0) return
    const previous = roomUndo[roomUndo.length - 1]!
    setRoomUndo((prev) => prev.slice(0, -1))
    setRoomRedo((r) => [...r.slice(-(ROOM_UNDO_CAP - 1)), cloneSnapshot(room)])
    setRoom(cloneSnapshot(previous))
  }, [room, roomUndo])

  const handleRoomRedo = useCallback(() => {
    if (roomRedo.length === 0) return
    const next = roomRedo[roomRedo.length - 1]!
    setRoomRedo((prev) => prev.slice(0, -1))
    setRoomUndo((u) => [...u.slice(-(ROOM_UNDO_CAP - 1)), cloneSnapshot(room)])
    setRoom(cloneSnapshot(next))
  }, [room, roomRedo])

  // Resize room cell arrays cleanly for any preset or custom cols × rows (1–32)
  const setRoomDimensions = useCallback((rawCols: number, rawRows: number) => {
    const nextCols = Math.max(ROOM_MIN_DIM, Math.min(ROOM_MAX_DIM, Math.round(rawCols || 1)))
    const nextRows = Math.max(ROOM_MIN_DIM, Math.min(ROOM_MAX_DIM, Math.round(rawRows || 1)))
    const old = roomDimsRef.current
    if (nextCols === old.cols && nextRows === old.rows) return
    roomDimsRef.current = { cols: nextCols, rows: nextRows }
    setRoomDims({ cols: nextCols, rows: nextRows })
    setRoomUndo([])
    setRoomRedo([])
    setRoom((prev) => {
      const resizeLayer = (arr: Array<LevelMockupCell | null>) => {
        const out = new Array<LevelMockupCell | null>(nextCols * nextRows).fill(null)
        const minCols = Math.min(old.cols, nextCols)
        const minRows = Math.min(old.rows, nextRows)
        for (let r = 0; r < minRows; r++) {
          for (let c = 0; c < minCols; c++) {
            out[r * nextCols + c] = arr[r * old.cols + c] ?? null
          }
        }
        return out
      }
      const next: RoomSnapshot = { ground: resizeLayer(prev.ground), overlay: resizeLayer(prev.overlay) }
      roomRef.current = next
      return next
    })
  }, [])

  const pickTile = useCallback(
    (tileIndex: number, opts?: { rotation?: TileRotation; flipH?: boolean; flipV?: boolean }) => {
      const tile = sliced.tiles[tileIndex]
      if (!tile) return
      const rotation: TileRotation = opts?.rotation ?? (tileBrush?.rotation ?? 0)
      const flipH = opts?.flipH ?? (tileBrush?.flipH ?? false)
      const flipV = opts?.flipV ?? (tileBrush?.flipV ?? false)
      const rawData = new Uint8ClampedArray(tile.buffer)
      const data = transformTileBuffer(rawData, tileSize, { rotation, flipH, flipV })
      setTileBrush({
        sourceClipId: sourceClip.id,
        tileIndex,
        tileSize,
        rotation,
        flipH,
        flipV,
        rawData,
        data,
      })
    },
    [sliced.tiles, tileBrush, tileSize, setTileBrush, sourceClip.id],
  )

  const enableCanvasStamp = useCallback(() => {
    if (!tileBrush) {
      const first = sliced.tiles.find((t) => !t.empty) ?? sliced.tiles[0]
      if (first) pickTile(first.index)
    }
    setTileSnap(true)
    setTileStamp(true)
    setTool('pencil')
  }, [tileBrush, sliced.tiles, pickTile, setTileSnap, setTileStamp, setTool])

  // Compose live 2-layer Level Mockup lazily ONLY when visible, reusing `sliced`
  // when the animated mockup frame matches the picker frame (zero duplicate slicing!).
  const mockupFrameIdx = frameCount > 1 ? animFrame % frameCount : 0
  const mockupSliced = useMemo(() => {
    if (!panelVisible) return sliced
    if (mockupFrameIdx === previewFrameIdx && pickerFrameRgba) return sliced
    const frame = sourceClip.frames[mockupFrameIdx] ?? sourceClip.frames[0]
    if (!frame) return sliced
    const frameBuf = composeFrameRgba(project, sourceClip, frame)
    return extractTilesetGrid(frameBuf, project.width, project.height, tileSize)
  }, [panelVisible, mockupFrameIdx, previewFrameIdx, pickerFrameRgba, sliced, project, sourceClip, tileSize])

  const mockup = useMemo(() => {
    const outW = roomDims.cols * tileSize
    const outH = roomDims.rows * tileSize
    if (!panelVisible) {
      return { width: outW, height: outH, buffer: new Uint8ClampedArray(0) }
    }
    void activeTick
    return composeLevelMockup({
      tilesetFrames: [],
      srcW: project.width,
      srcH: project.height,
      tileSize,
      mapCols: roomDims.cols,
      mapRows: roomDims.rows,
      cells: room.ground,
      overlayCells: showOverlay ? room.overlay : undefined,
      frameIndex: 0,
      preSliced: mockupSliced,
    })
  }, [
    panelVisible,
    activeTick,
    mockupSliced,
    project.width,
    project.height,
    tileSize,
    roomDims.cols,
    roomDims.rows,
    room,
    showOverlay,
  ])

  const mockupLiveRef = useRef(mockup)
  useEffect(() => {
    mockupLiveRef.current = mockup
  }, [mockup])

  const applyRoomCell = useCallback(
    (col: number, row: number, action: 'stamp' | 'erase') => {
      const idx = row * roomDims.cols + col
      const currentRoom = roomRef.current
      const layerArr = currentRoom[activeRoomLayer]
      const nextCell: LevelMockupCell | null =
        action === 'erase' || !tileBrush
          ? null
          : {
              tileIndex: tileBrush.tileIndex,
              rotation: tileBrush.rotation,
              flipH: tileBrush.flipH,
              flipV: tileBrush.flipV,
            }
      const cur = layerArr[idx]
      if (
        cur?.tileIndex === nextCell?.tileIndex &&
        cur?.rotation === nextCell?.rotation &&
        cur?.flipH === nextCell?.flipH &&
        cur?.flipV === nextCell?.flipV
      ) {
        return
      }
      if (!strokeSavedRef.current) {
        strokeSavedRef.current = true
        pushRoomUndo(currentRoom)
        // Clone active layer array once at the start of the drag stroke
        roomRef.current = { ...currentRoom, [activeRoomLayer]: layerArr.slice() }
      }
      roomRef.current[activeRoomLayer][idx] = nextCell
      strokeDirtyRef.current = true

      // O(1) incremental patch: updates ONLY this single tileSize×tileSize cell
      // in the cached room buffer + GPU canvas (0 React re-renders during drag!)
      const liveMockup = mockupLiveRef.current
      const expectedBytes = roomDims.cols * tileSize * roomDims.rows * tileSize * 4
      if (
        liveMockup.buffer.length === expectedBytes &&
        mockupSliced.tiles.length > 0 &&
        roomCanvasHandleRef.current
      ) {
        patchLevelMockupCell({
          buffer: liveMockup.buffer,
          outW: liveMockup.width,
          outH: liveMockup.height,
          sliced: mockupSliced,
          col,
          row,
          groundCell: roomRef.current.ground[idx] ?? null,
          overlayCell: showOverlay ? (roomRef.current.overlay[idx] ?? null) : null,
        })
        roomCanvasHandleRef.current.patchCell(col, row)
      } else {
        setRoom({ ...roomRef.current })
      }
    },
    [roomDims.cols, roomDims.rows, tileSize, activeRoomLayer, tileBrush, pushRoomUndo, mockupSliced, showOverlay],
  )

  const handleRoomPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, cell: { col: number; row: number }) => {
      // Alt+click eyedrops from active layer (falls back to other layer if empty)
      if (e.altKey) {
        const idx = cell.row * roomDims.cols + cell.col
        const placed =
          roomRef.current[activeRoomLayer][idx] ??
          roomRef.current[activeRoomLayer === 'overlay' ? 'ground' : 'overlay'][idx]
        if (placed) {
          pickTile(placed.tileIndex, {
            rotation: placed.rotation ?? 0,
            flipH: Boolean(placed.flipH),
            flipV: Boolean(placed.flipV),
          })
        }
        return
      }
      const action = e.button === 2 ? 'erase' : 'stamp'
      if (action === 'stamp' && !tileBrush) {
        const first = sliced.tiles.find((t) => !t.empty) ?? sliced.tiles[0]
        if (first) pickTile(first.index)
        return
      }
      strokeSavedRef.current = false
      strokeDirtyRef.current = false
      paintingRoomRef.current = action
      applyRoomCell(cell.col, cell.row, action)
    },
    [roomDims.cols, activeRoomLayer, pickTile, tileBrush, sliced.tiles, applyRoomCell],
  )

  const handleRoomPointerMove = useCallback(
    (_e: React.PointerEvent<HTMLCanvasElement>, cell: { col: number; row: number }) => {
      const action = paintingRoomRef.current
      if (!action) return
      applyRoomCell(cell.col, cell.row, action)
    },
    [applyRoomCell],
  )

  const handleRoomPointerUp = useCallback(() => {
    paintingRoomRef.current = null
    strokeSavedRef.current = false
    if (strokeDirtyRef.current) {
      strokeDirtyRef.current = false
      setRoom({
        ground: roomRef.current.ground,
        overlay: roomRef.current.overlay,
      })
    }
  }, [])

  const fillRoomWithActive = (borderOnly: boolean) => {
    if (!tileBrush) {
      toast({ title: 'Pick a tile first', description: 'Click any tile in the Tileset Picker above.' })
      return
    }
    const stamp: LevelMockupCell = {
      tileIndex: tileBrush.tileIndex,
      rotation: tileBrush.rotation,
      flipH: tileBrush.flipH,
      flipV: tileBrush.flipV,
    }
    pushRoomUndo(room)
    setRoom((prev) => {
      const nextLayer = prev[activeRoomLayer].map((cur, idx) => {
        const col = idx % roomDims.cols
        const row = Math.floor(idx / roomDims.cols)
        const isEdge = col === 0 || row === 0 || col === roomDims.cols - 1 || row === roomDims.rows - 1
        if (borderOnly && !isEdge) return cur
        return { ...stamp }
      })
      return { ...prev, [activeRoomLayer]: nextLayer }
    })
  }

  const handleClearActiveLayer = () => {
    const hasCells = room[activeRoomLayer].some((c) => c !== null)
    if (!hasCells) return
    pushRoomUndo(room)
    setRoom((prev) => ({
      ...prev,
      [activeRoomLayer]: new Array<LevelMockupCell | null>(roomDims.cols * roomDims.rows).fill(null),
    }))
  }

  const roomExceedsCanvas = mockup.width > project.width || mockup.height > project.height
  const canResizeToFullRoom = mockup.width <= 256 && mockup.height <= 256

  const handleBakeRoom = (resizeToFit: boolean) => {
    const filled = room.ground.some((c) => c !== null) || room.overlay.some((c) => c !== null)
    if (!filled) {
      toast({ title: 'Test room is empty', description: 'Stamp at least one tile before baking to a clip.' })
      return
    }
    const allTilesetFrames = sourceClip.frames.map((frame) => composeFrameRgba(project, sourceClip, frame))
    const totalFrames = Math.max(1, allTilesetFrames.length)
    const frames: Uint8ClampedArray[] = []
    for (let f = 0; f < totalFrames; f++) {
      frames.push(
        composeLevelMockup({
          tilesetFrames: allTilesetFrames,
          srcW: project.width,
          srcH: project.height,
          tileSize,
          mapCols: roomDims.cols,
          mapRows: roomDims.rows,
          cells: room.ground,
          overlayCells: showOverlay ? room.overlay : undefined,
          frameIndex: f,
        }).buffer,
      )
    }
    const id = bakeMockupToNewClip({
      name: `room-${roomDims.cols}x${roomDims.rows}`,
      frames,
      width: mockup.width,
      height: mockup.height,
      fps: sourceClip.fps || 8,
      resizeToFit,
    })
    if (id) {
      const pAfter = useEditor.getState().project
      toast({
        title: 'Baked test room to new clip',
        description: `${totalFrames} frame${totalFrames === 1 ? '' : 's'} created (${mockup.width}×${mockup.height} onto ${pAfter.width}×${pAfter.height} canvas).`,
      })
      setTheaterOpen(false)
    }
  }

  const handleExportRoomPng = async () => {
    try {
      const png = await encodePng(mockup.width, mockup.height, mockup.buffer)
      const blob = new Blob([new Uint8Array(png)], { type: 'image/png' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${project.name || 'pixelforge'}-room-${roomDims.cols}x${roomDims.rows}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast({ title: 'Exported room mockup PNG', description: `${mockup.width}×${mockup.height}px downloaded.` })
    } catch (err) {
      toast({ title: 'Export failed', description: String(err), variant: 'destructive' })
    }
  }

  const visibleTiles = useMemo(
    () => (hideEmpty ? sliced.tiles.filter((t) => !t.empty) : sliced.tiles),
    [hideEmpty, sliced.tiles],
  )
  const handlePickTile = useCallback((idx: number) => pickTile(idx), [pickTile])
  const canvasStampActive = tileSnap && tileStamp && tileBrush !== null

  const theaterDisplayWidth = useMemo(() => {
    if (mockup.width <= 0 || mockup.height <= 0) return undefined
    if (roomZoom !== 'fit') return mockup.width * roomZoom
    if (theaterStageSize.w <= 0 || theaterStageSize.h <= 0) return undefined
    const scale = Math.min(theaterStageSize.w / mockup.width, theaterStageSize.h / mockup.height)
    return Math.max(64, Math.floor(mockup.width * scale))
  }, [roomZoom, mockup.width, mockup.height, theaterStageSize.w, theaterStageSize.h])

  const renderPickerControls = (compact: boolean) => (
    <section className="space-y-2 rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Grid3X3 className="h-3.5 w-3.5 text-teal-400" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-200">
            Tileset Picker
          </span>
        </div>
        <span className="font-mono text-[9px] text-zinc-500">
          {sliced.cols}×{sliced.rows} ({sliced.nonEmptyCount} used)
        </span>
      </div>

      {/* Clip selector + Hide Empty */}
      <div className="flex items-center gap-1.5">
        <select
          aria-label="Tileset source clip"
          value={sourceClip.id}
          onChange={(e) => setSourceClipId(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-950 px-2 font-mono text-[10px] text-zinc-200 focus:border-teal-500 focus:outline-none"
        >
          {project.clips.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.frames.length}f)
            </option>
          ))}
        </select>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className={`h-7 w-7 shrink-0 ${hideEmpty ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-400'}`}
              onClick={() => setHideEmpty((v) => !v)}
              aria-label="Hide empty tiles"
            >
              {hideEmpty ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {hideEmpty ? 'Showing non-empty tiles only' : 'Hide empty tiles'}
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Tile Sizes: 8, 16, 24, 32, 48, 64px */}
      <div className="grid grid-cols-6 overflow-hidden rounded border border-zinc-800 bg-zinc-950">
        {TILE_SIZES.map((sz) => (
          <button
            key={sz}
            type="button"
            onClick={() => setTileSize(sz)}
            className={`py-1 font-mono text-[9px] transition ${
              tileSize === sz
                ? 'bg-teal-500/20 font-semibold text-teal-300'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {sz}px
          </button>
        ))}
      </div>

      {/* Tile Grid (single-canvas virtualized sheet: smooth even with 1,024 tiles on 256×256) */}
      {visibleTiles.length === 0 ? (
        <p className="rounded border border-dashed border-zinc-800 px-2 py-4 text-center font-mono text-[10px] text-zinc-500">
          {sliced.tiles.length === 0
            ? `Canvas (${project.width}×${project.height}) is smaller than ${tileSize}px tile size.`
            : 'No drawn tiles yet — paint on the canvas or unhide empty tiles.'}
        </p>
      ) : (
        <TilesetSheetCanvas
          tiles={visibleTiles}
          sourceRgba={pickerFrameRgba}
          sourceW={project.width}
          sourceH={project.height}
          tileSize={tileSize}
          minCellPx={compact ? 40 : 48}
          selectedTileIndex={tileBrush?.sourceClipId === sourceClip.id ? tileBrush.tileIndex : null}
          onPickTile={handlePickTile}
          maxHeightClass={compact ? 'max-h-48' : 'max-h-[46vh]'}
        />
      )}

      {/* Active Stamp Transform Controls */}
      <div className="flex items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/80 p-1.5">
        <div className="flex items-center gap-2">
          {tileBrush ? (
            <TileThumb buffer={tileBrush.data} size={tileBrush.tileSize} displayPx={32} />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded border border-dashed border-zinc-700 font-mono text-[9px] text-zinc-500">
              —
            </div>
          )}
          <div className="min-w-0">
            <div className="font-mono text-[10px] font-medium text-zinc-200">
              {tileBrush ? `Tile #${tileBrush.tileIndex}` : 'No tile picked'}
            </div>
            <div className="font-mono text-[8px] text-zinc-500">
              {tileBrush
                ? `${tileBrush.rotation}°${tileBrush.flipH ? ' · FlipH' : ''}${tileBrush.flipV ? ' · FlipV' : ''}`
                : 'Click a tile above'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-zinc-300 hover:text-teal-300"
                disabled={!tileBrush}
                onClick={rotateTileBrushCW}
                aria-label="Rotate tile 90 degrees clockwise"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Rotate 90° CW [Q]</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 ${tileBrush?.flipH ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-300'}`}
                disabled={!tileBrush}
                onClick={flipTileBrushH}
                aria-label="Flip tile horizontally"
              >
                <FlipHorizontal className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Flip Horizontal</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 ${tileBrush?.flipV ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-300'}`}
                disabled={!tileBrush}
                onClick={flipTileBrushV}
                aria-label="Flip tile vertically"
              >
                <FlipVertical className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Flip Vertical</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-zinc-400 hover:text-zinc-200"
                disabled={!tileBrush}
                onClick={resetTileBrushTransform}
                aria-label="Reset tile transform"
              >
                <RotateCcw className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Reset rotation &amp; flip</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {compact && (
        <Button
          type="button"
          size="sm"
          variant={canvasStampActive ? 'secondary' : 'outline'}
          onClick={() => {
            if (canvasStampActive) setTileStamp(false)
            else enableCanvasStamp()
          }}
          className={`h-7 w-full font-mono text-[10px] ${
            canvasStampActive
              ? 'border-teal-500/50 bg-teal-500/15 text-teal-300'
              : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-teal-500/50'
          }`}
        >
          <Stamp className="mr-1.5 h-3.5 w-3.5" />
          {canvasStampActive ? 'Canvas Tile Stamp: ON (click to stop)' : 'Stamp Selected Tile on Canvas'}
        </Button>
      )}
    </section>
  )

  const renderRoomControls = (inTheater: boolean) => (
    <section className={`flex flex-col gap-2 rounded-lg border border-zinc-800/90 bg-zinc-900/50 p-2.5 ${inTheater ? 'min-h-0 flex-1' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <SquareDashed className="h-3.5 w-3.5 text-amber-400" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-200">
            Level Mockup Room
          </span>
          <span className="font-mono text-[9px] text-zinc-500">
            {mockup.width}×{mockup.height}px
          </span>
        </div>

        <div className="flex items-center gap-1">
          {frameCount > 1 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={`h-6 w-6 ${animPlaying ? 'bg-teal-500/15 text-teal-300' : 'text-zinc-400'}`}
                  onClick={() => setAnimPlaying((v) => !v)}
                  aria-label={animPlaying ? 'Pause animated tiles' : 'Play animated tiles'}
                >
                  {animPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Animated tiles ({frameCount}f @ {sourceClip.fps}fps)
              </TooltipContent>
            </Tooltip>
          )}
          {!inTheater && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-zinc-400 hover:text-teal-300"
                  onClick={() => setTheaterOpen(true)}
                  aria-label="Expand Level Mockup Theater"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Expand Level Mockup Theater</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Room Size Presets (6×4 up to 32×24) + Custom W×H (1–32 tiles) */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex flex-wrap overflow-hidden rounded border border-zinc-800 bg-zinc-950">
          {ROOM_PRESETS.map((p) => {
            const active = roomDims.cols === p.cols && roomDims.rows === p.rows
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => setRoomDimensions(p.cols, p.rows)}
                className={`px-1.5 py-0.5 font-mono text-[9px] transition ${
                  active
                    ? 'bg-amber-500/20 font-semibold text-amber-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {p.label}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-1 font-mono text-[9px] text-zinc-400" title="Custom room size (1–32 tiles per side)">
          <input
            type="number"
            aria-label="Room columns"
            min={ROOM_MIN_DIM}
            max={ROOM_MAX_DIM}
            value={roomDims.cols}
            onChange={(e) => setRoomDimensions(Number(e.target.value), roomDims.rows)}
            className="h-5 w-10 rounded border border-zinc-800 bg-zinc-950 px-1 text-center font-mono text-[9px] text-zinc-200 focus:border-amber-500/60 focus:outline-none"
          />
          <span className="text-zinc-600">×</span>
          <input
            type="number"
            aria-label="Room rows"
            min={ROOM_MIN_DIM}
            max={ROOM_MAX_DIM}
            value={roomDims.rows}
            onChange={(e) => setRoomDimensions(roomDims.cols, Number(e.target.value))}
            className="h-5 w-10 rounded border border-zinc-800 bg-zinc-950 px-1 text-center font-mono text-[9px] text-zinc-200 focus:border-amber-500/60 focus:outline-none"
          />
        </div>
        {inTheater && (
          <div className="ml-auto flex overflow-hidden rounded border border-zinc-800 bg-zinc-950">
            {ROOM_ZOOMS.map((z) => (
              <button
                key={String(z)}
                type="button"
                onClick={() => setRoomZoom(z)}
                className={`px-1.5 py-0.5 font-mono text-[9px] transition ${
                  roomZoom === z
                    ? 'bg-teal-500/20 font-semibold text-teal-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {z === 'fit' ? 'Fit' : `${z}×`}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2-Layer Switcher (Ground vs Props/Overlay) + Room Undo/Redo */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <div className="flex overflow-hidden rounded border border-zinc-800 bg-zinc-950">
            <button
              type="button"
              onClick={() => setActiveRoomLayer('ground')}
              className={`px-2 py-0.5 font-mono text-[9px] transition ${
                activeRoomLayer === 'ground'
                  ? 'bg-teal-500/20 font-semibold text-teal-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Ground
            </button>
            <button
              type="button"
              onClick={() => setActiveRoomLayer('overlay')}
              className={`px-2 py-0.5 font-mono text-[9px] transition ${
                activeRoomLayer === 'overlay'
                  ? 'bg-amber-500/20 font-semibold text-amber-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Props Overlay
            </button>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={`h-6 w-6 ${showOverlay ? 'text-amber-300' : 'text-zinc-600'}`}
                onClick={() => setShowOverlay((v) => !v)}
                aria-label={showOverlay ? 'Hide Props Overlay layer' : 'Show Props Overlay layer'}
              >
                {showOverlay ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {showOverlay ? 'Props Overlay visible' : 'Props Overlay hidden'}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={roomUndo.length === 0}
                onClick={handleRoomUndo}
                className="h-6 w-6 text-zinc-400 hover:text-zinc-100 disabled:opacity-35"
                aria-label="Undo room edit"
              >
                <Undo2 className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Undo room edit</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={roomRedo.length === 0}
                onClick={handleRoomRedo}
                className="h-6 w-6 text-zinc-400 hover:text-zinc-100 disabled:opacity-35"
                aria-label="Redo room edit"
              >
                <Redo2 className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Redo room edit</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <p className="font-mono text-[9px] leading-snug text-zinc-400">
        {activeRoomLayer === 'overlay'
          ? 'Overlay mode: transparent props composite cleanly over Ground! '
          : 'Left-drag stamps · Right-drag erases · Alt+click picks tile. '}
        {frameCount > 1 ? 'Animated tiles play live!' : ''}
      </p>

      {/* Interactive Room Stage — uses m-auto inside flex overflow-auto so large zoomed rooms scroll all 4 edges cleanly without clipping */}
      <div
        ref={inTheater ? theaterStageRef : undefined}
        className={
          inTheater
            ? 'pixelforge-scroll flex min-h-0 flex-1 overflow-auto rounded-md bg-zinc-950/50 p-2'
            : ''
        }
      >
        <div
          style={
            inTheater && theaterDisplayWidth
              ? { width: theaterDisplayWidth, minWidth: theaterDisplayWidth }
              : undefined
          }
          className={inTheater ? 'm-auto shrink-0' : 'w-full'}
        >
          <InteractiveRoomCanvas
            mockup={mockup}
            cols={roomDims.cols}
            rows={roomDims.rows}
            tileSize={tileSize}
            tileBrush={tileBrush}
            showGrid={showRoomGrid}
            handleRef={roomCanvasHandleRef}
            onPointerDown={handleRoomPointerDown}
            onPointerMove={handleRoomPointerMove}
            onPointerUp={handleRoomPointerUp}
            className="w-full"
          />
        </div>
      </div>

      {/* Room Quick Actions */}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fillRoomWithActive(false)}
          className="h-6 border-zinc-800 bg-zinc-950 px-2 font-mono text-[9px] text-zinc-300 hover:text-zinc-100"
        >
          Fill {activeRoomLayer === 'ground' ? 'Floor' : 'Overlay'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fillRoomWithActive(true)}
          className="h-6 border-zinc-800 bg-zinc-950 px-2 font-mono text-[9px] text-zinc-300 hover:text-zinc-100"
        >
          Walls Border
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowRoomGrid((v) => !v)}
          className="h-6 px-2 font-mono text-[9px] text-zinc-400 hover:text-zinc-200"
        >
          Grid: {showRoomGrid ? 'ON' : 'OFF'}
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleClearActiveLayer}
              className="ml-auto h-6 w-6 text-zinc-500 hover:text-rose-400"
              aria-label={`Clear ${activeRoomLayer} layer`}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Clear {activeRoomLayer} layer</TooltipContent>
        </Tooltip>
      </div>

      {/* Bake / Export Row */}
      {roomExceedsCanvas && (
        <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 font-mono text-[9px] leading-snug text-amber-200/90">
          Room ({mockup.width}×{mockup.height}px) is larger than canvas ({project.width}×{project.height}px).
          {canResizeToFullRoom
            ? ' Use "Resize & Bake" for the full room, or Export PNG.'
            : ' Export PNG saves full resolution without cropping.'}
        </p>
      )}
      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => handleBakeRoom(roomExceedsCanvas && canResizeToFullRoom)}
          className="h-7 border-zinc-800 bg-zinc-950 font-mono text-[10px] text-zinc-200 hover:border-teal-500/50"
        >
          <Layers className="mr-1.5 h-3 w-3 text-teal-400" />
          {roomExceedsCanvas && canResizeToFullRoom ? 'Resize & Bake' : 'Bake to Clip'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleExportRoomPng()}
          className="h-7 border-zinc-800 bg-zinc-950 font-mono text-[10px] text-zinc-200 hover:border-amber-500/50"
        >
          <Download className="mr-1.5 h-3 w-3 text-amber-400" />
          Export PNG
        </Button>
      </div>
    </section>
  )

  return (
    <TooltipProvider delayDuration={250}>
      <div className="pixelforge-scroll flex h-full flex-col gap-3 overflow-y-auto p-3">
        {theaterOpen ? (
          <p className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-4 text-center font-mono text-[10px] text-zinc-400">
            Level Mockup Theater is open…
          </p>
        ) : (
          <>
            {renderPickerControls(true)}
            {renderRoomControls(false)}
          </>
        )}
      </div>

      {/* Expandable Level Mockup Theater Modal */}
      <Dialog open={theaterOpen} onOpenChange={setTheaterOpen}>
        <DialogContent className="flex h-[88vh] w-[94vw] max-w-[94vw] flex-col gap-3 border-zinc-800 bg-zinc-950 p-4 text-zinc-100 sm:max-w-6xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2 font-mono text-sm">
              <Grid3X3 className="h-4 w-4 text-teal-400" />
              Level Mockup Theater
              <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-normal text-zinc-400">
                {tileSize}px tiles · {roomDims.cols}×{roomDims.rows} ({mockup.width}×{mockup.height}px)
              </span>
            </DialogTitle>
          </DialogHeader>
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden md:grid-cols-[300px_1fr]">
            <div className="pixelforge-scroll min-h-0 overflow-y-auto pr-1">
              {renderPickerControls(false)}
            </div>
            {renderRoomControls(true)}
          </div>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  )
}
