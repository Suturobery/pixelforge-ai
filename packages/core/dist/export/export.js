"use strict";
/**
 * PixelForge AI — export service (Task 7, v3.1 Plan §7 + §8.3).
 *
 * THE single export implementation: deterministic frame/sprite-sheet
 * compositing, JSON animation metadata, and atomic multi-file writes.
 * Pure TypeScript, zero DOM — the same code runs in the browser renderer,
 * the Electron renderer, workers, and unit tests.
 *
 * Determinism contract (§7 "exported pixels/JSON match the project exactly"):
 *   - Compositing is straight-alpha source-over with fixed rounding — the
 *     same formula family as the server-side MCP compositor (reviewed
 *     precedent). No canvas 2D, no platform rounding differences.
 *   - PNG encoding is the package's own RGBA8/filter-0 codec (persist/png).
 *   - Metadata contains no timestamps or ambient state — two exports of the
 *     same document with the same options produce identical bytes.
 *   - The source document is never mutated; every buffer is freshly
 *     allocated. Onion skins / selection ants / guides are RENDERER concepts
 *     and physically cannot enter this module (no such inputs exist here).
 *
 * Out of scope (later tasks): GIF + Godot `.tres` (Task 12), MCP unification
 * (Task 8). Nearest-neighbor scaling is intentionally NOT added — exports are
 * always native size (v3.1: "NN scaling optional and never alters source").
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.EXPORT_METADATA_VERSION = exports.ExportError = void 0;
exports.slugify = slugify;
exports.resolveSheetLayout = resolveSheetLayout;
exports.sheetFrameOrigin = sheetFrameOrigin;
exports.composeFrameRgba = composeFrameRgba;
exports.composeSheetRgba = composeSheetRgba;
exports.upscaleRgbaNearest = upscaleRgbaNearest;
exports.resolveAtlasLayout = resolveAtlasLayout;
exports.composeAtlasRgba = composeAtlasRgba;
exports.buildAsepriteJson = buildAsepriteJson;
exports.buildAtlasAsepriteJson = buildAtlasAsepriteJson;
exports.buildClipMetadata = buildClipMetadata;
exports.planExport = planExport;
exports.encodeExportPng = encodeExportPng;
exports.buildAllArtifacts = buildAllArtifacts;
exports.writeExportPlan = writeExportPlan;
const builtins_1 = require("../bus/builtins");
const png_1 = require("../persist/png");
const modifiers_1 = require("../pixels/modifiers");
const vectors_1 = require("../pixels/vectors");
const store_1 = require("../persist/store");
const clock_1 = require("../anim/clock");
/** Typed export failure — UI maps `code` to friendly copy, tests assert it. */
class ExportError extends Error {
    code;
    details;
    constructor(code, message, details) {
        super(message);
        this.name = 'ExportError';
        this.code = code;
        this.details = details;
    }
}
exports.ExportError = ExportError;
// ---------------------------------------------------------------------------
// slug + filename safety (self-contained; mirrors the renderer's slugify)
// ---------------------------------------------------------------------------
/** Filesystem-safe slug: lowercase, non-alphanumerics → '-', never empty. */
function slugify(s) {
    return (s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'sprite');
}
const FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Defense-in-depth: export filenames are generated, but writes re-verify. */
function assertExportFilename(name) {
    if (typeof name !== 'string' ||
        name.length === 0 ||
        name.length > 200 ||
        !FILENAME_RE.test(name) ||
        name === '.' ||
        name === '..') {
        throw new ExportError('INVALID_FILENAME', `unsafe export filename: ${String(name).slice(0, 60)}`);
    }
}
function joinPath(dir, name) {
    return dir.endsWith('/') ? dir + name : dir + '/' + name;
}
const MAX_SHEET_SIDE = 16384;
/** 2^24 px ≈ 64 MB RGBA — far beyond any legit sprite sheet, hard memory guard. */
const MAX_SHEET_PIXELS = 1 << 24;
const MAX_EXPORT_SCALE = 16;
function intIn(value, min, max, label) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new ExportError('INVALID_OPTIONS', `${label} must be an integer in ${min}..${max}`);
    }
    return value;
}
/** Resolve + validate sheet geometry (shared by compose + metadata + planner). */
function resolveSheetLayout(project, clip, opts) {
    const n = clip.frames.length;
    if (n === 0)
        throw new ExportError('EMPTY_CLIP', `clip "${clip.name}" has no frames to export`);
    const columns = intIn(opts.columns, 0, 4096, 'columns');
    const padding = intIn(opts.padding, 0, 512, 'padding');
    const spacing = opts.spacing === undefined ? padding : intIn(opts.spacing, 0, 512, 'spacing');
    const cols = columns > 0 ? Math.min(columns, n) : n;
    const rows = Math.ceil(n / cols);
    const w = project.width;
    const h = project.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 65535 || h > 65535) {
        throw new ExportError('INVALID_OPTIONS', `invalid project dimensions ${w}×${h}`);
    }
    // Geometry: padding = outer margin on all four sides; spacing = gap between
    // neighbouring frames. When spacing is omitted it defaults to padding, which
    // reproduces the legacy single-knob formula exactly:
    //   2·pad + cols·w + (cols−1)·pad = cols·w + (cols+1)·pad
    const width = 2 * padding + cols * w + Math.max(0, cols - 1) * spacing;
    const height = 2 * padding + rows * h + Math.max(0, rows - 1) * spacing;
    if (width > MAX_SHEET_SIDE || height > MAX_SHEET_SIDE || width * height > MAX_SHEET_PIXELS) {
        throw new ExportError('SHEET_TOO_LARGE', `sprite sheet ${width}×${height} exceeds the ${MAX_SHEET_SIDE}px / ${MAX_SHEET_PIXELS}px limits — reduce columns, padding, or frame count`, { width, height });
    }
    return {
        layout: columns === 0 ? 'horizontal' : 'grid',
        columns: cols,
        rows,
        padding,
        spacing,
        frameWidth: w,
        frameHeight: h,
        width,
        height,
    };
}
/** Top-left pixel origin of frame `index` within the sheet. */
function sheetFrameOrigin(layout, index) {
    const cx = index % layout.columns;
    const cy = Math.floor(index / layout.columns);
    return {
        x: layout.padding + cx * (layout.frameWidth + layout.spacing),
        y: layout.padding + cy * (layout.frameHeight + layout.spacing),
    };
}
/**
 * Composite one frame (visible clip layers, bottom → top) into a fresh RGBA
 * buffer at the project's native size. Absent cels render as fully
 * transparent (C2); linked cels simply share their buffer (read-only).
 *
 * Blend math (straight-alpha source-over, per pixel, fixed rounding):
 *   sa = (srcA/255) · layerOpacity;  da = dstA/255
 *   oa = sa + da·(1-sa)
 *   outA = round(oa·255);  outC = round((srcC·sa + dstC·da·(1-sa)) / oa)
 * Same formula family as the reviewed server compositor — one defined truth.
 */
