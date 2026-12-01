/**
 * PixelForge AI — Aseprite (.ase / .aseprite) binary importer.
 *
 * Pure TypeScript, zero external dependencies, DOM-free (§8.3). Uses
 * DecompressionStream('deflate') (RFC 1950 zlib) — identical to persist/png.ts.
 *
 * Supported Aseprite spec features:
 *   • Color depths: 32bpp RGBA, 16bpp Grayscale+Alpha, 8bpp Indexed
 *   • Layer chunks (0x2004): visibility, opacity, lock, blend modes, groups skipped safely
 *   • Cel chunks (0x2005): raw (0), linked (1), zlib-compressed (2), signed (x, y) clipping
 *   • Palette chunks: new palette (0x2019) and legacy palette (0x0004), transparent index
 *   • Tags chunks (0x2018): automatically split into PixelForge Clips with loop modes
 *   • Per-frame durations (ms) preserved accurately
 */
import { type Project } from '../types/document';
export interface AsepriteImportResult {
    project: Project;
    warnings: string[];
    stats: {
        width: number;
        height: number;
        colorDepth: 8 | 16 | 32;
        layers: number;
        frames: number;
        clips: number;
        paletteSize: number;
    };
}
/**
 * Parse a binary `.ase` / `.aseprite` file into a live PixelForge v2 Project.
 */
export declare function importAseprite(bytes: Uint8Array, options?: {
    name?: string;
}): Promise<AsepriteImportResult>;
