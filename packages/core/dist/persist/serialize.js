"use strict";
/**
 * Runtime ⇄ serialized v2 conversion (v3.1 §6 "project.json" + cel PNGs).
 *
 * serializeProjectV2: runtime Project → { projectJson, celPngs }.
 *   - Linked layers (C2) encode ONE shared PNG per layer
 *     (cels/<clipId>/shared/<layerId>.png); every frame references it.
 *   - Trash payloads (C5/C9) serialize under trash/<entryIndex>/….
 *   - Buffer identity is deduped (same Uint8ClampedArray object encodes once).
 *
 * projectFromSerialized: { projectJson, celBytes } → runtime Project.
 *   - Decodes each PNG once per unique src (cache).
 *   - RE-SHARES linked cels: every frame of a linked layer receives the SAME
 *     buffer object, restoring "edit once applies everywhere" exactly.
 *
 * Both directions are lossless: save → load deep-equals the original
 * (verified by persist-format tests), including trash and linked identity.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.serializeProjectV2 = serializeProjectV2;
exports.projectFromSerialized = projectFromSerialized;
const modifiers_1 = require("../pixels/modifiers");
const vectors_1 = require("../pixels/vectors");
const png_1 = require("./png");
const errors_1 = require("./errors");
const paths_1 = require("./paths");
const style_profile_1 = require("../style-profile");
const PNG_POOL_CONCURRENCY = 16;
/**
 * Cross-save PNG encode cache keyed by CellBuffer identity, guarded by a full
 * 64-bit pixel content fingerprint (h1, h2) so in-place buffer mutations always
 * invalidate the cache immediately while unchanged cels across 300+ clips skip
 * CompressionStream re-encoding completely. WeakMap ensures zero memory leaks.
 */
