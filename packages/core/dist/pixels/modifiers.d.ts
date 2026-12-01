/**
 * PixelForge AI — Non-Destructive Layer Modifiers (pure deterministic render pass).
 *
 * Applies live visual effects on top of a cel's raw RGBA buffer WITHOUT mutating
 * the stored pixels:
 *   1. Live Color / Skin Remap (OKLab lightness-ramp or nearest match)
 *   2. Live 1px Outline (Solid color or automatic hue-shifted Sel-Out)
 *   3. Live Drop Shadow (crisp pixel offset underneath the silhouette)
 *
 * Used identically by CanvasStage (`drawCelBuffer`), Core Exports (`composeFrameRgba`),
 * Auto-Eyes visual checks, and `layer.mergeDown` so what you see is 100% what exports.
 */
import type { LayerModifiers } from '../types/document';
export declare function hasActiveLayerModifiers(modifiers?: LayerModifiers): boolean;
export declare function cloneLayerModifiers(modifiers?: LayerModifiers): LayerModifiers | undefined;
/** Validate a LayerModifiers payload (returns error string or null if valid). */
export declare function validateLayerModifiers(value: unknown): string | null;
/**
 * Pure non-destructive modifier pass. Returns `src` untouched (zero copy) when
 * no modifier is active; otherwise returns a fresh composited RGBA buffer.
 */
export declare function applyLayerModifiers(src: Uint8ClampedArray, w: number, h: number, modifiers?: LayerModifiers): Uint8ClampedArray;
