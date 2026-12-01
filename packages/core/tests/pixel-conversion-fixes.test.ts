import { describe, expect, test } from 'bun:test';
import {
  CommandBus,
  DEFAULT_NORMALIZE2_OPTIONS,
  composeLevelMockup,
  createProject,
  decodePng,
  detectOpaqueBorderColor,
  dominantColorDownscale,
  drawEllipsePixels,
  extractTilesetGrid,
  normalizeV2,
  patchLevelMockupCell,
  replaceCelBuffer,
  scaleRegionInPlace,
  crc32,
} from '../src/index';

/** Helper: build a minimal valid PNG with custom IHDR, optional PLTE/tRNS, and raw IDAT scanlines. */
async function buildCustomPng(opts: {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  plte?: Uint8Array;
  trns?: Uint8Array;
  scanlines: Uint8Array;
}): Promise<Uint8Array> {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, opts.width, false);
  idv.setUint32(4, opts.height, false);
  ihdr[8] = opts.bitDepth;
  ihdr[9] = opts.colorType;

  // Compress scanlines using Web CompressionStream('deflate')
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  writer.write(new Uint8Array(opts.scanlines));
  writer.close();
  const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());

  const parts: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
  ];
  if (opts.plte) parts.push(chunk('PLTE', opts.plte));
  if (opts.trns) parts.push(chunk('tRNS', opts.trns));
  parts.push(chunk('IDAT', compressed));
  parts.push(chunk('IEND', new Uint8Array(0)));

  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