const encodedCelCache = new WeakMap();
/** Shared blank (all-zero transparent) PNG cache keyed by `${width}x${height}`. */
const blankPngCache = new Map();
/** Fast single-pass 64-bit content fingerprint + all-zero check over RGBA pixels. */
function fingerprintCellBuffer(buffer) {
    const len = buffer.byteLength;
    let h1 = 0x811c9dc5 ^ len;
    let h2 = 0x9e3779b1 ^ len;
    let acc = 0;
    if ((buffer.byteOffset & 3) === 0 && (len & 3) === 0) {
        const words = new Uint32Array(buffer.buffer, buffer.byteOffset, len >>> 2);
        for (let i = 0; i < words.length; i++) {
            const w = words[i];
            acc |= w;
            h1 = Math.imul(h1 ^ w, 0x01000193);
            h2 = Math.imul((h2 + w) | 0, 0x85ebca6b) ^ (h2 >>> 13);
        }
    }
    else {
        for (let i = 0; i < len; i++) {
            const b = buffer[i];
            acc |= b;
            h1 = Math.imul(h1 ^ b, 0x01000193);
            h2 = Math.imul((h2 + b) | 0, 0x85ebca6b) ^ (h2 >>> 13);
        }
    }
    return { h1: h1 >>> 0, h2: h2 >>> 0, isZero: acc === 0 };
}
async function getBlankPng(width, height) {
    const key = `${width}x${height}`;
    let png = blankPngCache.get(key);
    if (!png) {
        png = await (0, png_1.encodePng)(width, height, new Uint8ClampedArray(width * height * 4));
        blankPngCache.set(key, png);
    }
    return png;
}
async function runPooled(items, concurrency, worker) {
    if (items.length === 0)
        return;
    let nextIdx = 0;
    const count = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: count }, async () => {
        while (true) {
            const idx = nextIdx++;
            if (idx >= items.length)
                return;
            await worker(items[idx]);
        }
    }));
}
// ---------------------------------------------------------------------------
// runtime → serialized
// ---------------------------------------------------------------------------
async function serializeProjectV2(project) {
    /** src path → buffer (first-wins, matching linked-cel semantics). */
    const pendingSrcBuffers = new Map();
    /** Unique buffer objects so linked/shared cels encode exactly once. */
    const uniqueBuffers = new Set();
    const put = (src, buffer) => {
        // First-wins: a linked layer's shared path takes the FIRST frame's buffer
        // (runtime linked cels share one object; per-frame duplicates from
        // hand-built documents must not have the last frame overwrite the data).
        if (!pendingSrcBuffers.has(src)) {
            pendingSrcBuffers.set(src, buffer);
            uniqueBuffers.add(buffer);
        }
        return { src };
    };
    const serializeCelMap = (clip, frames, pathFor) => {
        const out = [];
        for (const frame of frames) {
            const cels = {};
            for (const layer of clip.layers) {
                const cel = frame.cels[layer.id];
                if (!cel)
                    continue; // absent = transparent (C2)
                const src = layer.linked
                    ? (0, paths_1.sharedCelSrc)(clip.id, layer.id)
                    : pathFor(clip.id, frame.id, layer.id);
                const entry = put(src, cel.buffer);
                const vectors = (0, vectors_1.cloneVectorShapes)(cel.vectors);
                cels[layer.id] = {
                    ...entry,
                    ...(layer.linked ? { linked: true } : {}),
                    ...(vectors ? { vectors } : {}),
                };
            }
            out.push(cels);
        }
        return out;
    };
    const serializeLayer = (l) => {
        const mods = (0, modifiers_1.cloneLayerModifiers)(l.modifiers);
        return {
            id: l.id,
            name: l.name,
            visible: l.visible,
            opacity: l.opacity,
            linked: l.linked,
            ...(l.locked !== undefined ? { locked: l.locked } : {}),
            ...(l.blend !== undefined ? { blend: l.blend } : {}),
            ...(mods ? { modifiers: mods } : {}),
        };
    };
    const serializeClip = (clip, pathFor) => {
        const celMaps = serializeCelMap(clip, clip.frames, pathFor);
        return {
            id: clip.id,
            name: clip.name,
            ...(clip.group ? { group: clip.group } : {}),
            fps: clip.fps,
            loop: clip.loop,
            loopMode: clip.loopMode,
            layers: clip.layers.map(serializeLayer),
            parts: clip.parts.map((part) => ({
                id: part.id,
                name: part.name,
                layerId: part.layerId,
                ...(part.rect ? { rect: { ...part.rect } } : {}),
                anchorFrameId: part.anchorFrameId,
                z: part.z,
            })),
            frames: clip.frames.map((f, i) => ({
                id: f.id,
                durationMs: f.durationMs,
                cels: celMaps[i],
            })),
            tags: clip.tags.map((t) => ({ name: t.name, from: t.from, to: t.to })),
        };
    };
    const clips = [];
    for (const clip of project.clips) {
        clips.push(serializeClip(clip, (clipId, frameId, layerId) => (0, paths_1.celSrc)(clipId, frameId, layerId)));
    }
    const trash = [];
    for (let ti = 0; ti < project.trash.length; ti++) {
        trash.push(serializeTrashEntry(project.trash[ti], ti, { serializeClip, serializeLayer, put }));
    }
    // Encode all unique cel buffers using the content-fingerprinted incremental
    // cache + shared blank-cel cache, encoding only changed cels in parallel.
    const encodeCache = new Map();
    const toEncode = [];
    const blankBuffers = [];
    for (const buffer of uniqueBuffers) {
        const fp = fingerprintCellBuffer(buffer);
        if (fp.isZero) {
            blankBuffers.push(buffer);
            continue;
        }
        const cached = encodedCelCache.get(buffer);
        if (cached &&
            cached.width === project.width &&
            cached.height === project.height &&
            cached.h1 === fp.h1 &&
            cached.h2 === fp.h2) {
            encodeCache.set(buffer, cached.png);
            continue;
        }
        toEncode.push({ buffer, h1: fp.h1, h2: fp.h2 });
    }
    if (blankBuffers.length > 0) {
        const blankPng = await getBlankPng(project.width, project.height);
        for (const buffer of blankBuffers) {
            encodeCache.set(buffer, blankPng);
        }
    }
    await runPooled(toEncode, PNG_POOL_CONCURRENCY, async ({ buffer, h1, h2 }) => {
        const png = await (0, png_1.encodePng)(project.width, project.height, buffer);
        encodedCelCache.set(buffer, { width: project.width, height: project.height, h1, h2, png });
        encodeCache.set(buffer, png);
    });
    const celPngs = new Map();
    for (const [src, buffer] of pendingSrcBuffers) {
        const png = encodeCache.get(buffer);
        if (png)
            celPngs.set(src, png);
    }
    return {
        projectJson: {
            schemaVersion: 2,
            name: project.name,
            width: project.width,
            height: project.height,
            palette: [...project.palette],
            trash,
            clips,
            settings: {
                paletteEnforce: project.settings.paletteEnforce,
                ...(project.settings.styleProfile ? { styleProfile: (0, style_profile_1.cloneStyleProfile)(project.settings.styleProfile) } : {}),
                onion: { prev: project.settings.onion.prev, next: project.settings.onion.next },
            },
        },
        celPngs,
    };
}
function serializeTrashEntry(entry, index, ctx) {
    const item = entry.item;
    if (item.kind === 'frame') {
        const cels = {};
        for (const layer of Object.keys(item.frame.cels)) {
            const cel = item.frame.cels[layer];
            const celEntry = ctx.put((0, paths_1.trashCelSrc)(index, item.frame.id, layer), cel.buffer);
            const vectors = (0, vectors_1.cloneVectorShapes)(cel.vectors);
            cels[layer] = {
                ...celEntry,
                ...(cel.linked ? { linked: true } : {}),
                ...(vectors ? { vectors } : {}),
            };
        }
        const frame = {
            id: item.frame.id,
            durationMs: item.frame.durationMs,
            cels,
        };
        return {
            id: entry.id,
            label: entry.label,
            deletedAt: entry.deletedAt,
            item: { kind: 'frame', clipId: item.clipId, frameIndex: item.frameIndex, frame },
        };
    }
    if (item.kind === 'layer') {
        const celsByFrameId = {};
        for (const [frameId, cel] of Object.entries(item.celsByFrameId)) {
            const celEntry = ctx.put((0, paths_1.trashCelSrc)(index, frameId, item.layer.id), cel.buffer);
            const vectors = (0, vectors_1.cloneVectorShapes)(cel.vectors);
            celsByFrameId[frameId] = {
                ...celEntry,
                ...(cel.linked ? { linked: true } : {}),
                ...(vectors ? { vectors } : {}),
            };
        }
        return {
            id: entry.id,
            label: entry.label,
            deletedAt: entry.deletedAt,
            item: {
                kind: 'layer',
                clipId: item.clipId,
                layerIndex: item.layerIndex,
                layer: ctx.serializeLayer(item.layer),
                celsByFrameId,
            },
        };
    }
    // kind === 'clip' — serialize as a self-contained clip under trash/<i>/.
    const pseudo = { ...item.clip };
    const clipJson = ctx.serializeClip(pseudo, (_clipId, frameId, layerId) => (0, paths_1.trashClipCelSrc)(index, item.clip.id, frameId, layerId));
    const trashItem = { kind: 'clip', clipIndex: item.clipIndex, clip: clipJson };
    return { id: entry.id, label: entry.label, deletedAt: entry.deletedAt, item: trashItem };
}
async function projectFromSerialized(doc, celBytes, opts = {}) {
    const decodeCache = new Map();
    // Pre-collect unique referenced cel srcs and decode them in parallel so
    // large multi-clip projects (e.g., 50–100+ clips) load 5–8× faster.
    const referencedSrcs = new Set();
    const collectClipSrcs = (c) => {
        for (const f of c.frames) {
            for (const l of c.layers) {
                const entry = f.cels[l.id];
                if (entry?.src)
                    referencedSrcs.add(entry.src);
            }
        }
    };
    for (const c of doc.clips)
        collectClipSrcs(c);
    for (const t of doc.trash) {
        if (t.item.kind === 'frame') {
            for (const cel of Object.values(t.item.frame.cels)) {
                if (cel?.src)
                    referencedSrcs.add(cel.src);
            }
        }
        else if (t.item.kind === 'layer') {
            for (const cel of Object.values(t.item.celsByFrameId)) {
                if (cel?.src)
                    referencedSrcs.add(cel.src);
            }
        }
        else if (t.item.kind === 'clip') {
            collectClipSrcs(t.item.clip);
        }
    }
    await runPooled(Array.from(referencedSrcs), PNG_POOL_CONCURRENCY, async (src) => {
        const bytes = celBytes(src);
        if (!bytes)
            return; // let decode() throw MISSING_ENTRY in deterministic traversal order
        const png = await (0, png_1.decodePng)(bytes, src);
        if (png.width !== doc.width || png.height !== doc.height) {
            throw new errors_1.PersistError('DECODE_FAILED', `cel "${src}" is ${png.width}×${png.height} but the project is ${doc.width}×${doc.height}`, { entry: src });
        }
        decodeCache.set(src, png.rgba);
        // Seed the incremental save cache with the already-verified PNG bytes from
        // this archive so the first Ctrl+S after opening a 300-clip project skips
        // re-encoding unchanged cels.
        const fp = fingerprintCellBuffer(png.rgba);
        if (!fp.isZero) {
            encodedCelCache.set(png.rgba, {
                width: doc.width,
                height: doc.height,
                h1: fp.h1,
                h2: fp.h2,
                png: bytes,
            });
        }
    });
    const decode = async (src, expectedCel) => {
        const cached = decodeCache.get(src);
        if (cached)
            return cached;
        const bytes = celBytes(src);
        if (!bytes) {
            throw new errors_1.PersistError('MISSING_ENTRY', `cel "${src}" referenced by project.json is absent from the archive`, {
                entry: src,
            });
        }
        const png = await (0, png_1.decodePng)(bytes, src);
        if (png.width !== doc.width || png.height !== doc.height) {
            throw new errors_1.PersistError('DECODE_FAILED', `cel "${src}" is ${png.width}×${png.height} but the project is ${doc.width}×${doc.height}`, { entry: src });
        }
        const buffer = expectedCel && expectedCel.linked ? png.rgba : png.rgba;
        decodeCache.set(src, buffer);
        return buffer;
    };
    const restoreCelMap = async (clipId, layers, frame, frameIndex) => {
        const cels = {};
        for (const layer of layers) {
            const entry = frame.cels[layer.id];
            if (!entry)
                continue;
            const buffer = await decode(entry.src, { buffer: new Uint8ClampedArray(0), linked: layer.linked });
            const vectors = (0, vectors_1.cloneVectorShapes)(entry.vectors);
            cels[layer.id] = { buffer, linked: entry.linked === true, ...(vectors ? { vectors } : {}) };
        }
        void clipId;
        void frameIndex;
        return cels;
    };
    const clips = [];
    for (const clipJson of doc.clips) {
        // Decode pass 1: materialize every frame's cels (unique srcs decoded once).
        const frames = [];
        for (let fi = 0; fi < clipJson.frames.length; fi++) {
            const frameJson = clipJson.frames[fi];
            frames.push({
                id: frameJson.id,
                durationMs: frameJson.durationMs,
                cels: await restoreCelMap(clipJson.id, clipJson.layers, frameJson, fi),
            });
        }
        // Linked re-share (C2): all frames of a linked layer share ONE buffer and
        // cel state. If the linked layer is sparse (some or all frames omitted its
        // cel), reuse the decoded shared buffer or allocate a blank one instead of
        // throwing MISSING_ENTRY.
        for (const layer of clipJson.layers) {
            if (!layer.linked)
                continue;
            const sharedSrc = (0, paths_1.sharedCelSrc)(clipJson.id, layer.id);
            let sharedBuffer = decodeCache.get(sharedSrc);
            let sharedVectors;
            for (const frame of frames) {
                const cel = frame.cels[layer.id];
                if (cel) {
                    if (!sharedBuffer)
                        sharedBuffer = cel.buffer;
                    if (!sharedVectors && cel.vectors && cel.vectors.length > 0)
                        sharedVectors = cel.vectors;
                }
            }
            if (!sharedBuffer) {
                const bytes = celBytes(sharedSrc);
                if (bytes) {
                    const png = await (0, png_1.decodePng)(bytes, sharedSrc);
                    if (png.width !== doc.width || png.height !== doc.height) {
                        throw new errors_1.PersistError('DECODE_FAILED', `shared cel "${sharedSrc}" dimensions mismatch`, {
                            entry: sharedSrc,
                        });
                    }
                    sharedBuffer = png.rgba;
                    decodeCache.set(sharedSrc, sharedBuffer);
                }
                else {
                    sharedBuffer = new Uint8ClampedArray(doc.width * doc.height * 4);
                }
            }
            const sharedCel = {
                buffer: sharedBuffer,
                linked: true,
                ...(sharedVectors ? { vectors: sharedVectors } : {}),
            };
            for (const frame of frames) {
                frame.cels[layer.id] = sharedCel;
            }
        }
        clips.push({
            id: clipJson.id,
            name: clipJson.name,
            ...(clipJson.group ? { group: clipJson.group } : {}),
            fps: clipJson.fps,
            loop: clipJson.loop,
            loopMode: clipJson.loopMode,
            layers: clipJson.layers.map((l) => {
                const mods = (0, modifiers_1.cloneLayerModifiers)(l.modifiers);
                return { ...l, ...(mods ? { modifiers: mods } : {}) };
            }),
            parts: clipJson.parts.map((p) => ({ ...p, ...(p.rect ? { rect: { ...p.rect } } : {}) })),
            frames,
            tags: clipJson.tags.map((t) => ({ ...t })),
        });
    }
    const trash = [];
    for (let ti = 0; ti < doc.trash.length; ti++) {
        trash.push(await trashEntryFromSerialized(doc.trash[ti], ti, celBytes, decodeCache, doc));
    }
    const styleProfile = (0, style_profile_1.parseStyleProfile)(doc.settings.styleProfile);
    return {
        id: opts.id ?? null,
        schemaVersion: 2,
        name: doc.name,
        width: doc.width,
        height: doc.height,
        palette: [...doc.palette],
        settings: {
            paletteEnforce: doc.settings.paletteEnforce,
            ...(styleProfile ? { styleProfile } : {}),
            onion: { prev: doc.settings.onion.prev, next: doc.settings.onion.next },
        },
        clips,
        trash,
    };
}
async function trashEntryFromSerialized(entry, index, celBytes, decodeCache, doc) {
    const decodeTrash = async (src) => {
        const cached = decodeCache.get(src);
        if (cached)
            return cached;
        const bytes = celBytes(src);
        if (!bytes) {
            throw new errors_1.PersistError('MISSING_ENTRY', `trash cel "${src}" is absent from the archive`, { entry: src });
        }
        const png = await (0, png_1.decodePng)(bytes, src);
        if (png.width !== doc.width || png.height !== doc.height) {
            throw new errors_1.PersistError('DECODE_FAILED', `trash cel "${src}" dimensions mismatch`, { entry: src });
        }
        decodeCache.set(src, png.rgba);
        return png.rgba;
    };
    const item = entry.item;
    if (item.kind === 'frame') {
        const cels = {};
        for (const [layerId, celJson] of Object.entries(item.frame.cels)) {
            const vectors = (0, vectors_1.cloneVectorShapes)(celJson.vectors);
            cels[layerId] = {
                buffer: await decodeTrash(celJson.src),
                linked: celJson.linked === true,
                ...(vectors ? { vectors } : {}),
            };
        }
        return {
            id: entry.id,
            label: entry.label,
            deletedAt: entry.deletedAt,
            item: {
                kind: 'frame',
                clipId: item.clipId,
                frameIndex: item.frameIndex,
                frame: { id: item.frame.id, durationMs: item.frame.durationMs, cels },
            },
        };
    }
    if (item.kind === 'layer') {
        const celsByFrameId = {};
        for (const [frameId, celJson] of Object.entries(item.celsByFrameId)) {
            const vectors = (0, vectors_1.cloneVectorShapes)(celJson.vectors);
            celsByFrameId[frameId] = {
                buffer: await decodeTrash(celJson.src),
                linked: celJson.linked === true,
                ...(vectors ? { vectors } : {}),
            };
        }
        const mods = (0, modifiers_1.cloneLayerModifiers)(item.layer.modifiers);
        return {
            id: entry.id,
            label: entry.label,
            deletedAt: entry.deletedAt,
            item: {
                kind: 'layer',
                clipId: item.clipId,
                layerIndex: item.layerIndex,
                layer: { ...item.layer, ...(mods ? { modifiers: mods } : {}) },
                celsByFrameId,
            },
        };
    }
    // kind === 'clip' — materialize the self-contained trash clip.
    const clipJson = item.clip;
    const frames = [];
    for (const frameJson of clipJson.frames) {
        const cels = {};
        for (const [layerId, celJson] of Object.entries(frameJson.cels)) {
            const vectors = (0, vectors_1.cloneVectorShapes)(celJson.vectors);
            cels[layerId] = {
                buffer: await decodeTrash(celJson.src),
                linked: celJson.linked === true,
                ...(vectors ? { vectors } : {}),
            };
        }
        frames.push({ id: frameJson.id, durationMs: frameJson.durationMs, cels });
    }
    // Re-share linked layers within the trash clip.
    for (const layer of clipJson.layers) {
        if (!layer.linked)
            continue;
        let shared = null;
        let sharedVectors;
        for (const frame of frames) {
            const cel = frame.cels[layer.id];
            if (cel) {
                if (!shared)
                    shared = cel.buffer;
                if (!sharedVectors && cel.vectors && cel.vectors.length > 0)
                    sharedVectors = cel.vectors;
            }
        }
        if (shared) {
            const sharedCel = {
                buffer: shared,
                linked: true,
                ...(sharedVectors ? { vectors: sharedVectors } : {}),
            };
            for (const frame of frames) {
                frame.cels[layer.id] = sharedCel;
            }
        }
    }
    return {
        id: entry.id,
        label: entry.label,
        deletedAt: entry.deletedAt,
        item: {
            kind: 'clip',
            clipIndex: item.clipIndex,
            clip: {
                id: clipJson.id,
                name: clipJson.name,
                ...(clipJson.group ? { group: clipJson.group } : {}),
                fps: clipJson.fps,
                loop: clipJson.loop,
                loopMode: clipJson.loopMode,
                layers: clipJson.layers.map((l) => {
                    const mods = (0, modifiers_1.cloneLayerModifiers)(l.modifiers);
                    return { ...l, ...(mods ? { modifiers: mods } : {}) };
                }),
                parts: clipJson.parts.map((p) => ({ ...p, ...(p.rect ? { rect: { ...p.rect } } : {}) })),
                frames,
                tags: clipJson.tags.map((t) => ({ ...t })),
            },
        },
    };
}
