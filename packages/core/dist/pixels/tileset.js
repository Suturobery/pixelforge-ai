"use strict";
/**
 * PixelForge AI — Pure Tileset Slicer, Tile Stamp Transforms & Level Mockup
 * compositor (Phase 3, DOM-free).
 *
 * Slices any RGBA buffer into a deterministic tile grid, applies crisp
 * nearest-neighbor rotation (0/90/180/270) + H/V flips, stamps tiles onto
 * target buffers, and composes animated multi-frame test rooms / level mockups.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.IDENTITY_TILE_TRANSFORM = exports.TILE_SIZES = void 0;
exports.rotateTileCW = rotateTileCW;
exports.extractTilesetGrid = extractTilesetGrid;
exports.transformTileBuffer = transformTileBuffer;
exports.stampTileOntoBuffer = stampTileOntoBuffer;
exports.composeLevelMockup = composeLevelMockup;
exports.patchLevelMockupCell = patchLevelMockupCell;
exports.TILE_SIZES = [8, 16, 24, 32, 48, 64];
exports.IDENTITY_TILE_TRANSFORM = {
    rotation: 0,
    flipH: false,
    flipV: false,
};
/** Rotate a TileRotation clockwise by 90 degrees. */
function rotateTileCW(rot) {
    return ((rot + 90) % 360);
}
/**
 * Slice an RGBA source buffer into a grid of square `tileSize × tileSize` tiles.
 * Partial edge tiles smaller than `tileSize` are ignored so every tile is exact.
 */
function extractTilesetGrid(src, width, height, tileSize) {
    const t = Math.max(1, Math.floor(tileSize));
    const cols = Math.floor(width / t);
    const rows = Math.floor(height / t);
    const tiles = [];
    let nonEmptyCount = 0;
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            const buf = new Uint8ClampedArray(t * t * 4);
            const sx0 = col * t;
            const sy0 = row * t;
            let hasOpaque = false;
            for (let py = 0; py < t; py++) {
                const srcRowStart = ((sy0 + py) * width + sx0) * 4;
                const dstRowStart = py * t * 4;
                for (let px = 0; px < t; px++) {
                    const si = srcRowStart + px * 4;
                    const di = dstRowStart + px * 4;
                    const a = src[si + 3] ?? 0;
                    if (a > 0)
                        hasOpaque = true;
                    buf[di] = src[si] ?? 0;
                    buf[di + 1] = src[si + 1] ?? 0;
                    buf[di + 2] = src[si + 2] ?? 0;
                    buf[di + 3] = a;
                }
            }
            if (hasOpaque)
                nonEmptyCount++;
            tiles.push({
                index: row * cols + col,
                col,
                row,
                x: sx0,
                y: sy0,
                width: t,
                height: t,
                buffer: buf,
                empty: !hasOpaque,
            });
        }
    }
    return { tileSize: t, cols, rows, tiles, nonEmptyCount };
}
/**
 * Apply crisp nearest-neighbor flip + clockwise rotation to a square tile buffer.
 * Flip is applied first in local tile space, then clockwise rotation (0/90/180/270).
 */
function transformTileBuffer(src, tileSize, transform) {
    const t = Math.max(1, Math.floor(tileSize));
    const rot = transform.rotation ?? 0;
    const flipH = Boolean(transform.flipH);
    const flipV = Boolean(transform.flipV);
    const out = new Uint8ClampedArray(t * t * 4);
    if (rot === 0 && !flipH && !flipV) {
        out.set(src.subarray(0, t * t * 4));
        return out;
    }
    for (let sy = 0; sy < t; sy++) {
        for (let sx = 0; sx < t; sx++) {
            const fx = flipH ? t - 1 - sx : sx;
            const fy = flipV ? t - 1 - sy : sy;
            let dx;
            let dy;
            if (rot === 90) {
                dx = t - 1 - fy;
                dy = fx;
            }
            else if (rot === 180) {
                dx = t - 1 - fx;
                dy = t - 1 - fy;
            }
            else if (rot === 270) {
                dx = fy;
                dy = t - 1 - fx;
            }
            else {
                dx = fx;
                dy = fy;
            }
            const si = (sy * t + sx) * 4;
            const di = (dy * t + dx) * 4;
            out[di] = src[si] ?? 0;
            out[di + 1] = src[si + 1] ?? 0;
            out[di + 2] = src[si + 2] ?? 0;
            out[di + 3] = src[si + 3] ?? 0;
        }
    }
    return out;
}
/**
 * Stamp a `tileSize × tileSize` tile buffer onto `dest` at pixel origin `(ox, oy)`.
 * - `mode: 'over'` (default): preserves existing dest pixels where tile is transparent.
 * - `mode: 'replace'`: replaces the entire `tileSize × tileSize` cell (used for level rooms / clean tile overwrite).
 * Returns true if at least one byte changed.
 */
