/**
 * @pixelforge/core — Deterministic normalize pipeline v2 (v3.1 Plan §3.3,
 * quality follow-up "v2.1" from the Task 9 output-quality audit).
 *
 * Order matters and every step is a pure, independently unit-testable
 * function. The v2.1 audit (Task 9 quality improvement) confirmed two real
 * defects in the shipped v2 order and fixed them WITHOUT changing the
 * step list's contract:
 *
 *   • BUG (fixed): background removal re-sampled the "background" color
 *     from the DOWNSCALED work buffer's corner patches — after trim those
 *     patches usually hit SUBJECT pixels, so the flood's tolerance base was
 *     a subject/bg blend and the flood could erase the whole sprite (the
 *     #P1 golden produced colorsOut: 0 and passed vacuously). v2.1 samples
 *     the background ONCE from the source (median of the opaque border
 *     ring, pre-removal) and threads that exact color through every
 *     downstream step.
 *   • BUG (fixed): background removal ran only at target resolution, so
 *     background between limbs/thin gaps was blended into modal-color
 *     blocks before it could be cleared — interior residue ("leftover
 *     pixels") and mushy silhouettes. v2.1 floods at SOURCE resolution
 *     first; the downscale then sees transparent blocks, and a target-res
 *     flood with the true bg color remains as a safety net.
 *
 * Pipeline (v2.1):
 *   1. sampleBorderColorMedian — background color estimate (source)
 *   2. floodRemoveBackgroundWithColor at SOURCE res (when removeBg)
 *   2b. removeStrayComponents at source res (optional control)
 *   3. trimContentBBox          — crop to the content bounding box
 *   4. dominantColorDownscale   — modal-color grid downscale; 'contain' fit
 *      (default) preserves the subject's aspect ratio and centers it with
 *      optional padding; 'fill' is the legacy anisotropic stretch
 *   5. alpha threshold (configurable) + despeckle
 *   6. target-res flood with the SAME true bg color (safety net for
 *      border-connected residue created by mixed modal cells)
 *   6b. removeEnclosedBgResidue (optional control — OFF by default: an
 *      enclosed bg-colored region may be an intentional light detail)
 *   7. quantizeToPalette        — OKLab nearest-color mapping (project
 *      palette, or auto median-cut ≤ maxColors); dithering OFF by design
 *   8. cleanupOutlineFringe     — AA-fringe ring cleanup
 *
 * DETERMINISM CONTRACT: no randomness, no Date.now, no Math.random, no DOM,
 * stable tie-breaks everywhere. The same input buffer + options always
 * produce byte-identical output — golden-image tests pin this.
 *
 * Buffers are RGBA, 4 bytes per pixel, row-major (the editor's CellBuffer
 * shape). Input may be Uint8ClampedArray or Uint8Array; outputs are always
 * fresh Uint8ClampedArray copies (source buffers are never mutated).
 */

import {
  oklabDistance2,
  parseHexColor,
  rgbDistance2,
  rgbToOklab,
  type Oklab,
} from './oklab';
import {
  computeEdgeProfiles,
  detectPixelGrid,
  scaleSpriteWholeNumber,
  snapToDetectedGrid,
  type DetectedGrid,
  type GridScaleMode,
  type GridSnapStats,
  type SnappedSprite,
  type WholeNumberScaleResult,
} from './grid-detect';

// ------------------------------------------------------------------ options

export type PaletteMode = 'project' | 'auto' | 'off';

export interface Normalize2Options {
  /** exact output width in pixels (1..512) */
  targetW: number;
  /** exact output height in pixels (1..512) */
  targetH: number;
  /** flood background removal from the borders */
  removeBg: boolean;
  /** flood tolerance (squared-RGB radius applied per channel-diff, 0..255) */
  bgTolerance: number;
  /** palette strategy: project palette | auto median-cut | off */
  paletteMode: PaletteMode;
  /** project palette hex colors (used when paletteMode === 'project') */
  palette: string[];
  /** max colors for the auto median-cut mode (2..64) */
  maxColors: number;
  /** clear the AA fringe ring left around the sprite after bg removal */
  outlineCleanup: boolean;
  // ---- v2.1 quality options (all optional; defaults below) ----------------
  /**
   * 'contain' (default): preserve the trimmed subject's aspect ratio and
   * center it on the target canvas (transparent margins where the aspect
   * differs) — no anisotropic stretching. 'fill': legacy behavior — stretch
   * the trimmed bbox to exactly fill the target.
   */
  fit?: 'fill' | 'contain';
  /** margin around the content as a fraction of the smaller target side (0..0.25, default 0.04; contain fit only) */
  paddingPct?: number;
  /** binary alpha threshold (1..255, default 128) — lower keeps soft px, higher cuts ghost pixels */
  alphaThreshold?: number;
  /** source-resolution stray-component cleanup: 'off' (default) | 'normal' (≈0.01% area) | 'strong' (≈0.05% area) */
  strayCleanup?: 'off' | 'normal' | 'strong';
  /**
   * clear ENCLOSED regions that match the background color (default false).
   * Off by design: an enclosed bg-colored region can be an intentional
   * light detail (eye, highlight) — the quality report warns about residue
   * instead of silently erasing it.
   */
  enclosedResidueCleanup?: boolean;
  /**
   * Pixel-grid detection and snapping (default 'auto'): detects the AI's real
   * fake-pixel block size + phase offset on the trimmed sprite, extracts one
   * denoised color per block, and scales to the target canvas by whole numbers
   * only. Set 'off' to use legacy dominant-color downscaling directly.
   */
  gridSnap?: 'auto' | 'off';
}

