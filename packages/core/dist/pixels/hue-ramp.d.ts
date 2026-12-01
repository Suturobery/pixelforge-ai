/**
 * PixelForge AI — Automatic Hue Shifter (pixel-art color ramp generator).
 *
 * Pure, DOM-free math. Given a single base color, generates a rich pixel-art
 * shading ramp (dark → mid → bright) using classic pixel-art hue shifting:
 * shadows shift cooler (toward violet/indigo ~245°) and highlights shift
 * warmer (toward gold/yellow ~55°), or follow explicit manual degree shifts.
 */
export interface HueRampOptions {
    /** Base color in #rrggbb (or #rgb) format. */
    baseHex: string;
    /** Number of swatches in the ramp (3–9, default 5). */
    steps?: number;
    /**
     * When true (default), automatically shifts shadows toward cool blue-violet
     * (245°) and highlights toward warm yellow (55°) along the shortest hue arc.
     * When false, uses exact signed `shadowHueShift` and `highlightHueShift` degrees.
     */
    autoShift?: boolean;
    /** Hue shift magnitude/offset in degrees for shadows (-90..90, default -28). */
    shadowHueShift?: number;
    /** Hue shift magnitude/offset in degrees for highlights (-90..90, default 22). */
    highlightHueShift?: number;
    /** Lightness spread across the ramp (0.2..1.0, default 0.72). */
    contrast?: number;
    /** Saturation curve adjustment (-0.4..0.4, default 0.12 — richer shadows, cleaner highlights). */
    saturationShift?: number;
}
/** Convert sRGB [0..255] to HSL: h in [0..360), s in [0..1], l in [0..1]. */
export declare function rgbToHsl(r: number, g: number, b: number): [number, number, number];
/** Convert HSL (h in degrees, s/l in [0..1]) to sRGB [0..255]. */
export declare function hslToRgb(h: number, s: number, l: number): [number, number, number];
/**
 * Shift a single RGB pixel toward a cool dark shadow color (used by Sel-Out
 * live outline modifier so outlines stay harmonious rather than muddy black).
 */
export declare function computeSelOutColor(r: number, g: number, b: number): [number, number, number];
/**
 * Generate a pixel-art hue-shifted color ramp (ordered dark → bright).
 * When `steps` is odd, the middle swatch is always the exact normalized `baseHex`.
 */
export declare function generateHueShiftedRamp(opts: HueRampOptions): string[];
