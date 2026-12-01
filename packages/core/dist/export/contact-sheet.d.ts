/**
 * PixelForge AI — Clips Contact Sheet compositor & multi-clip proportion/color
 * auditor (Phase 3, DOM-free).
 *
 * Renders all clips in a project side-by-side onto a crisp nearest-neighbor
 * contact sheet RGBA buffer with optional shared ground-line guide, trimmed
 * bounds metrics, and palette compliance checks for instant human + MCP review.
 */
import type { Clip, Project } from '../types/document';
export interface ContactSheetClipMetrics {
    clipId: string;
    clipName: string;
    frameIndex: number;
    frameCount: number;
    fps: number;
    bounds: {
        x: number;
        y: number;
        w: number;
        h: number;
    } | null;
    spriteWidth: number;
    spriteHeight: number;
    bottomMargin: number;
    uniqueColors: number;
    topColors: string[];
    outOfPaletteColors: number;
    craftScore: number;
}
export interface ContactSheetOptions {
    /** Nearest-neighbor integer scale per clip cell (1..8, default auto-fitted to ~96px) */
    scale?: number;
    /** Number of columns in the grid (default auto up to 4) */
    columns?: number;
    /** Draw a subtle teal dashed baseline guide at the reference ground line (default true) */
    showGroundLine?: boolean;
    /** Draw subtle bounds rectangle around each sprite (default false) */
    showBounds?: boolean;
    /** Frame index per clip (default 0; or pass a map clipId -> frameIndex for synced animation) */
    frameByClip?: Record<string, number>;
    /** Background theme for exported sheet ('dark' | 'checker' | 'light', default 'dark') */
    background?: 'dark' | 'checker' | 'light';
}
export interface ComposedContactSheet {
    width: number;
    height: number;
    scale: number;
    columns: number;
    rows: number;
    buffer: Uint8ClampedArray;
    clips: ContactSheetClipMetrics[];
    referenceBottomMargin: number | null;
    referenceHeight: number | null;
}
/** Measure proportion, ground line, palette compliance, and craft metrics for a single clip frame. */
export declare function measureClipContactMetrics(project: Project, clip: Clip, frameIndex?: number): {
    metrics: ContactSheetClipMetrics;
    buffer: Uint8ClampedArray;
};
/**
 * Compose all clips of a project side-by-side into a crisp nearest-neighbor
 * RGBA contact sheet buffer, along with per-clip metrics for comparison.
 */
export declare function composeClipsContactSheet(project: Project, opts?: ContactSheetOptions): ComposedContactSheet;