export const DEFAULT_NORMALIZE2_OPTIONS: Normalize2Options = {
  targetW: 32,
  targetH: 32,
  removeBg: true,
  bgTolerance: 48,
  paletteMode: 'auto',
  palette: [],
  maxColors: 16,
  outlineCleanup: true,
  fit: 'contain',
  paddingPct: 0.04,
  alphaThreshold: 128,
  strayCleanup: 'off',
  enclosedResidueCleanup: false,
  gridSnap: 'auto',
};

export interface Normalize2Stats {
  /** bbox that survived the trim step (source pixels) */
  trim: { x: number; y: number; w: number; h: number };
  /** pixels cleared by background removal (source + target passes) */
  bgRemoved: number;
  /** pixels cleared by despeckle */
  specklesRemoved: number;
  /** distinct opaque colors after quantize (or before, when mode is 'off') */
  colorsOut: number;
  /** pixels cleared by outline fringe cleanup */
  fringeRemoved: number;
  /** which palette actually constrained the output */
  paletteUsed: 'project' | 'auto' | 'off';
  // ---- v2.1 -------------------------------------------------------------
  /** fit actually applied ('contain' | 'fill') */
  fit: 'fill' | 'contain';
  /** opaque source components removed by stray cleanup */
  sourceStraysRemoved: number;
  /** pixels cleared by enclosed-residue cleanup */
  residueRemoved: number;
  /** the background color the pipeline matched against, as #rrggbb */
  bgColor: string;
  /** pixel-grid detection & whole-number scaling summary */
  grid: GridSnapStats;
}

export interface Normalize2Result {
  buffer: Uint8ClampedArray;
  width: number;
  height: number;
  stats: Normalize2Stats;
}

// ------------------------------------------------------------------- step 1

/**
 * Background color estimate: MEDIAN of the opaque border-ring pixels (the
 * outermost 1px ring). Far more robust than the prototype's 4 corner
 * patches — a subject touching a corner, or a gradient backdrop, no longer
 * poisons the estimate (corner patches see a handful of px; the ring sees
 * them all). Per-channel medians are deterministic; when the ring is fully
 * transparent the corner-patch sampler is the fallback (same contract as
 * before), and a fully empty estimate falls back to white.
 */
/**
 * Detect whether the 1px outer border ring has an opaque background color.
 * Returns `null` when the image already has a predominantly transparent border
 * (< 25% opaque border pixels) so transparent-background PNGs never fall back
 * to `[0, 0, 0]` black and accidentally erase dark outlines.
 */
export function detectOpaqueBorderColor(
  buf: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  alphaThreshold = 128,
): [number, number, number] | null {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let ringTotal = 0;
  const push = (x: number, y: number): void => {
    ringTotal += 1;
    const i = (y * w + x) * 4;
    if (buf[i + 3] >= alphaThreshold) {
      rs.push(buf[i]);
      gs.push(buf[i + 1]);
      bs.push(buf[i + 2]);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    if (h > 1) push(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    push(0, y);
    if (w > 1) push(w - 1, y);
  }
  if (rs.length === 0 || (ringTotal > 0 && rs.length / ringTotal < 0.25)) {
    return null;
  }
  const median = (arr: number[]): number => {
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] as number;
  };
  return [median(rs), median(gs), median(bs)];
}

export function sampleBorderColorMedian(
  buf: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  alphaThreshold = 128,
): [number, number, number] {
  const detected = detectOpaqueBorderColor(buf, w, h, alphaThreshold);
  return detected ?? sampleBorderColor(buf, w, h);
}

/**
 * Trim to the content bounding box: the smallest rectangle that contains all
 * pixels that differ from a "background" definition — fully transparent px
 * plus (when removeBg is on and an opaque border color exists) px within
 * tolerance of the sampled border color.
 * A fully empty or fully uniform image returns the full rect (no trim).
 */
export function trimContentBBox(
  buf: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  removeBg: boolean,
  bgTolerance: number,
  alphaThreshold = 128,
  borderColorOverride?: [number, number, number] | null,
): { x: number; y: number; w: number; h: number } {
  const border =
    borderColorOverride !== undefined
      ? borderColorOverride
      : removeBg
        ? detectOpaqueBorderColor(buf, w, h, alphaThreshold)
        : null;
  const tol2 = bgTolerance * bgTolerance;
  const isBgLike = (i: number): boolean => {
    if (buf[i + 3] < alphaThreshold) return true;
    if (!removeBg || !border) return false;
    const dr = buf[i] - border[0];
    const dg = buf[i + 1] - border[1];
    const db = buf[i + 2] - border[2];
    return dr * dr + dg * dg + db * db <= tol2;
  };

  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isBgLike((y * w + x) * 4)) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w, h };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// ------------------------------------------------------------------- step 2

