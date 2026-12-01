// PixelForge AI — Pure viewport fitting, safe-area centering & anchored zoom math.
//
// Zero DOM dependencies so every edge case (tiny 16×16 sprites, large 256×256
// canvases, extreme rectangular aspect ratios, small panes, open floating
// panels, and AI auto-pan) is deterministically unit-testable.

export interface SafeStageRect {
  left: number
  top: number
  width: number
  height: number
}

export interface FitViewportInput {
  stageW: number
  stageH: number
  canvasW: number
  canvasH: number
  minZoom: number
  maxZoom: number
  paletteOpen?: boolean
  isMobile?: boolean
}

export interface ViewportTransform {
  zoom: number
  panX: number
  panY: number
}

/**
 * Compute the unobstructed stage rectangle inside the canvas container,
 * accounting for floating overlays (PalettePanel on the left, top HUD stack,
 * bottom ViewToolbar) when the stage is large enough to reserve margins.
 */
export function computeSafeStageRect(opts: {
  stageW: number
  stageH: number
  paletteOpen?: boolean
  isMobile?: boolean
}): SafeStageRect {
  const { stageW, stageH, paletteOpen = false, isMobile = false } = opts
  const pad = isMobile ? 16 : 24
  const reservePalette = !isMobile && paletteOpen && stageW >= 540 ? 236 : pad
  const topInset = stageH >= 260 ? (isMobile ? 44 : 52) : pad
  const bottomInset = stageH >= 260 ? (isMobile ? 44 : 52) : pad
  const rightInset = pad

  const rawW = stageW - reservePalette - rightInset
  const rawH = stageH - topInset - bottomInset

  // If reserving the palette would squeeze the canvas below 40% of the stage,
  // fall back to symmetric stage margins so small split-screen panes still work.
  if (rawW < Math.max(80, stageW * 0.4)) {
    return {
      left: pad,
      top: Math.min(topInset, Math.max(8, stageH * 0.12)),
      width: Math.max(1, stageW - pad * 2),
      height: Math.max(1, stageH - Math.min(topInset + bottomInset, stageH * 0.24)),
    }
  }

  return {
    left: reservePalette,
    top: topInset,
    width: Math.max(1, rawW),
    height: Math.max(1, rawH),
  }
}

/**
 * Dynamically fit and center a canvas of any size (16×16 up to 512×512, square
 * or wide/tall) inside the visible safe area of the stage:
 *  - Small/medium canvases (`raw >= 2`): crisp whole-integer zoom (`Math.floor`)
 *    so every pixel is razor-sharp and equal-sized.
 *  - Medium-large canvases (`1 <= raw < 2`): quarter-step zoom (`1.0, 1.25, 1.5, 1.75`)
 *    so a 256×256 canvas fills ~85–95% of a 550px stage instead of shrinking to 1×.
 *  - Large canvases in compact panes (`raw < 1`): smooth fractional fit rounded
 *    down to 0.01 instead of collapsing `Math.floor(0.95) === 0 → MIN_ZOOM (0.25)`.
 * Returns `null` when stage or canvas dimensions are not yet laid out (≤ 0).
 */
export function computeFitViewport(input: FitViewportInput): ViewportTransform | null {
  const { stageW, stageH, canvasW, canvasH, minZoom, maxZoom, paletteOpen, isMobile } = input
  if (
    !Number.isFinite(stageW) ||
    !Number.isFinite(stageH) ||
    stageW <= 0 ||
    stageH <= 0 ||
    canvasW <= 0 ||
    canvasH <= 0
  ) {
    return null
  }

  const safe = computeSafeStageRect({ stageW, stageH, paletteOpen, isMobile })
  const raw = Math.min(safe.width / canvasW, safe.height / canvasH)

  let snapped: number
  if (raw >= 2) {
    snapped = Math.floor(raw)
  } else if (raw >= 1) {
    snapped = Math.floor(raw * 4) / 4
  } else {
    snapped = Math.floor(raw * 100) / 100
  }

  const zoom = Math.max(minZoom, Math.min(maxZoom, snapped))
  const panX = Math.round(safe.left + (safe.width - canvasW * zoom) / 2)
  const panY = Math.round(safe.top + (safe.height - canvasH * zoom) / 2)
  return { zoom, panX, panY }
}

/**
 * Center the canvas inside the safe stage rect at a specific explicit zoom
 * (used when an AI agent or toolbar requests a target zoom without an explicit
 * screen-space pan, preventing top-left drift).
 */
