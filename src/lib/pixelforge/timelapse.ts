// PixelForge AI — Automatic Speedpaint Timelapse Recorder & GIF / WebM Exporter (v0.9.0).
//
// Records lightweight composited keyframes on every manual stroke or AI MCP edit
// (deduplicated via CRC32, smart-thinned at 180 keyframes so long sessions stay
// lean in RAM). Exports crisp nearest-neighbor speedpaint GIFs (via gifenc) or
// WebM videos (via MediaRecorder) ready for TikTok, Shorts, Reddit, and Discord.

import { composeFrameRgba, crc32 } from '@pixelforge/core'
import { getBus, useEditor } from './store'

export type TimelapseOrigin = 'init' | 'ui' | 'mcp'

export interface TimelapseKeyframe {
  id: number
  at: number
  clipId: string
  clipName: string
  frameIndex: number
  width: number
  height: number
  rgba: Uint8ClampedArray
  crc: number
  label: string
  origin: TimelapseOrigin
}

export interface TimelapseSnapshot {
  recording: boolean
  frames: readonly TimelapseKeyframe[]
  version: number
}

export interface TimelapseExportOptions {
  scale: number
  fps: number
  endHoldMs: number
  bg: string
  smoothSweep: boolean
  showBadge?: boolean
  onProgress?: (percent: number) => void
}

const MAX_KEYFRAMES = 180
/** Hard RGBA memory cap (24 MB) so large 256×256 sessions stay lean in RAM. */
const MAX_RGBA_BYTES = 24 * 1024 * 1024
const MAX_EXPORT_DIM = 1024

let recording = true
let nextFrameId = 1
let keyframes: TimelapseKeyframe[] = []
let version = 0
let attached = false
let lastLoadEpoch = -1
const listeners = new Set<() => void>()

let cachedSnapshot: TimelapseSnapshot = {
  recording: true,
  frames: [],
  version: 0,
}

function notify(): void {
  version += 1
  cachedSnapshot = {
    recording,
    frames: keyframes.slice(),
    version,
  }
  for (const fn of listeners) fn()
}