function composeFrameRgba(project, clip, frame) {
    const w = project.width;
    const h = project.height;
    const out = new Uint8ClampedArray(w * h * 4);
    for (const layer of clip.layers) {
        composeLayerInto(out, w, h, layer, frame);
    }
    return out;
}
function composeLayerInto(dst, w, h, layer, frame) {
    if (!layer.visible || layer.opacity <= 0)
        return;
    const cel = frame.cels[layer.id];
    if (!cel || !cel.buffer)
        return; // absent cel = fully transparent (C2)
    const rawSrc = cel.buffer;
    if (rawSrc.length !== w * h * 4) {
        throw new ExportError('BAD_CEL_BUFFER', `cel buffer for layer "${layer.name}" on frame "${frame.id}" is ${rawSrc.length} bytes, expected ${w * h * 4}`, { layerId: layer.id, frameId: frame.id, bytes: rawSrc.length, expected: w * h * 4 });
    }
    const withVectors = (0, vectors_1.renderCelWithVectors)(cel, w, h);
    const src = (0, modifiers_1.applyLayerModifiers)(withVectors, w, h, layer.modifiers);
    const opacity = Math.min(1, Math.max(0, layer.opacity));
    const mode = layer.blend;
    const useBlend = Boolean(mode && mode !== 'normal');
    for (let i = 0; i < dst.length; i += 4) {
        const a = src[i + 3];
        if (a === 0)
            continue;
        if (a === 255 && opacity >= 1 && !useBlend) {
            // Exact fast path: a fully opaque normal-blend src pixel strictly replaces dst
            // (sa=1 ⇒ oa=1, outC=srcC — identical to the general blend below).
            dst[i] = src[i];
            dst[i + 1] = src[i + 1];
            dst[i + 2] = src[i + 2];
            dst[i + 3] = 255;
        }
        else {
            blendPixel(dst, i, src, i, opacity, mode);
        }
    }
}
function blendPixel(dst, di, src, si, opacity, mode) {
    const sa = (src[si + 3] / 255) * opacity;
    if (sa <= 0)
        return;
    const da = dst[di + 3] / 255;
    if (da <= 0) {
        // Fully transparent backdrop: never blend against opaque black; copy
        // source RGB directly with its effective alpha.
        dst[di] = src[si];
        dst[di + 1] = src[si + 1];
        dst[di + 2] = src[si + 2];
        dst[di + 3] = Math.round(sa * 255);
        return;
    }
    const oa = sa + da * (1 - sa);
    if (oa <= 0)
        return;
    const useBlend = Boolean(mode && mode !== 'normal');
    const invDa = 1 - da;
    for (let ch = 0; ch < 3; ch++) {
        const s = src[si + ch];
        const d = dst[di + ch];
        const blended = useBlend ? (0, builtins_1.blendChannel)(mode, s, d) : s;
        const cs = useBlend ? invDa * s + da * blended : s;
        dst[di + ch] = Math.round((cs * sa + d * da * (1 - sa)) / oa);
    }
    dst[di + 3] = Math.round(oa * 255);
}
/**
 * Composite every frame of the clip into one sprite-sheet RGBA buffer.
 * Frame placement matches `sheetFrameOrigin` exactly — metadata and pixels
 * cannot disagree because both derive from the same SheetLayout.
 */