function stampTileOntoBuffer(dest, destW, destH, tileBuf, tileSize, ox, oy, opts = {}) {
    const t = Math.max(1, Math.floor(tileSize));
    const mode = opts.mode ?? 'over';
    let changed = false;
    for (let py = 0; py < t; py++) {
        const ty = oy + py;
        if (ty < 0 || ty >= destH)
            continue;
        for (let px = 0; px < t; px++) {
            const tx = ox + px;
            if (tx < 0 || tx >= destW)
                continue;
            const si = (py * t + px) * 4;
            const sa = tileBuf[si + 3] ?? 0;
            const di = (ty * destW + tx) * 4;
            if (mode === 'over' && sa === 0)
                continue;
            const nr = tileBuf[si] ?? 0;
            const ng = tileBuf[si + 1] ?? 0;
            const nb = tileBuf[si + 2] ?? 0;
            const na = sa;
            if (mode === 'replace' || sa === 255 || dest[di + 3] === 0) {
                if (dest[di] !== nr ||
                    dest[di + 1] !== ng ||
                    dest[di + 2] !== nb ||
                    dest[di + 3] !== na) {
                    dest[di] = nr;
                    dest[di + 1] = ng;
                    dest[di + 2] = nb;
                    dest[di + 3] = na;
                    changed = true;
                }
            }
            else {
                const a = sa / 255;
                const da = (dest[di + 3] ?? 0) / 255;
                const outA = a + da * (1 - a);
                const rr = Math.round((nr * a + (dest[di] ?? 0) * da * (1 - a)) / outA);
                const rg = Math.round((ng * a + (dest[di + 1] ?? 0) * da * (1 - a)) / outA);
                const rb = Math.round((nb * a + (dest[di + 2] ?? 0) * da * (1 - a)) / outA);
                const ra = Math.round(outA * 255);
                if (dest[di] !== rr || dest[di + 1] !== rg || dest[di + 2] !== rb || dest[di + 3] !== ra) {
                    dest[di] = rr;
                    dest[di + 1] = rg;
                    dest[di + 2] = rb;
                    dest[di + 3] = ra;
                    changed = true;
                }
            }
        }
    }
    return changed;
}
/**
 * Compose a live Level Mockup / Test Room RGBA buffer from a Ground cell layer
 * plus an optional alpha-composited Overlay/Props cell layer, sampling one or
 * more frames of a tileset clip so animated tiles play cleanly in sync.
 */
function composeLevelMockup(params) {
    const t = Math.max(1, Math.floor(params.tileSize));
    const mapCols = Math.max(1, Math.floor(params.mapCols));
    const mapRows = Math.max(1, Math.floor(params.mapRows));
    const outW = mapCols * t;
    const outH = mapRows * t;
    const buffer = new Uint8ClampedArray(outW * outH * 4);
    if (params.tilesetFrames.length === 0 && !params.preSliced) {
        return { width: outW, height: outH, buffer };
    }
    let sliced;
    if (params.preSliced && params.preSliced.tileSize === t) {
        sliced = params.preSliced;
    }
    else {
        const fi = ((Math.floor(params.frameIndex ?? 0) % params.tilesetFrames.length) + params.tilesetFrames.length) % params.tilesetFrames.length;
        const srcFrame = params.tilesetFrames[fi];
        sliced = extractTilesetGrid(srcFrame, params.srcW, params.srcH, t);
    }
    const transformedCache = new Map();
    const stampLayer = (layerCells, mode) => {
        for (let row = 0; row < mapRows; row++) {
            for (let col = 0; col < mapCols; col++) {
                const cell = layerCells[row * mapCols + col];
                if (!cell)
                    continue;
                const tile = sliced.tiles[cell.tileIndex];
                if (!tile)
                    continue;
                const rot = cell.rotation ?? 0;
                const fh = Boolean(cell.flipH);
                const fv = Boolean(cell.flipV);
                const key = `${cell.tileIndex}:${rot}:${fh ? 1 : 0}:${fv ? 1 : 0}`;
                let transformed = transformedCache.get(key);
                if (!transformed) {
                    transformed = transformTileBuffer(tile.buffer, t, { rotation: rot, flipH: fh, flipV: fv });
                    transformedCache.set(key, transformed);
                }
                stampTileOntoBuffer(buffer, outW, outH, transformed, t, col * t, row * t, { mode });
            }
        }
    };
    stampLayer(params.cells, 'replace');
    if (params.overlayCells && params.overlayCells.length > 0) {
        stampLayer(params.overlayCells, 'over');
    }
    return { width: outW, height: outH, buffer };
}
/**
 * Incrementally update a single (col, row) tile cell inside an already-composed
 * level mockup buffer in place — O(t²) instead of O(mapCols × mapRows × t²).
 */
function patchLevelMockupCell(params) {
    const t = params.sliced.tileSize;
    const ox = params.col * t;
    const oy = params.row * t;
    if (ox < 0 || oy < 0 || ox + t > params.outW || oy + t > params.outH)
        return;
    // Clear cell to transparent first
    for (let y = 0; y < t; y++) {
        const start = ((oy + y) * params.outW + ox) * 4;
        params.buffer.fill(0, start, start + t * 4);
    }
    const applyCell = (cell, mode) => {
        if (!cell)
            return;
        const tile = params.sliced.tiles[cell.tileIndex];
        if (!tile)
            return;
        const transformed = transformTileBuffer(tile.buffer, t, {
            rotation: cell.rotation ?? 0,
            flipH: Boolean(cell.flipH),
            flipV: Boolean(cell.flipV),
        });
        stampTileOntoBuffer(params.buffer, params.outW, params.outH, transformed, t, ox, oy, { mode });
    };
    applyCell(params.groundCell, 'replace');
    applyCell(params.overlayCell, 'over');
}
