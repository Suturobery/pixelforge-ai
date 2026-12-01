/**
 * PixelForge AI — Pixel-Perfect Editable Vectors (pure, DOM-free rasterizer).
 *
 * Stores non-destructive vector primitives (lines, quadratic/cubic Bézier
 * curves, rectangles, ellipses, polygons/polylines) per cel and rasterizes
 * them with crisp zero-AA pixel-art rules (Bresenham lines, midpoint ellipses,
 * pixel-perfect L-corner double removal on curves).
 *
 * Runs BEFORE `applyLayerModifiers`, so editable vectors automatically inherit
 * Live 1px Outlines / Sel-Out, Drop Shadows, and Live Color Remap in real time!
 */
import type { Cel, VectorPoint, VectorShape } from '../types/document';
export declare const MAX_VECTORS_PER_CEL = 64;
export declare function cloneVectorShape(shape: VectorShape): VectorShape;
export declare function cloneVectorShapes(vectors?: readonly VectorShape[]): VectorShape[] | undefined;
export declare function shiftVectorShapes(vectors: readonly VectorShape[] | undefined, dx: number, dy: number): VectorShape[] | undefined;
/** Validate a single VectorShape (returns error string or null). */
export declare function validateVectorShape(value: unknown, index?: number): string | null;
/** Validate an array of VectorShapes (returns error string or null). */
export declare function validateVectorShapes(value: unknown): string | null;
/**
 * Sample a Quadratic (3 pts) or Cubic (4 pts) Bézier curve into an ordered
 * sequence of crisp, 1px pixel-perfect coordinates (zero L-corner doubles).
 */
export declare function sampleBezierPixelPerfect(points: readonly VectorPoint[]): VectorPoint[];
/** Rasterize one VectorShape into `buf` in place (crisp pixel-art, zero AA). */
export declare function rasterizeVectorShape(buf: Uint8ClampedArray, w: number, h: number, shape: VectorShape): void;
/**
 * Composite a cel's raster pixels + non-destructive vector shapes.
 * Zero-copy fast path when the cel has no vectors.
 */
export declare function renderCelWithVectors(cel: Pick<Cel, 'buffer' | 'vectors'>, w: number, h: number): Uint8ClampedArray;
export type VectorHit = {
    kind: 'handle';
    shapeId: string;
    pointIndex: number;
} | {
    kind: 'shape';
    shapeId: string;
};
/**
 * Hit-test vector handles first (topmost shape wins), then shape outlines/fills.
 * Coordinates are in canvas pixel units.
 */
export declare function hitTestVectorShapes(vectors: readonly VectorShape[] | undefined, px: number, py: number, handleRadius?: number, edgeRadius?: number): VectorHit | null;
