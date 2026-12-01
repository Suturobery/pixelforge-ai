/**
 * @pixelforge/core — Pro Pixel Craft utilities (pure, DOM-free, deterministic).
 *
 * Powers the artist-grade MCP pixel craft loop:
 *   1. `drawPolygonPixels` — scanline-filled or outlined polygons for organic silhouettes.
 *   2. `renderInspectionRgba` — nearest-neighbor upscaling (up to 8×) with optional
 *      pixel grid + checkerboard so vision-capable IDE agents can inspect pixel flaws.
 *   3. `analyzePixelCraft` — deterministic craft linter that pinpoints exact (x, y)
 *      coordinates of outline doubles, orphan speckles, jaggies, and pillow shading.
 *   4. `polishLayerPixelArt` — OKLab hue-shifted selective outlines (sel-out),
 *      palette-locked directional highlights & shadows, and automatic double cleanup.
 */
import type { RGBA } from '../types/document';
import { type BrushShape } from './ops';
export interface CraftPoint {
    x: number;
    y: number;
}
/**
 * Draw a polygon onto an RGBA buffer (filled or outlined).
 * Uses integer scanline rasterization (even-odd rule) plus crisp Bresenham edges
 * so thin tips and corners never vanish at low pixel-art resolutions.
 */
export declare function drawPolygonPixels(buf: Uint8ClampedArray, w: number, h: number, points: readonly CraftPoint[], c: RGBA, filled?: boolean, mirrorX?: boolean): void;
export type InspectionScale = 0.25 | 0.5 | 1 | 2 | 4 | 8;
export declare function renderInspectionRgba(rgba: Uint8ClampedArray, w: number, h: number, scale: InspectionScale, showGrid?: boolean, opts?: {
    showRulers?: boolean;
}): {
    rgba: Uint8ClampedArray;
    w: number;
    h: number;
};
export interface PixelCraftInput {
    buffer: Uint8ClampedArray;
    width: number;
    height: number;
    lighting?: 'top-left' | 'top' | 'front' | 'flat';
}
export interface CraftDefect {
    kind: 'doubles' | 'orphans' | 'jaggies' | 'pillow_shading' | 'empty';
    severity: 'warning' | 'info';
    count: number;
    message: string;
    hint: string;
    /** Up to 24 sample (x, y) pixel coordinates where the defect occurs */
    locations: CraftPoint[];
}
export interface PixelCraftReport {
    /** Deterministic heuristic craft score 0..100 */
    score: number;
    summary: string;
    metrics: {
        opaquePixels: number;
        coveragePercent: number;
        boundingBox: {
            x: number;
            y: number;
            w: number;
            h: number;
        } | null;
        connectedParts: number;
        uniqueColors: number;
        doublesCount: number;
        orphansCount: number;
        jaggiesCount: number;
        litSideLightness: number | null;
        shadowSideLightness: number | null;
    };
    defects: CraftDefect[];
}
/**
 * Analyze a composited sprite buffer for pixel-art craft defects:
 *   - Outline doubles (thick L-shaped outline corners)
 *   - Orphan speckles (isolated 1–2px disconnected opaque specks)
 *   - Silhouette jaggies (irregular 1px stair-steps on diagonal outlines)
 *   - Pillow shading (uniform inward shading ignoring top-left light)
 */
export declare function analyzePixelCraft(input: PixelCraftInput): PixelCraftReport;
export interface PolishPixelArtOptions {
    /** Active project palette hexes — locks all shading, highlights & sel-out strictly to palette */
    palette?: readonly string[];
    /** Explicit flat outline color; ignored when `selOut: true` (unless palette is empty); `null` disables outline */
    outline?: RGBA | null;
    /** Use OKLab hue-shifted selective colored outlines (sel-out) matched to each adjacent cluster */
    selOut?: boolean;
    /** Add directional hue-shifted shadows on bottom/right inner edges (top-left light) */
    shade?: boolean;
    /** Add directional hue-shifted rim highlights on top/left inner edges (top-left light) */
    highlight?: boolean;
    /** Remove clunky outer L-shaped outline double corners after outlining */
    cleanDoubles?: boolean;
}
/**
 * Palette-aware pixel-art polish pass:
 *   - Hue-shifted selective outlines (`selOut`) OR flat 1px outline
 *   - Palette-locked directional shadows (bottom/right) and warm highlights (top/left)
 *   - Automatic outer L-corner double cleanup (`cleanDoubles`)
 */
export declare function polishLayerPixelArt(buf: Uint8ClampedArray, w: number, h: number, opts?: PolishPixelArtOptions): boolean;
export type ShadeMode = 'darken' | 'lighten';
/** Positive modulo wrap into [0, size). */
export declare function wrapCoord(v: number, size: number): number;
/**
 * Step a single RGBA pixel one shade darker (cooler OKLab shadow) or lighter
 * (warmer OKLab highlight), strictly locked to `palette` when non-empty.
 * Returns `null` if the pixel is transparent or already at the ramp endpoint.
 */
export declare function shadePixelStep(rgba: RGBA, palette: readonly string[], mode: ShadeMode): RGBA | null;
export interface ShadeBrushOptions {
    mirrorX?: boolean;
    mirrorY?: boolean;
    wrap?: boolean;
    shape?: BrushShape;
    /** Per-stroke visited pixel set so dragging over a pixel steps it once per stroke. */
    visited?: Set<number>;
}
/**
 * Stamp the palette-aware OKLab shading brush at `(cx, cy)`.
 * Skips transparent pixels and respects `visited`, `mirrorX`, `mirrorY`, and `wrap`.
 */