/**
 * Dominant-color grid downscale (§3.3 step 2). The source (already trimmed)
 * is covered by an exact targetW×targetH grid; per target cell the modal
 * color of the source block wins. Weights are center-weighted
 * (w = maxD + 1 − chebyshev(px, block center)). For large downscale blocks
 * (> 4 source px), requires meaningful center-weighted opaque coverage (≥ 1/3)
 * so silhouettes do not bloat on fractional downscales while small blocks
 * (≤ 4 px) keep thin 1px outlines crisp. Ties resolve to the color closest to
 * the block mean — never to scan order — so the result is deterministic.
 *
 * Returns a fresh buffer of exactly targetW×targetH. Output pixels are
 * either fully opaque (alpha 255) or fully transparent (alpha 0).
 */
export function dominantColorDownscale(
  src: Uint8Array | Uint8ClampedArray,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number,
  alphaThreshold = 128,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  // exact float grid; blocks may be fractional when upscaling a tiny trim
  const cellW = sw / targetW;
  const cellH = sh / targetH;

  for (let ty = 0; ty < targetH; ty++) {
    const y0 = Math.floor(ty * cellH);
    const y1 = Math.max(y0 + 1, Math.floor((ty + 1) * cellH));
    for (let tx = 0; tx < targetW; tx++) {
      const x0 = Math.floor(tx * cellW);
      const x1 = Math.max(x0 + 1, Math.floor((tx + 1) * cellW));

      // center-weighted histogram of the block
      const counts = new Map<number, number>();
      let opaqueWeight = 0;
      let totalWeight = 0;
      let blockPixels = 0;
      let sumR = 0, sumG = 0, sumB = 0;
      const cx = (x0 + x1 - 1) / 2;
      const cy = (y0 + y1 - 1) / 2;
      const maxD = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / 2));

      for (let y = y0; y < y1 && y < sh; y++) {
        for (let x = x0; x < x1 && x < sw; x++) {
          const i = (y * sw + x) * 4;
          const weight = maxD + 1 - Math.max(Math.abs(x - cx), Math.abs(y - cy));
          totalWeight += weight;
          blockPixels += 1;
          if (src[i + 3] < alphaThreshold) {
            continue;
          }
          const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
          counts.set(key, (counts.get(key) ?? 0) + weight);
          opaqueWeight += weight;
          sumR += src[i] * weight;
          sumG += src[i + 1] * weight;
          sumB += src[i + 2] * weight;
        }
      }

      const o = (ty * targetW + tx) * 4;
      if (opaqueWeight === 0 || (blockPixels > 4 && opaqueWeight * 3 < totalWeight)) {
        out[o + 3] = 0; // transparent cell
        continue;
      }
      // modal color; tie → closest to the block mean (per plan §3.3)
      let bestCount = -1;
      for (const count of counts.values()) {
        if (count > bestCount) bestCount = count;
      }
      const winners: number[] = [];
      for (const [key, count] of counts) {
        if (count === bestCount) winners.push(key);
      }
      let bestKey = winners[0] as number;
      if (winners.length > 1) {
        const meanR = sumR / opaqueWeight;
        const meanG = sumG / opaqueWeight;
        const meanB = sumB / opaqueWeight;
        let bestDist = Infinity;
        for (const key of winners) {
          const r = (key >> 16) & 255, g = (key >> 8) & 255, b = key & 255;
          const d = rgbDistance2(r, g, b, meanR, meanG, meanB);
          if (d < bestDist) {
            bestDist = d;
            bestKey = key;
          }
        }
      }
      out[o] = (bestKey >> 16) & 255;
      out[o + 1] = (bestKey >> 8) & 255;
      out[o + 2] = bestKey & 255;
      out[o + 3] = 255;
    }
  }
  return out;
}

// ------------------------------------------------------------------- step 3

/** Binary alpha: < threshold → 0, everything else → 255. In place. */
export function applyAlphaThreshold(
  buf: Uint8ClampedArray,
  threshold = 128,
): void {
  for (let i = 3; i < buf.length; i += 4) {
    buf[i] = buf[i] < threshold ? 0 : 255;
  }
}

/**
 * Despeckle: clear isolated opaque pixels — opaque px whose 4 neighbors are
 * all transparent (border counts as transparent). Single deterministic pass;
 * removals do not cascade within the pass.
 */
export function despeckleIsolated(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
): number {
  const toClear: number[] = [];
  const isOpaque = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < w && y < h && buf[(y * w + x) * 4 + 3] !== 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (buf[i + 3] === 0) continue;
      if (!isOpaque(x - 1, y) && !isOpaque(x + 1, y) && !isOpaque(x, y - 1) && !isOpaque(x, y + 1)) {
        toClear.push(i);
      }
    }
  }
  for (const i of toClear) buf[i + 3] = 0;
  return toClear.length;
}

// ------------------------------------------------------------------- step 4

/** Average the 4 corner patches of the image (prototype border sampler). */
export function sampleBorderColor(
  buf: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
): [number, number, number] {
  const corners: Array<[number, number]> = [
    [1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2],
  ];
  const acc = [0, 0, 0];
  let samples = 0;
  for (const [cx, cy] of corners) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = Math.min(w - 1, Math.max(0, cx + dx));
        const y = Math.min(h - 1, Math.max(0, cy + dy));
        const i = (y * w + x) * 4;
        acc[0] += buf[i];
        acc[1] += buf[i + 1];
        acc[2] += buf[i + 2];
        samples++;
      }
    }
  }
  return samples === 0 ? [255, 255, 255] : [acc[0] / samples, acc[1] / samples, acc[2] / samples];
}