export function subscribeTimelapse(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getTimelapseSnapshot(): TimelapseSnapshot {
  return cachedSnapshot
}

export function setTimelapseRecording(enabled: boolean): void {
  if (recording === enabled) return
  recording = enabled
  notify()
}

export function clearTimelapseFrames(): void {
  keyframes = []
  notify()
}

/** Smartly thin older middle frames when count or RAM budget cap is reached while preserving start & latest steps. */
function thinKeyframesIfNeeded(): void {
  const totalBytes = () => keyframes.reduce((acc, f) => acc + f.rgba.byteLength, 0)
  while (keyframes.length > 8 && (keyframes.length > MAX_KEYFRAMES || totalBytes() > MAX_RGBA_BYTES)) {
    const head = keyframes[0]!
    const tailKeep = Math.min(60, Math.floor(keyframes.length / 2))
    const middle = keyframes.slice(1, keyframes.length - tailKeep)
    const tail = keyframes.slice(keyframes.length - tailKeep)
    if (middle.length <= 1) {
      // Drop the second-oldest frame so start + newest frames remain intact
      keyframes = [head, ...keyframes.slice(2)]
    } else {
      const thinnedMiddle = middle.filter((_, idx) => idx % 2 === 0)
      keyframes = [head, ...thinnedMiddle, ...tail]
    }
  }
}

/** Capture one composited keyframe from the live project if it changed since the last recorded frame. */
export function captureTimelapseKeyframe(
  label = 'Edit',
  origin: TimelapseOrigin = 'ui',
  force = false,
): boolean {
  if (!recording && !force) return false
  const bus = getBus()
  const project = bus.getProject()
  const st = useEditor.getState()
  const clip = project.clips.find((c) => c.id === st.activeClipId) ?? project.clips[0]
  if (!clip) return false
  const frameIndex = Math.min(Math.max(0, st.activeFrameIndex), Math.max(0, clip.frames.length - 1))
  const frame = clip.frames[frameIndex]
  if (!frame) return false

  const rgba = composeFrameRgba(project, clip, frame)
  const hash = crc32(rgba as unknown as Uint8Array)
  const prev = keyframes[keyframes.length - 1]
  if (
    !force &&
    prev &&
    prev.width === project.width &&
    prev.height === project.height &&
    prev.crc === hash
  ) {
    return false
  }

  keyframes.push({
    id: nextFrameId++,
    at: Date.now(),
    clipId: clip.id,
    clipName: clip.name,
    frameIndex,
    width: project.width,
    height: project.height,
    // composeFrameRgba already allocates a fresh Uint8ClampedArray per call
    rgba,
    crc: hash,
    label,
    origin,
  })
  thinKeyframesIfNeeded()
  notify()
  return true
}

/** Attach once to the shared CommandBus and editor loadEpoch so sessions record automatically. */
export function ensureTimelapseRecorderAttached(): void {
  if (attached) return
  attached = true
  const bus = getBus()
  lastLoadEpoch = useEditor.getState().loadEpoch
  captureTimelapseKeyframe('Start', 'init', true)

  // Defer automatic captures to the next macrotask so mouse-up brush commits stay
  // 0ms on the paint thread even on multi-layer 256×256 canvases.
  let pendingTimer: ReturnType<typeof setTimeout> | null = null
  let pendingCapture: { label: string; origin: TimelapseOrigin } | null = null
  const scheduleCapture = (label: string, origin: TimelapseOrigin) => {
    pendingCapture = { label, origin }
    if (pendingTimer !== null) return
    pendingTimer = setTimeout(() => {
      pendingTimer = null
      const job = pendingCapture
      pendingCapture = null
      if (job && recording) {
        captureTimelapseKeyframe(job.label, job.origin)
      }
    }, 0)
  }
  const cancelPending = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer)
      pendingTimer = null
    }
    pendingCapture = null
  }

  bus.onChange((ev) => {
    if (ev.reason === 'document-replaced') {
      cancelPending()
      // Reset keyframes once; avoid duplicate capture when store.newProject /
      // loadProject also increments loadEpoch right after bus.setProject().
      keyframes = []
      captureTimelapseKeyframe('Start', 'init', true)
      return
    }
    if (!recording) return
    if (ev.reason === 'undone' || ev.reason === 'redone') {
      scheduleCapture(ev.reason === 'undone' ? 'Undo' : 'Redo', 'ui')
      return
    }
    if (ev.reason === 'executed' || ev.reason === 'stroke-committed') {
      // Skip intermediate commands inside a batch/macro transaction — capture ONCE on commit
      if (ev.reason === 'executed' && bus.inTransaction) return
      const origin: TimelapseOrigin = ev.origin === 'mcp' ? 'mcp' : 'ui'
      const label = ev.commandType ?? (ev.reason === 'stroke-committed' ? 'Brush stroke' : 'Edit')
      scheduleCapture(label, origin)
    }
  })

  useEditor.subscribe((state) => {
    if (state.loadEpoch !== lastLoadEpoch) {
      lastLoadEpoch = state.loadEpoch
      // Only reset if bus.onChange('document-replaced') didn't just capture Start
      if (keyframes.length !== 1 || keyframes[0]?.origin !== 'init') {
        cancelPending()
        keyframes = []
        captureTimelapseKeyframe('Start', 'init', true)
      }
    }
  })
}

// ---------------------------------------------------------------------------
// Frame expansion (optional serpentine brush-sweep interpolation) & compositing
// ---------------------------------------------------------------------------

interface ExpandedFrame {
  rgba: Uint8ClampedArray
  width: number
  height: number
  delayMs: number
  stepNumber: number
  totalSteps: number
  origin: TimelapseOrigin
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim()
  if (clean.length === 3) {
    return [
      parseInt(clean[0]! + clean[0]!, 16) || 9,
      parseInt(clean[1]! + clean[1]!, 16) || 11,
      parseInt(clean[2]! + clean[2]!, 16) || 15,
    ]
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 9,
      parseInt(clean.slice(2, 4), 16) || 11,
      parseInt(clean.slice(4, 6), 16) || 15,
    ]
  }
  return [9, 11, 15]
}

/**
 * Expand keyframes into a playback sequence. When `smoothSweep` is enabled and two
 * consecutive same-size frames differ by >= 16 pixels, inserts 2 progressive serpentine
 * brush-sweep sub-frames so AI/batch edits paint in organically.
 */