function composeSheetRgba(project, clip, opts) {
    const layout = resolveSheetLayout(project, clip, opts);
    const out = new Uint8ClampedArray(layout.width * layout.height * 4);
    for (let i = 0; i < clip.frames.length; i++) {
        const { x, y } = sheetFrameOrigin(layout, i);
        const frameRgba = composeFrameRgba(project, clip, clip.frames[i]);
        blitRect(out, layout.width, x, y, layout.frameWidth, layout.frameHeight, frameRgba);
    }
    return { rgba: out, layout };
}
function blitRect(dst, dstW, ox, oy, w, h, src) {
    for (let y = 0; y < h; y++) {
        const di = ((oy + y) * dstW + ox) * 4;
        const si = y * w * 4;
        dst.set(src.subarray(si, si + w * 4), di);
    }
}
/** Crisp nearest-neighbor integer upscale (scale 1..16) — never blurs or mutates source. */
function upscaleRgbaNearest(src, w, h, scale) {
    const s = intIn(scale, 1, MAX_EXPORT_SCALE, 'scale');
    if (s === 1)
        return new Uint8ClampedArray(src);
    const sw = w * s;
    const sh = h * s;
    if (sw > MAX_SHEET_SIDE || sh > MAX_SHEET_SIDE || sw * sh > MAX_SHEET_PIXELS) {
        throw new ExportError('SHEET_TOO_LARGE', `scaled image ${sw}×${sh} exceeds the ${MAX_SHEET_SIDE}px / ${MAX_SHEET_PIXELS}px limits — lower export scale`, { width: sw, height: sh });
    }
    const out = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
        const sy = Math.floor(y / s);
        for (let x = 0; x < sw; x++) {
            const sx = Math.floor(x / s);
            const si = (sy * w + sx) * 4;
            const di = (y * sw + x) * 4;
            out[di] = src[si];
            out[di + 1] = src[si + 1];
            out[di + 2] = src[si + 2];
            out[di + 3] = src[si + 3];
        }
    }
    return out;
}
/**
 * Resolve deterministic master-atlas geometry combining EVERY clip in the project.
 * Each clip begins on a fresh row so animations remain visually clean and inspectable.
 */
