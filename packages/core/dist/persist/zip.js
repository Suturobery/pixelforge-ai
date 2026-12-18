"use strict";
/**
 * Minimal ZIP container reader/writer for `.pixelforgeproj` (v3.1 §6).
 *
 * Writer: STORE method only (cel PNGs are already deflate-compressed; nested
 * compression buys ~nothing and costs determinism). Deterministic entry order
 * = the order given by the caller. Fixed DOS timestamp keeps archives
 * byte-reproducible for golden tests (real mtimes live in manifest.json).
 *
 * Reader: STORE + DEFLATE (third-party tools may compress entries), strict
 * signature/length/CRC checks, duplicate-name rejection, and unsafe-path
 * rejection (traversal guard per §9.4 security tests).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.refToBytes = exports.bytesToRef = void 0;
exports.assertSafeEntryName = assertSafeEntryName;
exports.zipWrite = zipWrite;
exports.zipRead = zipRead;
exports.zipVerify = zipVerify;
const crc32_1 = require("./crc32");
const base64_1 = require("./base64");
const errors_1 = require("./errors");
const LFH_SIG = 0x04034b50;
const CDH_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_END = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EXTRA_ID = 0x0001;
const COUNT_LIMIT = 0xffff;
const SIZE32_LIMIT = 0xffffffff;
const UTF8_FLAG = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
/** Cache CRC-32 for immutable entry byte buffers (e.g. cached cel PNGs). */
const entryCrcCache = new WeakMap();
function crc32Cached(data) {
    const hit = entryCrcCache.get(data);
    if (hit !== undefined)
        return hit;
    const val = (0, crc32_1.crc32)(data);
    entryCrcCache.set(data, val);
    return val;
}
// ---------------------------------------------------------------------------
// safety
// ---------------------------------------------------------------------------
/** Reject absolute paths, `..` segments, backslashes, and drive letters. */
function assertSafeEntryName(name) {
    if (name.length === 0)
        throw new errors_1.PersistError('UNSAFE_PATH', 'empty entry name');
    if (name.includes('\\'))
        throw new errors_1.PersistError('UNSAFE_PATH', `backslash in entry name "${name}"`);
    if (name.startsWith('/'))
        throw new errors_1.PersistError('UNSAFE_PATH', `absolute entry name "${name}"`);
    if (/^[a-zA-Z]:/.test(name))
        throw new errors_1.PersistError('UNSAFE_PATH', `drive-prefixed entry name "${name}"`);
    for (const seg of name.split('/')) {
        if (seg === '..')
            throw new errors_1.PersistError('UNSAFE_PATH', `".." segment in entry name "${name}"`);
    }
}
// ---------------------------------------------------------------------------
// writer
// ---------------------------------------------------------------------------
function zipWrite(entries) {
    const enc = new TextEncoder();
    const seen = new Set();
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
        assertSafeEntryName(entry.name);
        if (seen.has(entry.name)) {
            throw new errors_1.PersistError('DUPLICATE_ENTRY', entry.name);
        }
        seen.add(entry.name);
        const nameBytes = enc.encode(entry.name);
        if (nameBytes.length > 0xffff)
            throw new errors_1.PersistError('ENCODE_FAILED', 'ZIP entry name too long');
        const crc = crc32Cached(entry.data);
        const size = entry.data.length;
        const lfh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lfh.buffer);
        lv.setUint32(0, LFH_SIG, true);
        lv.setUint16(4, 20, true); // version needed
        lv.setUint16(6, UTF8_FLAG, true);
        lv.setUint16(8, METHOD_STORE, true);
        lv.setUint16(10, 0, true); // time
        lv.setUint16(12, 0x21, true); // date (1980-01-01, fixed for determinism)
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true); // compressed
        lv.setUint32(22, size, true); // uncompressed
        lv.setUint16(26, nameBytes.length, true);
        lfh.set(nameBytes, 30);
        locals.push(lfh, entry.data);
        const cdh = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cdh.buffer);
        cv.setUint32(0, CDH_SIG, true);
        cv.setUint16(4, 20, true); // version made by
        cv.setUint16(6, 20, true); // version needed
        cv.setUint16(8, UTF8_FLAG, true);
        cv.setUint16(10, METHOD_STORE, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0x21, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        cdh.set(nameBytes, 46);
        centrals.push(cdh);
        offset += lfh.length + size;
    }
    const centralSize = centrals.reduce((n, c) => n + c.length, 0);
    // Many tiny cels can exhaust the entry count well before the 32-bit byte offsets.
    if (offset + centralSize >= SIZE32_LIMIT)
        throw new errors_1.PersistError('ENCODE_FAILED', 'ZIP exceeds 32-bit offsets');
    const large = entries.length >= COUNT_LIMIT;
    const footer = new Uint8Array(large ? 56 + 20 + 22 : 22);
    if (large) {
        const zip64 = new DataView(footer.buffer);
        zip64.setUint32(0, ZIP64_END, true);
        zip64.setBigUint64(4, BigInt(44), true);
        zip64.setUint16(12, 45, true);
        zip64.setUint16(14, 45, true);
        zip64.setBigUint64(24, BigInt(entries.length), true);
        zip64.setBigUint64(32, BigInt(entries.length), true);
        zip64.setBigUint64(40, BigInt(centralSize), true);
        zip64.setBigUint64(48, BigInt(offset), true);
        zip64.setUint32(56, ZIP64_LOCATOR, true);
        zip64.setBigUint64(64, BigInt(offset + centralSize), true);
        zip64.setUint32(72, 1, true);
    }
    const ev = new DataView(footer.buffer, footer.length - 22);
    ev.setUint32(0, EOCD_SIG, true);
    ev.setUint16(8, Math.min(entries.length, COUNT_LIMIT), true);
    ev.setUint16(10, Math.min(entries.length, COUNT_LIMIT), true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true); // central dir offset
    const total = offset + centralSize + footer.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const part of locals) {
        out.set(part, off);
        off += part.length;
    }
    for (const part of centrals) {
        out.set(part, off);
        off += part.length;
    }
    out.set(footer, off);
    return out;
}
function parseDirectory(bytes, view) {
    if (bytes.length < 22) {
        throw new errors_1.PersistError('BAD_ZIP', `file too small (${bytes.length} bytes)`);
    }
    // Locate the EOCD (scan back over a possible comment).
    let eocd = -1;
    const minEocd = bytes.length - 22;
    const scanFloor = Math.max(0, minEocd - 65535);
    for (let i = bytes.length - 22; i >= scanFloor; i--) {
        if (view.getUint32(i, true) === EOCD_SIG && i + 22 + view.getUint16(i + 20, true) === bytes.length) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) {
        throw new errors_1.PersistError('BAD_ZIP', 'end-of-central-directory signature not found');
    }
    const count16 = view.getUint16(eocd + 10, true);
    if (view.getUint32(eocd + 4, true) !== 0 || view.getUint16(eocd + 8, true) !== count16) {
        throw new errors_1.PersistError('BAD_ZIP', 'inconsistent or multi-disk ZIP directory');
    }
    let centralSize = view.getUint32(eocd + 12, true);
    let centralOff = view.getUint32(eocd + 16, true);
    let centralEnd = eocd;
    let count64;
    const locator = eocd - 20;
    if (locator >= 0 && centralOff + centralSize !== eocd && view.getUint32(locator, true) === ZIP64_LOCATOR) {
        const end = Number(view.getBigUint64(locator + 8, true));
        if (!Number.isSafeInteger(end) ||
            end < 0 ||
            view.getUint32(locator + 4, true) !== 0 ||
            view.getUint32(locator + 16, true) !== 1 ||
            end + 56 > locator ||
            view.getUint32(end, true) !== ZIP64_END ||
            Number(view.getBigUint64(end + 4, true)) !== locator - end - 12 ||
            view.getBigUint64(end + 16, true) !== BigInt(0)) {
            throw new errors_1.PersistError('BAD_ZIP', 'invalid ZIP64 directory');
        }
        count64 = Number(view.getBigUint64(end + 32, true));
        const size = Number(view.getBigUint64(end + 40, true));
        const offset = Number(view.getBigUint64(end + 48, true));
        if (!Number.isSafeInteger(count64) ||
            !Number.isSafeInteger(size) ||
            !Number.isSafeInteger(offset) ||
            count64 < 0 ||
            size < 0 ||
            offset < 0 ||
            Number(view.getBigUint64(end + 24, true)) !== count64 ||
            (count16 !== COUNT_LIMIT && count16 !== count64) ||
            (centralSize !== SIZE32_LIMIT && centralSize !== size) ||
            (centralOff !== SIZE32_LIMIT && centralOff !== offset)) {
            throw new errors_1.PersistError('BAD_ZIP', 'inconsistent ZIP64 directory');
        }
        centralOff = offset;
        centralSize = size;
        centralEnd = end;
    }
    if (centralOff < 0 || centralSize < 0 || centralOff + centralSize !== centralEnd) {
        throw new errors_1.PersistError('BAD_ZIP', 'invalid central directory bounds');
    }
    return { centralOff, centralEnd, count16, count64 };
}
/** Resolve 64-bit entry sizes/offset from a ZIP64 Extended Information extra field (APPNOTE 4.5.3). */
function resolveZip64Extra(view, extraStart, extraLen, uncompSize, compSize, localOff, name) {
    const needUncomp = uncompSize === SIZE32_LIMIT;
    const needComp = compSize === SIZE32_LIMIT;
    const needOff = localOff === SIZE32_LIMIT;
    if (!needUncomp && !needComp && !needOff) {
        return { uncompSize, compSize, localOff };
    }
    let pos = extraStart;
    const limit = extraStart + extraLen;
    while (pos + 4 <= limit) {
        const headerId = view.getUint16(pos, true);
        const dataSize = view.getUint16(pos + 2, true);
        pos += 4;
        if (pos + dataSize > limit)
            break;
        if (headerId === ZIP64_EXTRA_ID) {
            let f = pos;
            const end = pos + dataSize;
            const readU64 = () => {
                if (f + 8 > end)
                    throw new errors_1.PersistError('BAD_ZIP', `truncated ZIP64 extra field for "${name}"`);
                const v = Number(view.getBigUint64(f, true));
                f += 8;
                if (!Number.isSafeInteger(v) || v < 0) {
                    throw new errors_1.PersistError('BAD_ZIP', `out-of-range ZIP64 value for "${name}"`);
                }
                return v;
            };
            return {
                uncompSize: needUncomp ? readU64() : uncompSize,
                compSize: needComp ? readU64() : compSize,
                localOff: needOff ? readU64() : localOff,
            };
        }
        pos += dataSize;
    }
    throw new errors_1.PersistError('BAD_ZIP', `missing ZIP64 extra field for "${name}"`);
}
async function zipRead(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const { centralOff, centralEnd, count16, count64 } = parseDirectory(bytes, view);
    const dec = new TextDecoder();
    const names = [];
    const map = new Map();
    const seen = new Set();
    let p = centralOff;
    // Older PixelForge saves wrapped the count at 65536 but kept the full directory.
    while (p < centralEnd) {
        if (p + 46 > centralEnd || view.getUint32(p, true) !== CDH_SIG) {
            throw new errors_1.PersistError('BAD_ZIP', `central directory entry ${names.length} corrupt`);
        }
        const method = view.getUint16(p + 10, true);
        const crc = view.getUint32(p + 16, true);
        const rawCompSize = view.getUint32(p + 20, true);
        const rawUncompSize = view.getUint32(p + 24, true);
        const nameLen = view.getUint16(p + 28, true);
        const extraLen = view.getUint16(p + 30, true);
        const commentLen = view.getUint16(p + 32, true);
        const rawLocalOff = view.getUint32(p + 42, true);
        if (p + 46 + nameLen + extraLen + commentLen > centralEnd) {
            throw new errors_1.PersistError('BAD_ZIP', 'truncated central directory entry');
        }
        const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
        const resolved = resolveZip64Extra(view, p + 46 + nameLen, extraLen, rawUncompSize, rawCompSize, rawLocalOff, name);
        p += 46 + nameLen + extraLen + commentLen;
        assertSafeEntryName(name);
        if (seen.has(name)) {
            throw new errors_1.PersistError('DUPLICATE_ENTRY', name);
        }
        seen.add(name);
        if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
            throw new errors_1.PersistError('BAD_ZIP', `entry "${name}" uses unsupported method ${method}`);
        }
        // Local header: verify consistency, then take the payload.
        const { localOff, compSize, uncompSize } = resolved;
        if (localOff + 30 > centralOff || view.getUint32(localOff, true) !== LFH_SIG) {
            throw new errors_1.PersistError('BAD_ZIP', `local header for "${name}" corrupt`);
        }
        const lfNameLen = view.getUint16(localOff + 26, true);
        const lfExtraLen = view.getUint16(localOff + 28, true);
        const dataStart = localOff + 30 + lfNameLen + lfExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > centralOff) {
            throw new errors_1.PersistError('BAD_ZIP', `entry "${name}" data truncated`);
        }
        const raw = bytes.subarray(dataStart, dataEnd);
        let data;
        if (method === METHOD_STORE) {
            data = raw.slice();
        }
        else {
            data = await inflateRaw(raw, name);
        }
        if (data.length !== uncompSize) {
            throw new errors_1.PersistError('BAD_ZIP', `entry "${name}" size mismatch (${data.length} != ${uncompSize})`);
        }
        const actualCrc = (0, crc32_1.crc32)(data);
        if (actualCrc !== crc) {
            throw new errors_1.PersistError('BAD_CHECKSUM', `ZIP CRC mismatch for "${name}"`, { entry: name });
        }
        names.push(name);
        map.set(name, data);
    }
    if (count64 === undefined ? (names.length & COUNT_LIMIT) !== count16 : names.length !== count64) {
        throw new errors_1.PersistError('BAD_ZIP', 'central directory entry count mismatch');
    }
    return {
        names,
        get: (name) => map.get(name),
        has: (name) => map.has(name),
        recoveredOverflow: count64 === undefined && names.length > COUNT_LIMIT,
    };
}
/**
 * Synchronous zero-copy integrity verification for freshly written STORE ZIP archives.
 * Validates EOCD/ZIP64 headers, central directory count, local headers, CRCs, and that
 * every expected entry name is reachable — catching overflow or truncation before rename.
 */
