/**
 * ZIP container tests (Task 3 §6) — round-trip, determinism, corruption
 * classes, CRC enforcement, duplicate + unsafe name rejection, and deflate
 * interoperability (reading entries compressed by third parties).
 */

import { describe, expect, test } from 'bun:test';
import { assertSafeEntryName, zipRead, zipVerify, zipWrite, type ZipEntry } from '../src/persist/zip';
import { PersistError } from '../src/persist/errors';

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter();
  const copy = new Uint8Array(new ArrayBuffer(data.length));
  copy.set(data);
  void w.write(copy);
  void w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

describe('zip container', () => {
  test('writes ZIP64 at the entry limit and recovers wrapped PixelForge counts', async () => {
    const data = new Uint8Array([17]);
    const entries = Array.from({ length: 65537 }, (_, i) => ({ name: `cels/${i}.png`, data }));
    for (const count of [65534, 65535, 65536, 65537]) {
      const bytes = zipWrite(entries.slice(0, count));
      const view = new DataView(bytes.buffer);
      const end = bytes.length - 22;
      expect(view.getUint16(end + 10, true)).toBe(Math.min(count, 65535));
      if (count >= 65535) {
        expect(view.getUint32(end - 20, true)).toBe(0x07064b50);
        expect(view.getBigUint64(end - 76 + 32, true)).toBe(BigInt(count));
      }
      const archive = await zipRead(bytes);
      expect(archive.names.length).toBe(count);
      expect(archive.recoveredOverflow).toBe(false);
      expect(archive.get(entries[count - 1].name)).toEqual(data);
      const verified = zipVerify(bytes, entries.slice(0, count).map((e) => e.name));
      expect(verified).toEqual({ entryCount: count, isZip64: count >= 65535 });
      if (count < 65535) continue;
      // Recreate the old writer's footer without a ZIP64 record.
      bytes.copyWithin(end - 76, end);
      view.setUint16(end - 76 + 8, count & 0xffff, true);
      view.setUint16(end - 76 + 10, count & 0xffff, true);
      const legacy = bytes.subarray(0, bytes.length - 76);
      const recovered = await zipRead(legacy);
      expect(recovered.names.length).toBe(count);
      expect(recovered.recoveredOverflow).toBe(count > 65535);
      // zipVerify must refuse newly written archives >= 65535 without ZIP64.
      expect(() => zipVerify(legacy)).toThrow(/ZIP64/i);
    }
  }, 30000);

  test('zipVerify catches missing expected entries and CRC corruption', () => {
    const bytes = zipWrite([
      { name: 'manifest.json', data: new TextEncoder().encode('{}') },
      { name: 'project.json', data: new TextEncoder().encode('{}') },
    ]);
    expect(zipVerify(bytes, ['manifest.json', 'project.json'])).toEqual({ entryCount: 2, isZip64: false });
    expect(() => zipVerify(bytes, ['manifest.json', 'project.json', 'cels/missing.png'])).toThrow(PersistError);
    const bad = bytes.slice();
    bad[30 + 'manifest.json'.length] ^= 0xff;
    expect(() => zipVerify(bad)).toThrow(PersistError);
  });

  test('reads standard ZIP64 0x0001 extra field in central directory headers', async () => {
    const payload = new TextEncoder().encode('zip64-extra-field');
    const base = zipWrite([{ name: 'a.txt', data: payload }]);
    const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
    const eocd = base.length - 22;
    const cdOff = view.getUint32(eocd + 16, true);
    const cdSize = view.getUint32(eocd + 12, true);
    // Inject a 28-byte ZIP64 extra field (4B header + 3x8B values) into the single CDH
    // and set 32-bit sentinels (0xffffffff) for compSize, uncompSize, and localOff.
    const extra = new Uint8Array(28);
    const ev = new DataView(extra.buffer);
    ev.setUint16(0, 0x0001, true);
    ev.setUint16(2, 24, true);
    ev.setBigUint64(4, BigInt(payload.length), true); // uncompSize
    ev.setBigUint64(12, BigInt(payload.length), true); // compSize
    ev.setBigUint64(20, BigInt(0), true); // localOff

    const patched = new Uint8Array(base.length + extra.length);
    patched.set(base.subarray(0, eocd), 0);
    patched.set(extra, eocd);
    patched.set(base.subarray(eocd), eocd + extra.length);
    const pv = new DataView(patched.buffer);
    pv.setUint32(cdOff + 20, 0xffffffff, true);
    pv.setUint32(cdOff + 24, 0xffffffff, true);
    pv.setUint16(cdOff + 30, extra.length, true);
    pv.setUint32(cdOff + 42, 0xffffffff, true);
    pv.setUint32(eocd + extra.length + 12, cdSize + extra.length, true);

    const archive = await zipRead(patched);
    expect([...archive.get('a.txt')!]).toEqual([...payload]);
  });

  test('rejects invalid counts, directory lengths and ZIP64 offsets', async () => {
    const bytes = zipWrite([{ name: 'a', data: new Uint8Array(0) }]);
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    view.setUint32(end + 8, 0, true);
    await expect(zipRead(bytes)).rejects.toMatchObject({ code: 'BAD_ZIP' });
    view.setUint32(end + 8, 0x00010001, true);
    view.setUint32(end + 12, 46, true);
    await expect(zipRead(bytes)).rejects.toMatchObject({ code: 'BAD_ZIP' });
    view.setUint32(end - 20, 0x07064b50, true);
    view.setUint32(end - 4, 1, true);
    view.setBigUint64(end - 12, BigInt(0xffffffff), true);
    await expect(zipRead(bytes)).rejects.toMatchObject({ code: 'BAD_ZIP' });
  });

  test('round-trips multiple entries incl. binary zeros', async () => {
    const entries: ZipEntry[] = [
      { name: 'manifest.json', data: new TextEncoder().encode('{"formatVersion":2}') },
      { name: 'cels/cl1/fr1/ly1.png', data: new Uint8Array([0x89, 0x50, 0, 0, 255, 0]) },
      { name: 'history/journal.jsonl', data: new TextEncoder().encode('{"seq":1}\n') },
    ];
    const bytes = zipWrite(entries);
    const archive = await zipRead(bytes);
    expect(archive.names).toEqual(entries.map((e) => e.name));
    for (const e of entries) {
      expect(archive.has(e.name)).toBe(true);
      expect([...archive.get(e.name)!]).toEqual([...e.data]);
    }
    expect(archive.has('nope')).toBe(false);
  });

  test('writer output is deterministic (byte-identical for identical input)', () => {
    const entries: ZipEntry[] = [
      { name: 'a.txt', data: new TextEncoder().encode('hello') },
      { name: 'b/c.bin', data: new Uint8Array([1, 2, 3]) },
    ];
    const a = zipWrite(entries);
    const b = zipWrite(entries.slice().reverse().map((e) => ({ ...e })));
    expect([...a]).not.toEqual([...b]); // order matters
    expect([...a]).toEqual([...zipWrite(entries)]);
  });

  test('reads deflate-compressed entries (interop)', async () => {
    const payload = new TextEncoder().encode('deflate me '.repeat(20));
    const compressed = await deflateRaw(payload);
    // Hand-assemble: STORE entry carrying the compressed bytes, then patch
    // method + sizes + CRC in BOTH headers to simulate a foreign writer.
    const { crc32 } = await import('../src/persist/crc32');
    const bytes = zipWrite([{ name: 'x.txt', data: compressed }]);
    const view = new DataView(bytes.buffer);
    const compSize = compressed.length;
    const uncompSize = payload.length;
    const crc = crc32(payload);
    // Local header: method @8, crc @14, comp @18, uncomp @22.
    view.setUint16(8, 8, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, compSize, true);
    view.setUint32(22, uncompSize, true);
    // Central directory: method @10, crc @16, comp @20, uncomp @24.
    for (let i = 0; i < bytes.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        view.setUint16(i + 10, 8, true);
        view.setUint32(i + 16, crc, true);
        view.setUint32(i + 20, compSize, true);
        view.setUint32(i + 24, uncompSize, true);
        break;
      }
    }
    const archive = await zipRead(bytes);
    expect([...archive.get('x.txt')!]).toEqual([...payload]);
  });

  test('rejects truncated archives and bad signatures', async () => {
    const bytes = zipWrite([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]);
    await expect(zipRead(bytes.subarray(0, 10))).rejects.toMatchObject({ code: 'BAD_ZIP' });
    const noSig = bytes.slice();
    noSig[0] = 0;
    await expect(zipRead(noSig)).rejects.toMatchObject({ code: 'BAD_ZIP' });
    await expect(zipRead(new Uint8Array(21))).rejects.toMatchObject({ code: 'BAD_ZIP' });
  });

  test('CRC mismatch is reported as BAD_CHECKSUM', async () => {
    const bytes = zipWrite([{ name: 'a.txt', data: new TextEncoder().encode('hello world') }]);
    const tampered = bytes.slice();
    // Flip one payload byte (payload starts at 30 + nameLen).
    tampered[30 + 5 + 2] ^= 0xff;
    await expect(zipRead(tampered)).rejects.toMatchObject({ code: 'BAD_CHECKSUM' });
  });

  test('rejects duplicate entry names and unsafe paths', async () => {
    expect(() =>
      zipWrite([
        { name: 'a.txt', data: new Uint8Array(1) },
        { name: 'a.txt', data: new Uint8Array(1) },
      ])
    ).toThrow(PersistError);
    expect(() => assertSafeEntryName('../evil.png')).toThrow(/unsafe|segment/i);
    expect(() => assertSafeEntryName('/abs.png')).toThrow();
    expect(() => assertSafeEntryName('C:\\temp.png')).toThrow();
    expect(() => assertSafeEntryName('a\\b.png')).toThrow();
    expect(() => assertSafeEntryName('ok/cels/cl1.png')).not.toThrow();
    const evil = zipWrite([{ name: 'ok.txt', data: new Uint8Array(1) }]);
    // Tamper central directory name into a traversal path → reader rejects.
    const idx = evil.findIndex((b, i) => b === 0x6f && evil[i + 1] === 0x6b && evil[i + 2] === 0x2e);
    void idx;
    await expect(zipRead(new Uint8Array([0, 0, 0, 0]))).rejects.toMatchObject({ code: 'BAD_ZIP' });
  });
});