/**
 * Flood background removal from the borders (prototype algorithm, kept per
 * plan §3.3 step 4): clears every border-connected pixel within tolerance of
 * the sampled corner color. Interior same-colored pixels survive.
 * Returns the number of cleared pixels. In place.
 *
 * (Legacy self-sampling variant — retained for compatibility and the #B1/#B2
 * goldens. The pipeline itself uses floodRemoveBackgroundWithColor, which
 * never re-samples: see the v2.1 audit note atop this file.)
 */
export function floodRemoveBackground(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  tolerance = 48,
): number {
  return floodRemoveBackgroundWithColor(buf, w, h, sampleBorderColor(buf, w, h), tolerance);
}

/**
 * Flood background removal against an EXPLICIT background color (v2.1).
 * Clears every border-connected pixel whose color sits within tolerance of
 * `bgColor`. Pixels already transparent (alpha < 128) act as walls — their
 * RGB is meaningless and must not seed or extend the flood. Interior
 * same-colored pixels survive. Deterministic. In place.
 */
export function floodRemoveBackgroundWithColor(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  bgColor: [number, number, number],
  tolerance = 48,
): number {
  const tol2 = tolerance * tolerance;
  const isBg = (i: number): boolean => {
    if (buf[i + 3] < 128) return false;
    const dr = buf[i] - bgColor[0];
    const dg = buf[i + 1] - bgColor[1];
    const db = buf[i + 2] - bgColor[2];
    return dr * dr + dg * dg + db * db <= tol2;
  };

  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (x: number, y: number): void => {
    const p = y * w + x;
    if (visited[p]) return;
    visited[p] = 1;
    if (isBg(p * 4)) stack.push(p);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }

  let cleared = 0;
  while (stack.length > 0) {
    const p = stack.pop() as number;
    const i = p * 4;
    if (buf[i + 3] !== 0) cleared++;
    buf[i + 3] = 0;
    const x = p % w;
    const y = (p / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  return cleared;
}

// --------------------------------------------------- v2.1 component cleanup

/**
 * Clear small stray opaque components (4-connected) whose pixel count is
 * below `minPx` — source-resolution dust and noise that would otherwise
 * inflate the trim bbox (shrinking the real subject) or survive into the
 * output as isolated dots. The LARGEST component (the subject) is never
 * touched, and components at/above minPx always survive. Deterministic
 * single pass. Returns the number of cleared PIXELS. In place.
 */
export function removeStrayComponents(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  minPx: number,
): number {
  if (minPx < 2) return 0;
  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const component: number[] = [];
  let cleared = 0;
  for (let start = 0; start < w * h; start++) {
    if (visited[start]) continue;
    visited[start] = 1;
    if (buf[start * 4 + 3] < 128) continue;
    stack.length = 0;
    component.length = 0;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      component.push(p);
      const x = p % w;
      const y = (p / w) | 0;
      if (x > 0) tryVisit(p - 1);
      if (x < w - 1) tryVisit(p + 1);
      if (y > 0) tryVisit(p - w);
      if (y < h - 1) tryVisit(p + w);
    }
    if (component.length < minPx) {
      for (const p of component) buf[p * 4 + 3] = 0;
      cleared += component.length;
    }
  }
  return cleared;

  function tryVisit(p: number): void {
    if (visited[p]) return;
    visited[p] = 1;
    if (buf[p * 4 + 3] < 128) return;
    stack.push(p);
  }
}

/**
 * Clear ENCLOSED background residue (v2.1 control): connected components of
 * opaque pixels that (a) match `bgColor` within tolerance and (b) do NOT
 * touch the image border. These are the leftover pools the flood could not
 * reach — background trapped between limbs, in gaps, or fully surrounded by
 * the subject. Border-connected bg is NOT cleared here (the flood owns it).
 *
 * OPT-IN by design: an enclosed bg-colored region may be an intentional
 * light detail (an eye, a highlight) — the quality report warns about
 * residue instead of erasing it silently. Deterministic. Returns cleared
 * pixel count. In place.
 */
export function removeEnclosedBgResidue(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  bgColor: [number, number, number],
  tolerance = 48,
): number {
  const tol2 = tolerance * tolerance;
  const isResidue = (i: number): boolean => {
    if (buf[i + 3] < 128) return false;
    const dr = buf[i] - bgColor[0];
    const dg = buf[i + 1] - bgColor[1];
    const db = buf[i + 2] - bgColor[2];
    return dr * dr + dg * dg + db * db <= tol2;
  };
  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const component: number[] = [];
  let touchesBorder = false;
  let cleared = 0;
  for (let start = 0; start < w * h; start++) {
    if (visited[start]) continue;
    visited[start] = 1;
    if (!isResidue(start * 4)) continue;
    stack.length = 0;
    component.length = 0;
    touchesBorder = false;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      component.push(p);
      const x = p % w;
      const y = (p / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
      if (x > 0) tryVisit(p - 1);
      if (x < w - 1) tryVisit(p + 1);
      if (y > 0) tryVisit(p - w);
      if (y < h - 1) tryVisit(p + w);
    }
    if (!touchesBorder) {
      for (const p of component) buf[p * 4 + 3] = 0;
      cleared += component.length;
    }
  }
  return cleared;

  function tryVisit(p: number): void {
    if (visited[p]) return;
    visited[p] = 1;
    if (!isResidue(p * 4)) return;
    stack.push(p);
  }
}

// ------------------------------------------------------------------- step 5

/**
 * Median-cut palette extraction over the opaque pixels (auto mode).
 * Deterministic port of the prototype's quantizer: RGB boxes split at the
 * weighted median along their widest channel until `maxColors` boxes exist.
 */
export function medianCutPalette(
  buf: Uint8Array | Uint8ClampedArray,
  maxColors: number,
): Array<[number, number, number]> {
  interface QColor { key: number; r: number; g: number; b: number; count: number }
  const n = buf.length / 4;
  const counts = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (buf[i * 4 + 3] === 0) continue;
    const k = (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  if (counts.size <= maxColors) {
    return [...counts.keys()].map((k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255] as [number, number, number]);
  }

  const cols: QColor[] = [...counts.entries()].map(([key, count]) => ({
    key,
    r: (key >> 16) & 255,
    g: (key >> 8) & 255,
    b: key & 255,
    count,
  }));

  let boxes: QColor[][] = [cols];
  while (boxes.length < maxColors) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0;
      for (const p of box) {
        if (p.r < rmin) rmin = p.r;
        if (p.r > rmax) rmax = p.r;
        if (p.g < gmin) gmin = p.g;
        if (p.g > gmax) gmax = p.g;
        if (p.b < bmin) bmin = p.b;
        if (p.b > bmax) bmax = p.b;
      }
      const spread = Math.max(rmax - rmin, gmax - gmin, bmax - bmin);
      const weight = box.reduce((s, p) => s + p.count, 0);
      const score = spread * weight;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const box = boxes[bestIdx];
    let rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0;
    for (const p of box) {
      if (p.r < rmin) rmin = p.r;
      if (p.r > rmax) rmax = p.r;
      if (p.g < gmin) gmin = p.g;
      if (p.g > gmax) gmax = p.g;
      if (p.b < bmin) bmin = p.b;
      if (p.b > bmax) bmax = p.b;
    }
    const ranges = [rmax - rmin, gmax - gmin, bmax - bmin];
    const channel = ranges.indexOf(Math.max(ranges[0], ranges[1], ranges[2]));
    box.sort((a, b) => (channel === 0 ? a.r - b.r : channel === 1 ? a.g - b.g : a.b - b.b));
    const total = box.reduce((s, p) => s + p.count, 0);
    let acc = 0;
    let cut = 0;
    for (let i = 0; i < box.length; i++) {
      acc += box[i].count;
      if (acc >= total / 2) {
        cut = i + 1;
        break;
      }
    }
    if (cut <= 0 || cut >= box.length) cut = Math.floor(box.length / 2);
    boxes.splice(bestIdx, 1, box.slice(0, cut), box.slice(cut));
  }

  return boxes.map((box) => {
    let r = 0, g = 0, b = 0, c = 0;
    for (const p of box) {
      r += p.r * p.count;
      g += p.g * p.count;
      b += p.b * p.count;
      c += p.count;
    }
    return [Math.round(r / c), Math.round(g / c), Math.round(b / c)] as [number, number, number];
  });
}

/**
 * Palette harvest: extract the best `maxColors` from any RGBA image
 * (median cut over opaque pixels) as hex strings, sorted dark → light.
 * The one-call "steal this image's colors" helper.
 */
export function harvestPalette(
  buf: Uint8Array | Uint8ClampedArray,
  maxColors = 16,
): string[] {
  const rgb = medianCutPalette(buf, maxColors);
  return rgb
    .map(([r, g, b]) => {
      const hexv = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return { hexv, lum };
    })
    .sort((p, q) => p.lum - q.lum)
    .map((p) => p.hexv);
}

/**
 * OKLab quantize: map every opaque pixel to its nearest palette color in
 * OKLab space (perceptual — §3.3 step 5). Alpha is preserved. Deterministic
 * tie-break: lowest palette index wins. In place.
 */
export function quantizeToPalette(
  buf: Uint8ClampedArray,
  paletteRgb: Array<[number, number, number]>,
): void {
  if (paletteRgb.length === 0) return;
  const lab = paletteRgb.map(([r, g, b]) => rgbToOklab(r, g, b));
  const cache = new Map<number, [number, number, number]>();
  const n = buf.length / 4;
  for (let i = 0; i < n; i++) {
    if (buf[i * 4 + 3] === 0) continue;
    const key = (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
    let mapped = cache.get(key);
    if (!mapped) {
      const src = rgbToOklab((key >> 16) & 255, (key >> 8) & 255, key & 255);
      let best = 0;
      let bestDist = Infinity;
      for (let j = 0; j < lab.length; j++) {
        const d = oklabDistance2(src, lab[j]);
        if (d < bestDist) {
          bestDist = d;
          best = j;
        }
      }
      mapped = paletteRgb[best];
      cache.set(key, mapped);
    }
    buf[i * 4] = mapped[0];
    buf[i * 4 + 1] = mapped[1];
    buf[i * 4 + 2] = mapped[2];
  }
}

// ------------------------------------------------------------------- step 6

/**
 * Outline fringe cleanup (§3.3 step 6): opaque pixels adjacent (4-
 * neighborhood) to transparency that still sit within `tolerance` of the
 * background color are AA residue of the removed background — clear them.
 * Deterministic single pass. Returns the number of cleared pixels. In place.
 *
 * Note: the plan phrases step 6 as "remove out-of-palette px adjacent to
 * transparency". After step 5 with a palette every pixel is in-palette, so
 * the operational meaning is the AA ring left by background removal; this
 * implementation clears exactly that ring (color-match definition) and is
 * verified by golden tests. With quantize OFF the ring pixels are also the
 * blended, palette-foreign colors — the same rule catches them.
 */
export function cleanupOutlineFringe(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  tolerance = 40,
): number {
  const base = sampleBorderColor(buf, w, h);
  // the background is already cleared here, so corner sampling would hit
  // transparent px — recover the original bg color from the options path:
  // callers pass the pre-removal border color via `bgColor` when needed.
  return cleanupOutlineFringeWithColor(buf, w, h, base, tolerance);
}

/**
 * Fringe cleanup against an EXPLICIT background color (the border color
 * sampled BEFORE flood removal) — this is the deterministic variant the
 * orchestrator uses. Returns cleared pixel count. In place.
 */
export function cleanupOutlineFringeWithColor(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  bgColor: [number, number, number],
  tolerance = 40,
): number {
  const tol2 = tolerance * tolerance;
  const isTransparent = (x: number, y: number): boolean =>
    x < 0 || y < 0 || x >= w || y >= h || buf[(y * w + x) * 4 + 3] === 0;
  const matchesBg = (i: number): boolean => {
    const dr = buf[i] - bgColor[0];
    const dg = buf[i + 1] - bgColor[1];
    const db = buf[i + 2] - bgColor[2];
    return dr * dr + dg * dg + db * db <= tol2;
  };
  const toClear: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (buf[i + 3] === 0) continue;
      if (!isTransparent(x - 1, y) && !isTransparent(x + 1, y) && !isTransparent(x, y - 1) && !isTransparent(x, y + 1)) {
        continue; // not adjacent to transparency
      }
      if (matchesBg(i)) toClear.push(i);
    }
  }
  for (const i of toClear) buf[i + 3] = 0;
  return toClear.length;
}