export function computeCenteredZoomViewport(input: FitViewportInput & { zoom: number }): ViewportTransform | null {
  const { stageW, stageH, canvasW, canvasH, minZoom, maxZoom, paletteOpen, isMobile } = input
  if (
    !Number.isFinite(stageW) ||
    !Number.isFinite(stageH) ||
    !Number.isFinite(input.zoom) ||
    stageW <= 0 ||
    stageH <= 0 ||
    canvasW <= 0 ||
    canvasH <= 0
  ) {
    return null
  }
  const safe = computeSafeStageRect({ stageW, stageH, paletteOpen, isMobile })
  const zoom = Math.max(minZoom, Math.min(maxZoom, input.zoom))
  const panX = Math.round(safe.left + (safe.width - canvasW * zoom) / 2)
  const panY = Math.round(safe.top + (safe.height - canvasH * zoom) / 2)
  return { zoom, panX, panY }
}

/**
 * Zoom around a specific screen-space anchor point `(anchorX, anchorY)`
 * relative to the stage container so the canvas pixel under the anchor never
 * drifts off-screen (used by wheel zoom, keyboard +/-, and touch pinch-zoom).
 */
export function computeAnchoredZoom(params: {
  zoom: number
  panX: number
  panY: number
  nextZoom: number
  minZoom: number
  maxZoom: number
  anchorX: number
  anchorY: number
}): ViewportTransform {
  const nz = Math.max(params.minZoom, Math.min(params.maxZoom, params.nextZoom))
  const wx = (params.anchorX - params.panX) / params.zoom
  const wy = (params.anchorY - params.panY) / params.zoom
  return {
    zoom: nz,
    panX: params.anchorX - wx * nz,
    panY: params.anchorY - wy * nz,
  }
}

/**
 * Smart auto-pan when an AI agent paints a bounding box:
 *  - If the edited bbox is already comfortably inside the safe stage rect,
 *    returns `null` (never disturbs a centered canvas).
 *  - If the entire canvas fits inside the safe rect at the current zoom (e.g.
 *    user zoomed out/panned slightly off-screen), centers the WHOLE canvas in
 *    the safe rect instead of shoving the canvas off-center around a tiny bbox.
 *  - Otherwise (user zoomed deep into another corner), centers the edited bbox
 *    inside the safe rect.
 */
export function computeSmartPanForBBox(params: {
  panX: number
  panY: number
  zoom: number
  stageW: number
  stageH: number
  canvasW: number
  canvasH: number
  bbox: { x: number; y: number; w: number; h: number }
  paletteOpen?: boolean
  isMobile?: boolean
}): { panX: number; panY: number } | null {
  const { panX, panY, zoom, stageW, stageH, canvasW, canvasH, bbox, paletteOpen, isMobile } = params
  if (stageW <= 0 || stageH <= 0 || zoom <= 0) return null
  const safe = computeSafeStageRect({ stageW, stageH, paletteOpen, isMobile })
  const cx = panX + (bbox.x + bbox.w / 2) * zoom
  const cy = panY + (bbox.y + bbox.h / 2) * zoom
  const margin = 20

  const insideSafe =
    cx >= safe.left + margin &&
    cx <= safe.left + safe.width - margin &&
    cy >= safe.top + margin &&
    cy <= safe.top + safe.height - margin
  if (insideSafe) return null

  const boardW = canvasW * zoom
  const boardH = canvasH * zoom
  if (boardW <= safe.width && boardH <= safe.height) {
    return {
      panX: Math.round(safe.left + (safe.width - boardW) / 2),
      panY: Math.round(safe.top + (safe.height - boardH) / 2),
    }
  }

  // Clamp each axis independently: if one axis fits inside the safe rect, keep
  // it dead-center; if it overflows, center on the edited bbox while preventing
  // empty-margin overshoot past the stage edges.
  const targetX =
    boardW <= safe.width
      ? safe.left + (safe.width - boardW) / 2
      : Math.max(
          safe.left + safe.width - boardW,
          Math.min(safe.left, safe.left + safe.width / 2 - (bbox.x + bbox.w / 2) * zoom),
        )
  const targetY =
    boardH <= safe.height
      ? safe.top + (safe.height - boardH) / 2
      : Math.max(
          safe.top + safe.height - boardH,
          Math.min(safe.top, safe.top + safe.height / 2 - (bbox.y + bbox.h / 2) * zoom),
        )

  return {
    panX: Math.round(targetX),
    panY: Math.round(targetY),
  }
}