export function buildTimelapseSequence(
  frames: readonly TimelapseKeyframe[],
  opts: Pick<TimelapseExportOptions, 'fps' | 'endHoldMs' | 'smoothSweep'>,
): ExpandedFrame[] {
  if (frames.length === 0) return []
  const fps = Math.max(1, Math.min(30, Math.round(opts.fps || 8)))
  const baseDelay = Math.max(30, Math.round(1000 / fps))
  const totalSteps = frames.length
  const out: ExpandedFrame[] = []

  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i]!
    const prev = i > 0 ? frames[i - 1]! : null
    if (opts.smoothSweep && prev && prev.width === cur.width && prev.height === cur.height) {
      const changed: number[] = []
      const W = cur.width
      const H = cur.height
      for (let y = 0; y < H; y++) {
        const reverseRow = (y & 1) === 1
        for (let xi = 0; xi < W; xi++) {
          const x = reverseRow ? W - 1 - xi : xi
          const idx = y * W + x
          const p = idx * 4
          if (
            prev.rgba[p] !== cur.rgba[p] ||
            prev.rgba[p + 1] !== cur.rgba[p + 1] ||
            prev.rgba[p + 2] !== cur.rgba[p + 2] ||
            prev.rgba[p + 3] !== cur.rgba[p + 3]
          ) {
            changed.push(idx)
          }
        }
      }
      if (changed.length >= 16) {
        const subDelay = Math.max(30, Math.round(baseDelay * 0.45))
        for (const frac of [0.35, 0.72]) {
          const sub = new Uint8ClampedArray(prev.rgba)
          const cut = Math.floor(changed.length * frac)
          for (let k = 0; k < cut; k++) {
            const p = changed[k]! * 4
            sub[p] = cur.rgba[p]!
            sub[p + 1] = cur.rgba[p + 1]!
            sub[p + 2] = cur.rgba[p + 2]!
            sub[p + 3] = cur.rgba[p + 3]!
          }
          out.push({
            rgba: sub,
            width: W,
            height: H,
            delayMs: subDelay,
            stepNumber: i + 1,
            totalSteps,
            origin: cur.origin,
          })
        }
      }
    }

    const isLast = i === frames.length - 1
    out.push({
      rgba: cur.rgba,
      width: cur.width,
      height: cur.height,
      delayMs: isLast ? baseDelay + Math.max(0, Math.round(opts.endHoldMs)) : baseDelay,
      stepNumber: i + 1,
      totalSteps,
      origin: cur.origin,
    })
  }

  return out
}

/** Resolve safe integer output dimensions centered on the largest canvas size in the sequence. */
export function resolveTimelapseOutputSize(
  frames: readonly TimelapseKeyframe[],
  requestedScale: number,
): { canvasW: number; canvasH: number; scale: number; outW: number; outH: number } {
  const canvasW = Math.max(1, ...frames.map((f) => f.width))
  const canvasH = Math.max(1, ...frames.map((f) => f.height))
  const maxSafeScale = Math.max(1, Math.floor(MAX_EXPORT_DIM / Math.max(canvasW, canvasH)))
  const scale = Math.max(1, Math.min(maxSafeScale, Math.round(requestedScale || 8)))
  return {
    canvasW,
    canvasH,
    scale,
    outW: canvasW * scale,
    outH: canvasH * scale,
  }
}

/** Composite one RGBA buffer centered on a flat background at integer nearest-neighbor scale. */
function renderScaledFlatFrame(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  scale: number,
  bgRgb: [number, number, number],
): Uint8ClampedArray {
  const flat = new Uint8ClampedArray(outW * outH * 4)
  const offX = Math.floor((outW - srcW * scale) / 2)
  const offY = Math.floor((outH - srcH * scale) / 2)

  for (let y = 0; y < outH; y++) {
    const sy = Math.floor((y - offY) / scale)
    const inY = sy >= 0 && sy < srcH
    for (let x = 0; x < outW; x++) {
      const di = (y * outW + x) * 4
      const sx = Math.floor((x - offX) / scale)
      if (!inY || sx < 0 || sx >= srcW) {
        flat[di] = bgRgb[0]
        flat[di + 1] = bgRgb[1]
        flat[di + 2] = bgRgb[2]
        flat[di + 3] = 255
        continue
      }
      const si = (sy * srcW + sx) * 4
      const a = (src[si + 3] ?? 0) / 255
      flat[di] = Math.round((src[si] ?? 0) * a + bgRgb[0] * (1 - a))
      flat[di + 1] = Math.round((src[si + 1] ?? 0) * a + bgRgb[1] * (1 - a))
      flat[di + 2] = Math.round((src[si + 2] ?? 0) * a + bgRgb[2] * (1 - a))
      flat[di + 3] = 255
    }
  }
  return flat
}