// ------------------------------------------------------------- orchestrator

function asClamped(buf: Uint8Array | Uint8ClampedArray): Uint8ClampedArray {
  return buf instanceof Uint8ClampedArray ? new Uint8ClampedArray(buf) : new Uint8ClampedArray(buf);
}

function countColors(buf: Uint8ClampedArray): number {
  const seen = new Set<number>();
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i + 3] === 0) continue;
    seen.add((buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2]);
  }
  return seen.size;
}

/**
 * Contain-fit placement of the trimmed content inside the target canvas:
 * preserves the bbox aspect ratio, centers the result, and (optionally)
 * leaves a padding margin. The dominant-color grid downscale runs at the
 * contained size (dw×dh) and the grid is pasted 1:1 into a transparent
 * target-sized buffer. 'fill' stretches the bbox to the full target (legacy
 * v2 behavior). Exact targetW×targetH output, deterministic.
 */
function downscaleIntoTarget(
  trimmed: Uint8ClampedArray,
  bboxW: number,
  bboxH: number,
  targetW: number,
  targetH: number,
  fit: 'fill' | 'contain',
  paddingPct: number,
  alphaThreshold = 128,
): Uint8ClampedArray {
  let dw = targetW;
  let dh = targetH;
  let dx = 0;
  let dy = 0;
  if (fit === 'contain') {
    const pad = Math.max(
      0,
      Math.min(
        Math.floor(Math.min(targetW, targetH) / 2) - 1,
        Math.round(Math.min(targetW, targetH) * paddingPct),
      ),
    );
    const availW = Math.max(1, targetW - pad * 2);
    const availH = Math.max(1, targetH - pad * 2);
    const scale = Math.min(availW / bboxW, availH / bboxH);
    dw = Math.max(1, Math.min(targetW, Math.round(bboxW * scale)));
    dh = Math.max(1, Math.min(targetH, Math.round(bboxH * scale)));
    dx = Math.floor((targetW - dw) / 2);
    dy = Math.floor((targetH - dh) / 2);
  }
  const grid = dominantColorDownscale(trimmed, bboxW, bboxH, dw, dh, alphaThreshold);
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  for (let y = 0; y < dh; y++) {
    out.set(grid.subarray(y * dw * 4, (y + 1) * dw * 4), ((dy + y) * targetW + dx) * 4);
  }
  return out;
}