function resolveAtlasLayout(project, opts = {}) {
    if (!project || !Array.isArray(project.clips) || project.clips.length === 0) {
        throw new ExportError('EMPTY_PROJECT', 'the project has no clips to export');
    }
    const columns = opts.columns === undefined ? 0 : intIn(opts.columns, 0, 4096, 'columns');
    const padding = opts.padding === undefined ? 0 : intIn(opts.padding, 0, 512, 'padding');
    const spacing = opts.spacing === undefined ? padding : intIn(opts.spacing, 0, 512, 'spacing');
    const w = project.width;
    const h = project.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 65535 || h > 65535) {
        throw new ExportError('INVALID_OPTIONS', `invalid project dimensions ${w}×${h}`);
    }
    const frames = [];
    const clips = [];
    let rowCursor = 0;
    let maxCols = 0;
    let globalIndex = 0;
    for (const clip of project.clips) {
        if (!Array.isArray(clip.frames) || clip.frames.length === 0) {
            throw new ExportError('EMPTY_CLIP', `clip "${clip.name}" has no frames to export`);
        }
        const n = clip.frames.length;
        const clipCols = columns > 0 ? Math.min(columns, n) : n;
        const clipRows = Math.ceil(n / clipCols);
        const fallbackMs = Math.max(1, Math.round(1000 / Math.min(60, Math.max(1, Math.round(clip.fps || 8)))));
        const startGlobal = globalIndex;
        for (let i = 0; i < n; i++) {
            const gx = i % clipCols;
            const gy = rowCursor + Math.floor(i / clipCols);
            const fr = clip.frames[i];
            frames.push({
                globalIndex,
                clipId: clip.id,
                clipName: clip.name,
                clipFrameIndex: i,
                x: padding + gx * (w + spacing),
                y: padding + gy * (h + spacing),
                w,
                h,
                durationMs: fr.durationMs > 0 ? Math.max(1, Math.round(fr.durationMs)) : fallbackMs,
            });
            globalIndex++;
        }
        const mappedTags = clip.tags
            .map((t) => ({
            name: t.name,
            from: startGlobal + Math.max(0, Math.min(n - 1, t.from)),
            to: startGlobal + Math.max(0, Math.min(n - 1, t.to)),
        }))
            .filter((t) => t.from <= t.to);
        clips.push({
            clipId: clip.id,
            name: clip.name,
            fps: clip.fps,
            loop: clip.loop,
            loopMode: clip.loopMode,
            from: startGlobal,
            to: globalIndex - 1,
            tags: mappedTags,
        });
        maxCols = Math.max(maxCols, clipCols);
        rowCursor += clipRows;
    }
    const width = 2 * padding + maxCols * w + Math.max(0, maxCols - 1) * spacing;
    const height = 2 * padding + rowCursor * h + Math.max(0, rowCursor - 1) * spacing;
    if (width > MAX_SHEET_SIDE || height > MAX_SHEET_SIDE || width * height > MAX_SHEET_PIXELS) {
        throw new ExportError('SHEET_TOO_LARGE', `master atlas ${width}×${height} exceeds the ${MAX_SHEET_SIDE}px / ${MAX_SHEET_PIXELS}px limits — reduce columns, padding, or frame count`, { width, height });
    }
    return {
        columns: maxCols,
        rows: rowCursor,
        padding,
        spacing,
        frameWidth: w,
        frameHeight: h,
        width,
        height,
        frames,
        clips,
    };
}
/** Composite ALL clips in the project into one deterministic master atlas RGBA buffer. */
function composeAtlasRgba(project, opts = {}) {
    const layout = resolveAtlasLayout(project, opts);
    const out = new Uint8ClampedArray(layout.width * layout.height * 4);
    const clipMap = new Map(project.clips.map((c) => [c.id, c]));
    for (const entry of layout.frames) {
        const clip = clipMap.get(entry.clipId);
        const frameRgba = composeFrameRgba(project, clip, clip.frames[entry.clipFrameIndex]);
        blitRect(out, layout.width, entry.x, entry.y, entry.w, entry.h, frameRgba);
    }
    return { rgba: out, layout };
}
/** Build Aseprite-compatible JSON metadata for a single clip sprite sheet. */
function buildAsepriteJson(project, clip, opts, imageFilename, scale = 1) {
    const s = intIn(scale, 1, MAX_EXPORT_SCALE, 'scale');
    const layout = resolveSheetLayout(project, clip, opts);
    const sw = layout.width * s;
    const sh = layout.height * s;
    if (sw > MAX_SHEET_SIDE || sh > MAX_SHEET_SIDE || sw * sh > MAX_SHEET_PIXELS) {
        throw new ExportError('SHEET_TOO_LARGE', `scaled sprite sheet ${sw}×${sh} exceeds the ${MAX_SHEET_SIDE}px / ${MAX_SHEET_PIXELS}px limits — lower export scale`, { width: sw, height: sh });
    }
    assertExportFilename(imageFilename);
    const fallbackMs = Math.max(1, Math.round(1000 / Math.min(60, Math.max(1, Math.round(clip.fps || 8)))));
    const slugClip = slugify(clip.name);
    const frames = {};
    clip.frames.forEach((frame, i) => {
        const origin = sheetFrameOrigin(layout, i);
        const w = layout.frameWidth * s;
        const h = layout.frameHeight * s;
        const key = `${slugClip}_${String(i).padStart(2, '0')}`;
        frames[key] = {
            frame: { x: origin.x * s, y: origin.y * s, w, h },
            rotated: false,
            trimmed: false,
            spriteSourceSize: { x: 0, y: 0, w, h },
            sourceSize: { w, h },
            duration: frame.durationMs > 0 ? Math.max(1, Math.round(frame.durationMs)) : fallbackMs,
        };
    });
    const frameTags = [
        {
            name: clip.name.trim() || 'default',
            from: 0,
            to: clip.frames.length - 1,
            direction: clip.loopMode,
        },
    ];
    for (const t of clip.tags) {
        const name = t.name.trim();
        if (!name || name === frameTags[0].name)
            continue;
        const from = Math.max(0, Math.min(clip.frames.length - 1, t.from));
        const to = Math.max(0, Math.min(clip.frames.length - 1, t.to));
        if (from <= to) {
            frameTags.push({ name, from, to, direction: clip.loopMode });
        }
    }
    return {
        frames,
        meta: {
            app: 'PixelForge AI',
            version: '0.3.0',
            image: imageFilename,
            format: 'RGBA8888',
            size: { w: layout.width * s, h: layout.height * s },
            scale: String(s),
            frameTags,
        },
    };
}
/** Build Aseprite-compatible JSON metadata for a multi-clip Master Atlas. */
function buildAtlasAsepriteJson(project, opts, imageFilename, scale = 1) {
    const s = intIn(scale, 1, MAX_EXPORT_SCALE, 'scale');
    const layout = resolveAtlasLayout(project, opts);
    const sw = layout.width * s;
    const sh = layout.height * s;
    if (sw > MAX_SHEET_SIDE || sh > MAX_SHEET_SIDE || sw * sh > MAX_SHEET_PIXELS) {
        throw new ExportError('SHEET_TOO_LARGE', `scaled master atlas ${sw}×${sh} exceeds the ${MAX_SHEET_SIDE}px / ${MAX_SHEET_PIXELS}px limits — lower export scale`, { width: sw, height: sh });
    }
    assertExportFilename(imageFilename);
    const frames = {};
    for (const f of layout.frames) {
        const w = f.w * s;
        const h = f.h * s;
        const key = `${slugify(f.clipName)}_${String(f.clipFrameIndex).padStart(2, '0')}`;
        const uniqueKey = frames[key] ? `${key}_${f.globalIndex}` : key;
        frames[uniqueKey] = {
            frame: { x: f.x * s, y: f.y * s, w, h },
            rotated: false,
            trimmed: false,
            spriteSourceSize: { x: 0, y: 0, w, h },
            sourceSize: { w, h },
            duration: f.durationMs,
        };
    }
    const seenTags = new Set();
    const frameTags = [];
    for (const span of layout.clips) {
        const clipTag = span.name.trim() || `clip_${span.clipId}`;
        if (!seenTags.has(clipTag)) {
            seenTags.add(clipTag);
            frameTags.push({ name: clipTag, from: span.from, to: span.to, direction: span.loopMode });
        }
        for (const t of span.tags) {
            const name = t.name.trim();
            if (!name || seenTags.has(name))
                continue;
            seenTags.add(name);
            frameTags.push({ name, from: t.from, to: t.to, direction: span.loopMode });
        }
    }
    return {
        frames,
        meta: {
            app: 'PixelForge AI',
            version: '0.3.0',
            image: imageFilename,
            format: 'RGBA8888',
            size: { w: layout.width * s, h: layout.height * s },
            scale: String(s),
            frameTags,
        },
    };
}
// ---------------------------------------------------------------------------
// JSON animation metadata (stable contract — see docs/export-metadata.md)
// ---------------------------------------------------------------------------
/** Metadata contract version (bumped only on breaking shape changes). */
exports.EXPORT_METADATA_VERSION = 2;
const PLAYBACK_INTERPRETATION = 'sequence lists ONE full playback cycle in engine-visible order; ' +
    'frameDurationsMs runs parallel to sequence (effective ms per step) and ' +
    'cycleMs is their sum. While loop=true the engine repeats sequence from ' +
    'its start; loop=false plays it once and stops on the final entry. ' +
    'Reverse and ping-pong direction is already baked into sequence order — ' +
    'engines that only play forward can play sequence verbatim. ' +
    'frames[i].durationMs is the per-frame display duration for engines that ' +
    'step frames instead of steps.';