/** Encode recorded timelapse keyframes into a crisp animated GIF (pure JS, DOM-free). */
export async function encodeTimelapseGif(
  frames: readonly TimelapseKeyframe[],
  opts: TimelapseExportOptions,
): Promise<{ bytes: Uint8Array; width: number; height: number; frameCount: number }> {
  if (frames.length === 0) {
    throw new Error('No timelapse frames recorded yet — draw or run an AI edit first.')
  }
  const sequence = buildTimelapseSequence(frames, opts)
  const { outW, outH, scale } = resolveTimelapseOutputSize(frames, opts.scale)
  const bgRgb = parseHexRgb(opts.bg)
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc')
  const gif = GIFEncoder()

  // Quantize from the final frame + first frame combined sample so all final colors survive cleanly
  const finalFlat = renderScaledFlatFrame(
    sequence[sequence.length - 1]!.rgba,
    sequence[sequence.length - 1]!.width,
    sequence[sequence.length - 1]!.height,
    outW,
    outH,
    scale,
    bgRgb,
  )
  const sharedPalette = quantize(finalFlat, 256)

  for (let i = 0; i < sequence.length; i++) {
    const item = sequence[i]!
    const flat =
      i === sequence.length - 1
        ? finalFlat
        : renderScaledFlatFrame(item.rgba, item.width, item.height, outW, outH, scale, bgRgb)
    const palette = quantize(flat, 256)
    const usePal = palette.length >= 2 ? palette : sharedPalette
    const index = applyPalette(flat, usePal)
    gif.writeFrame(index, outW, outH, { palette: usePal, delay: item.delayMs })
    opts.onProgress?.(Math.round(((i + 1) / sequence.length) * 100))
  }

  gif.finish()
  return {
    bytes: new Uint8Array(gif.bytes()),
    width: outW,
    height: outH,
    frameCount: sequence.length,
  }
}

/** Encode recorded timelapse keyframes into a crisp WebM video (browser/Electron MediaRecorder). */
export async function encodeTimelapseWebm(
  frames: readonly TimelapseKeyframe[],
  opts: TimelapseExportOptions,
): Promise<{ blob: Blob; mimeType: string; width: number; height: number; frameCount: number }> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('WebM video export requires a browser or Electron desktop environment.')
  }
  if (frames.length === 0) {
    throw new Error('No timelapse frames recorded yet — draw or run an AI edit first.')
  }
  const sequence = buildTimelapseSequence(frames, opts)
  const { outW, outH, scale } = resolveTimelapseOutputSize(frames, opts.scale)
  const bgRgb = parseHexRgb(opts.bg)

  const cv = document.createElement('canvas')
  cv.width = outW
  cv.height = outH
  const ctx = cv.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')
  ctx.imageSmoothingEnabled = false

  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
  const stream = cv.captureStream(30)
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
  const chunks: BlobPart[] = []
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data)
  }

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }))
    recorder.onerror = () => reject(new Error('MediaRecorder failed while encoding timelapse video'))
  })

  recorder.start()
  const imgData = ctx.createImageData(outW, outH)

  for (let i = 0; i < sequence.length; i++) {
    const item = sequence[i]!
    const flat = renderScaledFlatFrame(item.rgba, item.width, item.height, outW, outH, scale, bgRgb)
    imgData.data.set(flat)
    ctx.putImageData(imgData, 0, 0)

    if (opts.showBadge) {
      const badge = `PixelForge AI · ${item.stepNumber}/${item.totalSteps}`
      ctx.save()
      ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace'
      const tw = ctx.measureText(badge).width
      const padX = 10
      const bx = Math.max(8, outW - tw - padX * 2 - 10)
      const by = Math.max(8, outH - 28)
      ctx.fillStyle = 'rgba(9, 11, 15, 0.78)'
      ctx.beginPath()
      ctx.roundRect(bx, by, tw + padX * 2, 20, 6)
      ctx.fill()
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = '#5eead4'
      ctx.fillText(badge, bx + padX, by + 14)
      ctx.restore()
    }

    opts.onProgress?.(Math.round(((i + 1) / sequence.length) * 100))
    await new Promise((r) => setTimeout(r, item.delayMs))
  }

  recorder.stop()
  const blob = await done
  stream.getTracks().forEach((t) => t.stop())
  return { blob, mimeType, width: outW, height: outH, frameCount: sequence.length }
}