/**
 * Full normalize-v2 pipeline (§3.3 + v2.1 quality audit). Steps run in the
 * documented order; the source buffer is never mutated. Exact output size is
 * guaranteed (targetW×targetH); transparency is preserved end-to-end.
 */
export function normalizeV2(
  src: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  opts: Normalize2Options,
): Normalize2Result {
  if (!Number.isInteger(opts.targetW) || !Number.isInteger(opts.targetH) || opts.targetW < 1 || opts.targetH < 1 || opts.targetW > 512 || opts.targetH > 512) {
    throw new Error('normalize-v2: target dimensions must be integers in [1, 512]');
  }
  if (srcW < 1 || srcH < 1 || src.length < srcW * srcH * 4) {
    throw new Error('normalize-v2: source buffer does not match its declared dimensions');
  }

  const fit: 'fill' | 'contain' = opts.fit ?? 'contain';
  const paddingPct = Math.max(0, Math.min(0.25, opts.paddingPct ?? 0));
  const alphaThreshold = Math.max(1, Math.min(255, Math.round(opts.alphaThreshold ?? 128)));
  const strayCleanup = opts.strayCleanup ?? 'off';

  // 1. ONE background estimate, sampled from the SOURCE pre-removal (median
  //    border ring — robust against subjects touching corners and against
  //    gradient backdrops). Returns null for already-transparent PNGs so we
  //    never synthesize a fake [0,0,0] black background that eats dark outlines.
  const borderColor = detectOpaqueBorderColor(src, srcW, srcH, alphaThreshold);

  // 2. source-resolution background removal (v2.1 — before trim/downscale,
  //    so bg between limbs becomes transparency instead of modal-color mix)
  const work = asClamped(src);
  let bgRemoved = 0;
  if (opts.removeBg && borderColor) {
    bgRemoved += floodRemoveBackgroundWithColor(work, srcW, srcH, borderColor, opts.bgTolerance);
  }

  // 2b. optional source stray cleanup (dust/noise would inflate the bbox)
  let sourceStrays = 0;
  if (strayCleanup !== 'off') {
    const area = srcW * srcH;
    const minPx = strayCleanup === 'strong'
      ? Math.max(3, Math.round(area * 0.0005))
      : Math.max(2, Math.round(area * 0.0001));
    sourceStrays = removeStrayComponents(work, srcW, srcH, minPx);
  }

  // 3. trim (bbox computed on the flooded work buffer, passing the TRUE
  //    pre-removal borderColor so already-transparent borders never re-sample
  //    to [0,0,0] black and clip dark pixel-art outlines)
  const bbox = trimContentBBox(work, srcW, srcH, opts.removeBg && borderColor !== null, opts.bgTolerance, alphaThreshold, borderColor);
  const trimmed = new Uint8ClampedArray(bbox.w * bbox.h * 4);
  for (let y = 0; y < bbox.h; y++) {
    const srcRow = ((bbox.y + y) * srcW + bbox.x) * 4;
    trimmed.set(work.subarray(srcRow, srcRow + bbox.w * 4), y * bbox.w * 4);
  }

  // 4. pixel-grid detection & snapping (when enabled) → whole-number scale,
  //    or dominant-color downscale when no faux-pixel grid is present
  const gridSnap = opts.gridSnap ?? 'auto';
  const detectedGrid = gridSnap === 'auto' ? detectPixelGrid(trimmed, bbox.w, bbox.h) : null;
  let out: Uint8ClampedArray;
  let gridStats: GridSnapStats;

  if (detectedGrid && detectedGrid.detected) {
    const snapped = snapToDetectedGrid(trimmed, bbox.w, bbox.h, detectedGrid);
    if (fit === 'fill') {
      out = dominantColorDownscale(snapped.buffer, snapped.width, snapped.height, opts.targetW, opts.targetH, alphaThreshold);
      gridStats = {
        detected: true,
        stepX: detectedGrid.stepX,
        stepY: detectedGrid.stepY,
        offsetX: detectedGrid.offsetX,
        offsetY: detectedGrid.offsetY,
        trueW: snapped.width,
        trueH: snapped.height,
        confidence: detectedGrid.confidence,
        oversized: snapped.width > opts.targetW || snapped.height > opts.targetH,
        scaleMode: 'fill',
        scaleFactor: 1,
      };
    } else {
      const scaled = scaleSpriteWholeNumber(
        snapped.buffer,
        snapped.width,
        snapped.height,
        opts.targetW,
        opts.targetH,
        paddingPct,
      );
      // Avoid the "slightly oversized → halved" cliff: e.g. a 33×33 sprite on a
      // 32×32 canvas would be halved to 17×17 by integer-down div=2 (~73% area
      // loss). When the sprite exceeds the canvas by ≤35% on both axes, use
      // aspect-preserving centered dominant-color contain fit instead.
      const slightlyOversized =
        scaled.oversized &&
        scaled.scaleMode === 'integer-down' &&
        snapped.width <= opts.targetW * 1.35 &&
        snapped.height <= opts.targetH * 1.35;

      if (slightlyOversized) {
        out = downscaleIntoTarget(
          snapped.buffer,
          snapped.width,
          snapped.height,
          opts.targetW,
          opts.targetH,
          'contain',
          paddingPct,
          alphaThreshold,
        );
        gridStats = {
          detected: true,
          stepX: detectedGrid.stepX,
          stepY: detectedGrid.stepY,
          offsetX: detectedGrid.offsetX,
          offsetY: detectedGrid.offsetY,
          trueW: snapped.width,
          trueH: snapped.height,
          confidence: detectedGrid.confidence,
          oversized: true,
          scaleMode: 'fill',
          scaleFactor: 1,
        };
      } else {
        out = scaled.buffer;
        gridStats = {
          detected: true,
          stepX: detectedGrid.stepX,
          stepY: detectedGrid.stepY,
          offsetX: detectedGrid.offsetX,
          offsetY: detectedGrid.offsetY,
          trueW: snapped.width,
          trueH: snapped.height,
          confidence: detectedGrid.confidence,
          oversized: scaled.oversized,
          scaleMode: scaled.scaleMode,
          scaleFactor: scaled.scaleFactor,
        };
      }
    }
  } else {
    out = downscaleIntoTarget(trimmed, bbox.w, bbox.h, opts.targetW, opts.targetH, fit, paddingPct, alphaThreshold);
    gridStats = {
      detected: false,
      stepX: 1,
      stepY: 1,
      offsetX: 0,
      offsetY: 0,
      trueW: bbox.w,
      trueH: bbox.h,
      confidence: detectedGrid?.confidence ?? 0,
      oversized: false,
      scaleMode: 'none',
      scaleFactor: 1,
    };
  }

  // 5. binary alpha (configurable threshold) + despeckle
  applyAlphaThreshold(out, alphaThreshold);
  const speckles = despeckleIsolated(out, opts.targetW, opts.targetH);

  // 6. target-res flood with the SAME true bg color — safety net for
  //    border-connected residue created by mixed modal cells
  if (opts.removeBg && borderColor) {
    bgRemoved += floodRemoveBackgroundWithColor(out, opts.targetW, opts.targetH, borderColor, opts.bgTolerance);
  }

  // 6b. optional enclosed-residue cleanup (user control, default off)
  let residueRemoved = 0;
  if (opts.removeBg && borderColor && opts.enclosedResidueCleanup) {
    residueRemoved = removeEnclosedBgResidue(out, opts.targetW, opts.targetH, borderColor, opts.bgTolerance);
  }

  // 7. palette quantization
  let paletteUsed: Normalize2Stats['paletteUsed'] = 'off';
  let paletteRgb: Array<[number, number, number]> = [];
  if (opts.paletteMode === 'project') {
    paletteRgb = opts.palette
      .map((hex) => parseHexColor(hex))
      .filter((c): c is [number, number, number] => c !== null);
    paletteUsed = 'project';
  } else if (opts.paletteMode === 'auto') {
    paletteRgb = medianCutPalette(out, Math.max(2, Math.min(64, opts.maxColors)));
    paletteUsed = 'auto';
  }
  if (paletteRgb.length > 0) {
    quantizeToPalette(out, paletteRgb);
  }

  // 8. outline fringe cleanup (against the true pre-removal bg color)
  let fringeRemoved = 0;
  if (opts.outlineCleanup && opts.removeBg && borderColor) {
    fringeRemoved = cleanupOutlineFringeWithColor(out, opts.targetW, opts.targetH, borderColor, Math.min(64, opts.bgTolerance));
  }

  const hex = (v: number): string => v.toString(16).padStart(2, '0');
  return {
    buffer: out,
    width: opts.targetW,
    height: opts.targetH,
    stats: {
      trim: bbox,
      bgRemoved,
      specklesRemoved: speckles,
      colorsOut: countColors(out),
      fringeRemoved,
      paletteUsed,
      fit,
      sourceStraysRemoved: sourceStrays,
      residueRemoved,
      bgColor: borderColor
        ? `#${hex(Math.round(borderColor[0]))}${hex(Math.round(borderColor[1]))}${hex(Math.round(borderColor[2]))}`
        : 'transparent',
      grid: gridStats,
    },
  };
}