/**
 * Metadata for one exported sheet image. Frame rects come from the SAME
 * SheetLayout the raster used; `imageFilename` must be the actual artifact
 * name so external tooling can resolve it losslessly.
 */
function buildClipMetadata(project, clip, opts, imageFilename) {
    const layout = resolveSheetLayout(project, clip, opts);
    assertExportFilename(imageFilename);
    const fallbackMs = Math.max(1, Math.round(1000 / Math.min(60, Math.max(1, Math.round(clip.fps || 8)))));
    const cycle = (0, clock_1.buildPlaybackCycle)(clip);
    return {
        app: 'PixelForge AI',
        version: exports.EXPORT_METADATA_VERSION,
        project: { name: project.name, width: project.width, height: project.height, palette: [...project.palette] },
        clip: {
            id: clip.id,
            name: clip.name,
            fps: clip.fps,
            loop: clip.loop,
            loopMode: clip.loopMode,
            frameCount: clip.frames.length,
            tags: clip.tags.map((t) => ({ name: t.name, from: t.from, to: t.to })),
        },
        layout: layout.layout,
        frameWidth: layout.frameWidth,
        frameHeight: layout.frameHeight,
        columns: layout.columns,
        rows: layout.rows,
        padding: layout.padding,
        spacing: layout.spacing,
        image: imageFilename,
        frames: clip.frames.map((frame, i) => ({
            index: i,
            ...sheetFrameOrigin(layout, i),
            w: layout.frameWidth,
            h: layout.frameHeight,
            durationMs: frame.durationMs > 0 ? Math.max(1, Math.round(frame.durationMs)) : fallbackMs,
        })),
        playback: {
            mode: clip.loopMode,
            loop: clip.loop,
            fps: clip.fps,
            sequence: cycle.entries.map((e) => e.frame),
            frameDurationsMs: cycle.entries.map((e) => e.ms),
            cycleMs: cycle.totalMs,
            interpretation: PLAYBACK_INTERPRETATION,
        },
        godot: {
            animation: clip.name,
            fps: clip.fps,
            loop: clip.loop,
            frames: clip.frames.map((_, i) => i),
            sheet: imageFilename,
        },
    };
}
function frameNumber(i, pad) {
    return pad > 0 ? String(i).padStart(pad, '0') : String(i);
}
/**
 * Build the deterministic export plan. Validates everything up-front — a
 * resolved plan either produces every artifact or throws before any bytes
 * exist (so callers can never end up half-planned).
 */