function zipVerify(bytes, expectedNames) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const { centralOff, centralEnd, count16, count64 } = parseDirectory(bytes, view);
    const dec = new TextDecoder();
    const seen = new Set();
    let p = centralOff;
    let count = 0;
    while (p < centralEnd) {
        if (p + 46 > centralEnd || view.getUint32(p, true) !== CDH_SIG) {
            throw new errors_1.PersistError('BAD_ZIP', `central directory entry ${count} corrupt`);
        }
        const method = view.getUint16(p + 10, true);
        const crc = view.getUint32(p + 16, true);
        const rawCompSize = view.getUint32(p + 20, true);
        const rawUncompSize = view.getUint32(p + 24, true);
        const nameLen = view.getUint16(p + 28, true);
        const extraLen = view.getUint16(p + 30, true);
        const commentLen = view.getUint16(p + 32, true);
        const rawLocalOff = view.getUint32(p + 42, true);
        if (p + 46 + nameLen + extraLen + commentLen > centralEnd) {
            throw new errors_1.PersistError('BAD_ZIP', 'truncated central directory entry');
        }
        const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
        const { localOff, compSize, uncompSize } = resolveZip64Extra(view, p + 46 + nameLen, extraLen, rawUncompSize, rawCompSize, rawLocalOff, name);
        p += 46 + nameLen + extraLen + commentLen;
        assertSafeEntryName(name);
        if (seen.has(name)) {
            throw new errors_1.PersistError('DUPLICATE_ENTRY', name);
        }
        seen.add(name);
        if (method !== METHOD_STORE) {
            throw new errors_1.PersistError('BAD_ZIP', `entry "${name}" uses unsupported method ${method} for verification`);
        }
        if (localOff + 30 > centralOff || view.getUint32(localOff, true) !== LFH_SIG) {
            throw new errors_1.PersistError('BAD_ZIP', `local header for "${name}" corrupt`);
        }
        const lfNameLen = view.getUint16(localOff + 26, true);
        const lfExtraLen = view.getUint16(localOff + 28, true);
        const dataStart = localOff + 30 + lfNameLen + lfExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > centralOff || compSize !== uncompSize) {
            throw new errors_1.PersistError('BAD_ZIP', `entry "${name}" data truncated or size mismatch`);
        }
        if ((0, crc32_1.crc32)(bytes.subarray(dataStart, dataEnd)) !== crc) {
            throw new errors_1.PersistError('BAD_CHECKSUM', `ZIP CRC mismatch for "${name}"`, { entry: name });
        }
        count++;
    }
    // Newly written archives with >= 65,535 entries MUST carry a valid ZIP64 directory (never a wrapped 16-bit count).
    if (count >= COUNT_LIMIT && count64 === undefined) {
        throw new errors_1.PersistError('BAD_ZIP', `archive with ${count} entries is missing required ZIP64 directory`);
    }
    if (count64 === undefined ? count !== count16 : count !== count64) {
        throw new errors_1.PersistError('BAD_ZIP', 'central directory entry count mismatch');
    }
    if (expectedNames !== undefined) {
        let expectedCount = 0;
        for (const name of expectedNames) {
            expectedCount++;
            if (!seen.has(name)) {
                throw new errors_1.PersistError('MISSING_ENTRY', `verified archive is missing expected entry "${name}"`, { entry: name });
            }
        }
        if (expectedCount !== count) {
            throw new errors_1.PersistError('BAD_ZIP', `verified archive entry count (${count}) != expected (${expectedCount})`);
        }
    }
    return { entryCount: count, isZip64: count64 !== undefined };
}
async function inflateRaw(data, entry) {
    if (typeof DecompressionStream !== 'function') {
        throw new errors_1.PersistError('BAD_ZIP', 'DecompressionStream is unavailable in this runtime', { entry });
    }
    try {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        const copy = new Uint8Array(new ArrayBuffer(data.length));
        copy.set(data);
        void writer.write(copy).catch(() => { });
        void writer.close().catch(() => { });
        const buf = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(buf);
    }
    catch (err) {
        throw new errors_1.PersistError('BAD_ZIP', `deflate stream for "${entry}" is corrupt`, { entry, cause: err });
    }
}
// ---------------------------------------------------------------------------
// binary helpers shared with the journal codec
// ---------------------------------------------------------------------------
/** Encode arbitrary bytes as a reference string for JSON transport (base64). */
exports.bytesToRef = base64_1.base64Encode;
/** Decode a base64 reference produced by bytesToRef. */
exports.refToBytes = base64_1.base64Decode;