export declare function applyShadeBrush(buf: Uint8ClampedArray, w: number, h: number, cx: number, cy: number, size: number, palette: readonly string[], mode: ShadeMode, opts?: ShadeBrushOptions): boolean;
/**
 * Interpolate the palette-aware shading brush along a Bresenham segment from
 * `(x0, y0)` to `(x1, y1)` so fast pointer drags leave no gaps.
 */
export declare function applyShadeLine(buf: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, size: number, palette: readonly string[], mode: ShadeMode, opts?: ShadeBrushOptions): boolean;
/**
 * Stamp a brush with seamless toroidal modulo wrapping across canvas edges.
 * Used by Tiled Wrap mode for seamless tilesets and repeating textures.
 */
export declare function stampBrushWrapped(buf: Uint8ClampedArray, w: number, h: number, cx: number, cy: number, size: number, c: RGBA, mirrorX?: boolean, mirrorY?: boolean, shape?: BrushShape): void;
/**
 * Bresenham line stamped with toroidal modulo wrapping across canvas edges.
 */
export declare function drawLineWrapped(buf: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, size: number, c: RGBA, mirrorX?: boolean, mirrorY?: boolean, shape?: BrushShape): void;
export interface CenterShiftResult {
    dx: number;
    dy: number;
    bbox: {
        x: number;
        y: number;
        w: number;
        h: number;
    };
}
/**
 * Compute the integer `(dx, dy)` shift required to center the opaque bounding
 * box of one or more RGBA buffers inside a `w × h` canvas.
 * Returns `null` when every buffer is completely transparent.
 */
export declare function computeCenterShift(buffers: Uint8ClampedArray | readonly Uint8ClampedArray[], w: number, h: number): CenterShiftResult | null;
export type PaletteSortBy = 'lightness' | 'hue';
export type PaletteRemapMode = 'ramp' | 'nearest';
/**
 * Sort hex palette colors deterministically in OKLab space.
 *   - `'lightness'`: dark → bright by OKLab L (ties broken by chroma, then hue).
 *   - `'hue'`: neutral/achromatic ramp first (sorted by L), followed by chromatic
 *     colors sorted smoothly around the OKLab hue wheel (red → yellow → green → cyan → blue → violet).
 */
export declare function sortPaletteColors(palette: readonly string[], by?: PaletteSortBy): string[];
/**
 * Replace every pixel matching `from` (exact RGBA) with `to` in-place.
 * Returns the number of pixels replaced.
 */
export declare function replaceColorInBuffer(buf: Uint8ClampedArray, from: RGBA, to: RGBA): number;
/** Collect all unique opaque RGB colors across one or more RGBA buffers. */
export declare function collectUniqueOpaqueColors(buffers: readonly Uint8ClampedArray[]): RGBA[];
/**
 * Remap an RGBA buffer onto `targetPalette` in-place (preserving alpha).
 *   - `'ramp'` (default — Skin Variant Swapper): sorts unique source colors and
 *     target palette colors by OKLab lightness `L` and maps dark→dark, mid→mid,
 *     bright→bright so shading contrast stays crisp across completely different palettes.
 *   - `'nearest'`: maps every opaque pixel to its closest OKLab color in `targetPalette`.
 * Pass `sourceColors` (from `collectUniqueOpaqueColors`) when remapping multiple cels
 * of a frame/clip so every frame shares the exact same color table.
 */
export declare function remapBufferToPalette(buf: Uint8ClampedArray, targetPalette: readonly string[], opts?: {
    mode?: PaletteRemapMode;
    sourceColors?: readonly RGBA[];
}): number;
export interface TrimBoundsResult {
    bbox: {
        x: number;
        y: number;
        w: number;
        h: number;
    };
    width: number;
    height: number;
    dx: number;
    dy: number;
}
/**
 * Compute target canvas dimensions and integer cel shift `(dx, dy)` to trim
 * empty margins around the combined opaque bounding box of `buffers`, with
 * optional uniform padding clamped to `[minSize, maxSize]`.
 */
export declare function computeTrimBounds(buffers: readonly Uint8ClampedArray[], w: number, h: number, padding?: number, minSize?: 16, maxSize?: 256): TrimBoundsResult | null;
export interface MagicWandResult {
    x: number;
    y: number;
    w: number;
    h: number;
    pixelCount: number;
}
/**
 * Flood-find a contiguous same-color island starting at `(sx, sy)` and return
 * its tight bounding rectangle + pixel count.
 */
export declare function magicWandBounds(buf: Uint8ClampedArray, w: number, h: number, sx: number, sy: number, opts?: {
    diagonal?: boolean;
}): MagicWandResult | null;
export interface DitherGradientOptions {
    mirrorX?: boolean;
    mirrorY?: boolean;
    /** Optional clip rectangle (e.g., active marquee selection). Defaults to full canvas. */
    clipRect?: {
        x: number;
        y: number;
        w: number;
        h: number;
    } | null;
}
/**
 * Draw a crisp 4×4 ordered Bayer dither linear gradient from `(x0, y0)` (`fromColor`)
 * to `(x1, y1)` (`toColor`), clipped to `clipRect` when provided.
 */
export declare function drawDitherGradientPixels(buf: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, fromColor: RGBA, toColor: RGBA, opts?: DitherGradientOptions): boolean;