function planExport(project, request) {
    if (!project || !Array.isArray(project.clips) || project.clips.length === 0) {
        throw new ExportError('EMPTY_PROJECT', 'the project has no clips to export');
    }
    const base = slugify(request.baseName || project.name);
    const zeroPad = request.zeroPadFrames === undefined ? 2 : intIn(request.zeroPadFrames, 0, 4, 'zeroPadFrames');
    const clips = request.scope === 'all-clips'
        ? project.clips
        : request.scope === 'frame'
            ? [clipForFrame(project, resolveClip(project, request), request.frameIndex ?? 0)]
            : [resolveClip(project, request)];
    // Duplicate clip names collide into one filename — reject with a helpful
    // message instead of silently overwriting (reliability §7).
    const seen = new Set();
    for (const clip of clips) {
        const key = slugify(clip.name);
        if (seen.has(key)) {
            throw new ExportError('DUPLICATE_FILENAME', `two clips are both named "${clip.name}" — rename one to export all clips`, { clipName: clip.name });
        }
        seen.add(key);
    }
    const artifacts = [];
    let totalPixels = 0;
    for (const clip of clips) {
        if (!Array.isArray(clip.frames) || clip.frames.length === 0) {
            throw new ExportError('EMPTY_CLIP', `clip "${clip.name}" has no frames to export`);
        }
        const clipBase = `${base}_${slugify(clip.name)}`;
        if (request.format === 'png-frames') {
            const indices = request.scope === 'frame'
                ? [Math.min(Math.max(0, request.frameIndex ?? 0), clip.frames.length - 1)]
                : clip.frames.map((_, i) => i);
            for (const i of indices) {
                const filename = `${clipBase}_frame${frameNumber(i, zeroPad)}.png`;
                artifacts.push({
                    filename,
                    kind: 'png',
                    label: `${clip.name} · frame ${i}`,
                    build: async () => {
                        const rgba = composeFrameRgba(project, clip, clip.frames[i]);
                        return encodeExportPng(project.width, project.height, rgba);
                    },
                });
                totalPixels += project.width * project.height;
            }
        }
        else {
            const sheet = request.sheet ?? { columns: 0, padding: 0 };
            const layout = resolveSheetLayout(project, clip, sheet); // validates + guards
            const imageFilename = `${clipBase}_sheet.png`;
            artifacts.push({
                filename: imageFilename,
                kind: 'png',
                label: `${clip.name} · sheet ${layout.columns}×${layout.rows}`,
                build: async () => {
                    const { rgba } = composeSheetRgba(project, clip, sheet);
                    return encodeExportPng(layout.width, layout.height, rgba);
                },
            });
            totalPixels += layout.width * layout.height;
            if (request.includeJson) {
                const jsonFilename = `${clipBase}.json`;
                artifacts.push({
                    filename: jsonFilename,
                    kind: 'json',
                    label: `${clip.name} · metadata`,
                    build: async () => {
                        const meta = buildClipMetadata(project, clip, sheet, imageFilename);
                        return new TextEncoder().encode(JSON.stringify(meta, null, 2));
                    },
                });
            }
        }
    }
    if (artifacts.length === 0) {
        throw new ExportError('INVALID_OPTIONS', 'the export request produces no files');
    }
    return { artifacts, clipCount: clips.length, totalPixels };
}
function resolveClip(project, request) {
    const clip = request.clipId ? project.clips.find((c) => c.id === request.clipId) : project.clips[0];
    if (!clip) {
        throw new ExportError('EMPTY_PROJECT', request.clipId ? `clip "${request.clipId}" was not found in the project` : 'the project has no clips to export');
    }
    return clip;
}
function clipForFrame(project, clip, frameIndex) {
    if (typeof frameIndex !== 'number' || !Number.isInteger(frameIndex) || frameIndex < 0) {
        throw new ExportError('INVALID_OPTIONS', 'frameIndex must be a non-negative integer');
    }
    if (frameIndex >= clip.frames.length) {
        throw new ExportError('INVALID_OPTIONS', `frame ${frameIndex} does not exist in clip "${clip.name}"`);
    }
    return clip;
}
/** PNG-encode via the package codec; PersistError is normalized to ExportError. */
async function encodeExportPng(width, height, rgba) {
    try {
        return await (0, png_1.encodePng)(width, height, rgba);
    }
    catch (err) {
        throw new ExportError('ENCODE_FAILED', `PNG encode failed: ${err instanceof Error ? err.message : String(err)}`);
    }
}
/** Build every artifact's bytes up-front (all-or-nothing; nothing is written). */
async function buildAllArtifacts(plan) {
    const out = [];
    for (const artifact of plan.artifacts) {
        out.push({ filename: artifact.filename, kind: artifact.kind, bytes: await artifact.build() });
    }
    return out;
}
/**
 * Write export artifacts into `dir` over a core FileFs (bridge fs on
 * desktop, MemoryFs in tests). Per-file atomic write (`<name>.tmp` →
 * rename), so a failure mid-run never corrupts an existing export — the old
 * file either stays intact or the new one lands complete. Nothing is
 * written when `overwrite` is false and any target already exists.
 */