/**
 * Contain-fit NEAREST-NEIGHBOR downscale — the PROTOTYPE pipeline, kept
 * exclusively for the §3.3 A/B benchmark and the legacy fallback path.
 * Deterministic; returns a fresh buffer of exactly targetW×targetH.
 */
export function nearestNeighborContain(
  src: Uint8Array | Uint8ClampedArray,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  const scale = Math.min(targetW / sw, targetH / sh);
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const dx = Math.floor((targetW - dw) / 2);
  const dy = Math.floor((targetH - dh) / 2);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x + 0.5) / scale));
      const si = (sy * sw + sx) * 4;
      const oi = ((dy + y) * targetW + (dx + x)) * 4;
      out[oi] = src[si];
      out[oi + 1] = src[si + 1];
      out[oi + 2] = src[si + 2];
      out[oi + 3] = src[si + 3];
    }
  }
  return out;
}

/** OKLab and pixel-grid helper re-exports. */
export type { Oklab };
export {
  computeEdgeProfiles,
  detectPixelGrid,
  scaleSpriteWholeNumber,
  snapToDetectedGrid,
};
export type {
  DetectedGrid,
  GridScaleMode,
  GridSnapStats,
  SnappedSprite,
  WholeNumberScaleResult,
};

// ------------------------------------------------------------- import fit

/**
 * Center a normalized sprite buffer onto a canvas-sized transparent buffer
 * (pixel-perfect placement, NO resampling — pixels stay 1:1). Used by the
 * AI import paths (panel + MCP accept_candidate) so a candidate normalized
 * at any sprite size lands cleanly on the canvas cel. When the sizes already
 * match, the input is returned unchanged.
 */
export function fitBufferToCanvas(
  buffer: Uint8ClampedArray,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number,
): Uint8ClampedArray {
  if (w === canvasW && h === canvasH) return buffer;
  if (w > canvasW || h > canvasH) {
    throw new Error(`fitBufferToCanvas: sprite ${w}×${h} exceeds the canvas ${canvasW}×${canvasH}`);
  }
  const out = new Uint8ClampedArray(canvasW * canvasH * 4);
  const dx = Math.floor((canvasW - w) / 2);
  const dy = Math.floor((canvasH - h) / 2);
  for (let y = 0; y < h; y++) {
    const srcRow = y * w * 4;
    out.set(buffer.subarray(srcRow, srcRow + w * 4), ((dy + y) * canvasW + dx) * 4);
  }
  return out;
}