describe('pixel conversion & geometry reliability fixes', () => {
  test('transparent-background PNG preserves 1px black outlines when removeBg & outlineCleanup are enabled', () => {
    // 16×16 transparent canvas with a centered 8×8 red square outlined in pure black #000000
    const w = 16;
    const h = 16;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        const i = (y * w + x) * 4;
        const border = x === 4 || x === 11 || y === 4 || y === 11;
        src[i] = border ? 0 : 220;
        src[i + 1] = border ? 0 : 40;
        src[i + 2] = border ? 0 : 40;
        src[i + 3] = 255;
      }
    }

    expect(detectOpaqueBorderColor(src, w, h)).toBeNull();

    const res = normalizeV2(src, w, h, {
      ...DEFAULT_NORMALIZE2_OPTIONS,
      targetW: 16,
      targetH: 16,
      removeBg: true,
      outlineCleanup: true,
      paletteMode: 'off',
      paddingPct: 0,
    });

    expect(res.stats.bgColor).toBe('transparent');
    expect(res.stats.fringeRemoved).toBe(0);
    // Count pure black outline pixels — they MUST survive intact!
    let blackPx = 0;
    for (let i = 0; i < res.buffer.length; i += 4) {
      if (res.buffer[i + 3] === 255 && res.buffer[i] === 0 && res.buffer[i + 1] === 0 && res.buffer[i + 2] === 0) {
        blackPx++;
      }
    }
    expect(blackPx).toBeGreaterThanOrEqual(28);
  });

  test('slightly oversized faux-pixel grid sprite (34×34 on 32×32) fills canvas centered instead of halving to 17×17', () => {
    // 34×34 logical sprite upscaled 4× to 136×136 faux-pixel art on white bg
    const trueW = 34;
    const trueH = 34;
    const block = 4;
    const margin = 8;
    const sw = trueW * block + margin * 2;
    const sh = trueH * block + margin * 2;
    const src = new Uint8ClampedArray(sw * sh * 4);
    // Fill white bg
    for (let i = 0; i < src.length; i += 4) {
      src[i] = 255;
      src[i + 1] = 255;
      src[i + 2] = 255;
      src[i + 3] = 255;
    }
    // Paint patterned 34×34 sprite in 4×4 blocks
    for (let ly = 0; ly < trueH; ly++) {
      for (let lx = 0; lx < trueW; lx++) {
        const isEdge = lx === 0 || ly === 0 || lx === trueW - 1 || ly === trueH - 1;
        const r = isEdge ? 20 : ((lx * 37) % 180) + 40;
        const g = isEdge ? 20 : ((ly * 53) % 180) + 40;
        const b = isEdge ? 40 : 190;
        for (let py = 0; py < block; py++) {
          for (let px = 0; px < block; px++) {
            const x = margin + lx * block + px;
            const y = margin + ly * block + py;
            const i = (y * sw + x) * 4;
            src[i] = r;
            src[i + 1] = g;
            src[i + 2] = b;
            src[i + 3] = 255;
          }
        }
      }
    }

    const res = normalizeV2(src, sw, sh, {
      ...DEFAULT_NORMALIZE2_OPTIONS,
      targetW: 32,
      targetH: 32,
      removeBg: true,
      paletteMode: 'off',
      outlineCleanup: false,
      paddingPct: 0,
    });

    // Measure opaque bounding box in output: must be ~32×32 (NOT halved to 17×17!)
    let minX = 32, minY = 32, maxX = -1, maxY = -1;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        if (res.buffer[(y * 32 + x) * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    const outW = maxX - minX + 1;
    const outH = maxY - minY + 1;
    expect(outW).toBeGreaterThanOrEqual(28);
    expect(outH).toBeGreaterThanOrEqual(28);
  });

  test('dominantColorDownscale does not bloat silhouettes on large blocks with 1 corner pixel', () => {
    // 16×16 → 2×2 (8×8 = 64px blocks): only top-left corner pixel is opaque
    const src = new Uint8ClampedArray(16 * 16 * 4);
    src[0] = 255;
    src[1] = 0;
    src[2] = 0;
    src[3] = 255;
    const out = dominantColorDownscale(src, 16, 16, 2, 2);
    // 1 pixel out of 64 (< 1/3 coverage) must stay transparent instead of bloating
    expect(out[3]).toBe(0);
  });

  test('decodePng supports 4-bit indexed palette PNGs and RGB tRNS transparency', async () => {
    // 1) 4-bit indexed 4×2 PNG with palette [red, blue] + tRNS [255, 0]
    const plte = new Uint8Array([255, 0, 0, 0, 0, 255]);
    const trnsIdx = new Uint8Array([255, 0]);
    // 4px/row @ 4bpp = 2 bytes/row; filter=0 + [0x01, 0x10] = [0,1,1,0]
    const scan4 = new Uint8Array([0, 0x01, 0x10, 0, 0x10, 0x01]);
    const png4 = await buildCustomPng({
      width: 4,
      height: 2,
      bitDepth: 4,
      colorType: 3,
      plte,
      trns: trnsIdx,
      scanlines: scan4,
    });
    const dec4 = await decodePng(png4);
    expect(dec4.width).toBe(4);
    expect(dec4.height).toBe(2);
    // (0,0)=idx0 opaque red; (1,0)=idx1 transparent blue
    expect([...dec4.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...dec4.rgba.slice(4, 8)]).toEqual([0, 0, 255, 0]);

    // 2) RGB colorType=2 with tRNS keying magenta (255,0,255) transparent
    const trnsRgb = new Uint8Array([0, 255, 0, 0, 0, 255]);
    const scanRgb = new Uint8Array([
      0,
      255, 0, 255, // transparent key
      10, 200, 30, // opaque green
    ]);
    const pngRgb = await buildCustomPng({
      width: 2,
      height: 1,
      bitDepth: 8,
      colorType: 2,
      trns: trnsRgb,
      scanlines: scanRgb,
    });
    const decRgb = await decodePng(pngRgb);
    expect(decRgb.rgba[3]).toBe(0);
    expect([...decRgb.rgba.slice(4, 8)]).toEqual([10, 200, 30, 255]);
  });

  test('drawEllipsePixels clips out-of-bounds ellipses cleanly instead of squashing them inside the canvas', () => {
    const W = 16;
    const H = 16;
    const buf = new Uint8ClampedArray(W * H * 4);
    // Circle centered at (0, 8) with radius 6 → box [-6, 2]..[6, 14]
    drawEllipsePixels(buf, W, H, -6, 2, 6, 14, 1, [255, 0, 0, 255], false);
    // True right edge is x=6 at y=8; top-left x=0,y=8 MUST be empty (it's the center, NOT a squashed left rim!)
    expect(buf[(8 * W + 6) * 4 + 3]).toBe(255);
    expect(buf[(8 * W + 0) * 4 + 3]).toBe(0);
  });

  test('scaleRegionInPlace with anchor="center" keeps scaled content centered', () => {
    const W = 16;
    const H = 16;
    const buf = new Uint8ClampedArray(W * H * 4);
    // Fill entire 16×16 canvas with red, then scale by 0.5 centered → lands at (4..11, 4..11)
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = 255;
      buf[i + 3] = 255;
    }
    const res = scaleRegionInPlace(buf, W, H, { x: 0, y: 0, w: W, h: H }, 0.5, 'center');
    expect(res).toEqual({ x: 4, y: 4, w: 8, h: 8 });
    expect(buf[(0 * W + 0) * 4 + 3]).toBe(0);
    expect(buf[(4 * W + 4) * 4 + 3]).toBe(255);
    expect(buf[(11 * W + 11) * 4 + 3]).toBe(255);
  });

  test('replaceCelBuffer and brush strokes preserve cel.vectors', () => {
    const doc = createProject({ name: 'vec-keep', width: 16, height: 16 });
    const clip = doc.clips[0]!;
    const frame = clip.frames[0]!;
    const layer = clip.layers[0]!;
    const bus = new CommandBus(doc);

    bus.execute(
      'cel.setVectors',
      {
        clipId: clip.id,
        frameId: frame.id,
        layerId: layer.id,
        vectors: [
          {
            id: 'v1',
            kind: 'line',
            points: [
              { x: 1, y: 1 },
              { x: 10, y: 10 },
            ],
            stroke: '#ff0000',
            strokeWidth: 1,
            filled: false,
          },
        ],
      },
      'ui',
    );

    // 1) replaceCelBuffer preserves vectors
    const p2 = replaceCelBuffer(
      bus.getProject(),
      clip.id,
      frame.id,
      layer.id,
      new Uint8ClampedArray(16 * 16 * 4),
      false,
    );
    expect(p2!.clips[0]!.frames[0]!.cels[layer.id]!.vectors).toHaveLength(1);

    // 2) beginStroke + endStroke preserves vectors
    const handle = bus.beginStroke({ clipId: clip.id, frameId: frame.id, layerId: layer.id });
    handle.buffer[0] = 255;
    handle.buffer[3] = 255;
    bus.endStroke('dot', true, 'ui');
    expect(bus.getProject().clips[0]!.frames[0]!.cels[layer.id]!.vectors).toHaveLength(1);
  });

  test('composeLevelMockup with preSliced and patchLevelMockupCell match full recomposition byte-for-byte', () => {
    const srcW = 32;
    const srcH = 16;
    const frame = new Uint8ClampedArray(srcW * srcH * 4);
    // Tile 0 = red, Tile 1 = blue
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++) {
        const i = (y * srcW + x) * 4;
        if (x < 16) {
          frame[i] = 255;
          frame[i + 3] = 255;
        } else {
          frame[i + 2] = 255;
          frame[i + 3] = 255;
        }
      }
    }
    const sliced = extractTilesetGrid(frame, srcW, srcH, 16);
    const cells = [{ tileIndex: 0 }, null, null, { tileIndex: 1 }];
    const full = composeLevelMockup({
      tilesetFrames: [frame],
      srcW,
      srcH,
      tileSize: 16,
      mapCols: 2,
      mapRows: 2,
      cells,
    });
    const fast = composeLevelMockup({
      tilesetFrames: [frame],
      srcW,
      srcH,
      tileSize: 16,
      mapCols: 2,
      mapRows: 2,
      cells,
      preSliced: sliced,
    });
    expect(Buffer.from(fast.buffer).equals(Buffer.from(full.buffer))).toBe(true);

    // Patch cell (1, 0) to tile 1 and verify against fresh compose
    patchLevelMockupCell({
      buffer: fast.buffer,
      outW: fast.width,
      outH: fast.height,
      sliced,
      col: 1,
      row: 0,
      groundCell: { tileIndex: 1 },
    });
    const expected = composeLevelMockup({
      tilesetFrames: [frame],
      srcW,
      srcH,
      tileSize: 16,
      mapCols: 2,
      mapRows: 2,
      cells: [{ tileIndex: 0 }, { tileIndex: 1 }, null, { tileIndex: 1 }],
    });
    expect(Buffer.from(fast.buffer).equals(Buffer.from(expected.buffer))).toBe(true);
  });
});