async function writeExportPlan(fs, dir, files, options) {
    if (typeof dir !== 'string' || dir.length === 0) {
        throw new ExportError('INVALID_FILENAME', 'export destination directory is required');
    }
    const targets = files.map((f) => {
        assertExportFilename(f.filename);
        if (!(f.bytes instanceof Uint8Array)) {
            throw new ExportError('WRITE_FAILED', `artifact "${f.filename}" has no bytes`);
        }
        return { ...f, path: joinPath(dir, f.filename) };
    });
    if (!options?.overwrite) {
        const conflicts = [];
        for (const t of targets) {
            if (await fs.exists(t.path))
                conflicts.push(t.filename);
        }
        if (conflicts.length > 0)
            return { status: 'conflicts', conflicts };
    }
    const written = [];
    const failures = [];
    for (const t of targets) {
        const tmp = (0, store_1.tmpPathFor)(t.path);
        try {
            await fs.writeFile(tmp, t.bytes);
            await fs.rename(tmp, t.path);
            written.push(t.path);
        }
        catch (err) {
            try {
                await fs.unlink(tmp);
            }
            catch {
                /* best-effort cleanup; the real target was never touched */
            }
            failures.push({ filename: t.filename, message: err instanceof Error ? err.message : String(err) });
        }
    }
    if (failures.length === 0)
        return { status: 'ok', written };
    return { status: 'partial', written, failures };
}
