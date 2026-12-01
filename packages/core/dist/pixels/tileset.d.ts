/**
 * PixelForge AI — Pure Tileset Slicer, Tile Stamp Transforms & Level Mockup
 * compositor (Phase 3, DOM-free).
 *
 * Slices any RGBA buffer into a deterministic tile grid, applies crisp
 * nearest-neighbor rotation (0/90/180/270) + H/V flips, stamps tiles onto
 * target buffers, and composes animated multi-frame test rooms / level mockups.
 */
export declare const TILE_SIZES: readonly [8, 16, 24, 32, 48, 64];
export type TileSize = (typeof TILE_SIZES)[number];
export type TileRotation = 0 | 90 | 180 | 270;
export interface TileTransform {
    rotation: TileRotation;
    flipH: boolean;
    flipV: boolean;
}
export interface SlicedTile {
    index: number;
    col: number;
    row: number;
    x: number;
    y: number;
    width: number;
    height: number;
    buffer: Uint8ClampedArray;
    empty: boolean;
}
export interface SlicedTileset {
    tileSize: number;
    cols: number;
    rows: number;
    tiles: SlicedTile[];
    nonEmptyCount: number;
}
export interface LevelMockupCell {
    /** 0-based tile index into the source tileset (row * cols + col) */
    tileIndex: number;
    rotation?: TileRotation;
    flipH?: boolean;
    flipV?: boolean;
}
export declare const IDENTITY_TILE_TRANSFORM: TileTransform;
/** Rotate a TileRotation clockwise by 90 degrees. */
export declare function rotateTileCW(rot: TileRotation): TileRotation;
/**
 * Slice an RGBA source buffer into a grid of square `tileSize × tileSize` tiles.
 * Partial edge tiles smaller than `tileSize` are ignored so every tile is exact.
 */
export declare function extractTilesetGrid(src: Uint8Array | Uint8ClampedArray, width: number, height: number, tileSize: number): SlicedTileset;
/**
 * Apply crisp nearest-neighbor flip + clockwise rotation to a square tile buffer.
 * Flip is applied first in local tile space, then clockwise rotation (0/90/180/270).
 */
export declare function transformTileBuffer(src: Uint8Array | Uint8ClampedArray, tileSize: number, transform: Partial<TileTransform>): Uint8ClampedArray;
/**
 * Stamp a `tileSize × tileSize` tile buffer onto `dest` at pixel origin `(ox, oy)`.
 * - `mode: 'over'` (default): preserves existing dest pixels where tile is transparent.
 * - `mode: 'replace'`: replaces the entire `tileSize × tileSize` cell (used for level rooms / clean tile overwrite).
 * Returns true if at least one byte changed.
 */
export declare function stampTileOntoBuffer(dest: Uint8ClampedArray, destW: number, destH: number, tileBuf: Uint8Array | Uint8ClampedArray, tileSize: number, ox: number, oy: number, opts?: {
    mode?: 'over' | 'replace';
}): boolean;
/**
 * Compose a live Level Mockup / Test Room RGBA buffer from a Ground cell layer
 * plus an optional alpha-composited Overlay/Props cell layer, sampling one or
 * more frames of a tileset clip so animated tiles play cleanly in sync.
 */
export declare function composeLevelMockup(params: {
    tilesetFrames: readonly (Uint8Array | Uint8ClampedArray)[];
    srcW: number;
    srcH: number;
    tileSize: number;
    mapCols: number;
    mapRows: number;
    cells: readonly (LevelMockupCell | null)[];
    /** Optional second layer (props, torches, trees, furniture) alpha-composited over Ground */
    overlayCells?: readonly (LevelMockupCell | null)[];
    frameIndex?: number;
    /** Optional pre-sliced tileset grid for the chosen frame (avoids re-slicing on every render) */
    preSliced?: SlicedTileset;
}): {
    width: number;
    height: number;
    buffer: Uint8ClampedArray;
};
/**
 * Incrementally update a single (col, row) tile cell inside an already-composed
 * level mockup buffer in place — O(t²) instead of O(mapCols × mapRows × t²).
 */
export declare function patchLevelMockupCell(params: {
    buffer: Uint8ClampedArray;
    outW: number;
    outH: number;
    sliced: SlicedTileset;
    col: number;
    row: number;
    groundCell: LevelMockupCell | null;
    overlayCell?: LevelMockupCell | null;
}): void;
