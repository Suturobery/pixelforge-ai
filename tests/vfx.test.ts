import { describe, expect, test } from 'bun:test'
import { createProject } from '@pixelforge/core'
import { getBus, useEditor } from '@/lib/pixelforge/store'
import {
  alphaOverRgba,
  generateVfx,
  listVfx,
  listVfxCategories,
  previewVfxFrames,
} from '@/lib/pixelforge/vfx'

const PALETTE = ['#1a1c2c', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4']

function resetDoc(width = 32, height = 32, paintCenter = true) {
  const proj = createProject({ name: 'vfx-test', width, height, palette: PALETTE, fps: 12 })
  if (paintCenter) {
    const layer = proj.clips[0]!.layers[0]!
    const cel = proj.clips[0]!.frames[0]!.cels[layer.id]!
    // Paint a distinctive solid pixel at (16, 16) representing the sprite
    const idx = (16 * width + 16) * 4
    cel.buffer[idx] = 56
    cel.buffer[idx + 1] = 183
    cel.buffer[idx + 2] = 100
    cel.buffer[idx + 3] = 255
  }
  useEditor.getState().loadProject(proj)
  return proj
}

describe('VFX Studio engine (pixelfx)', () => {
  test('catalog exposes 200+ effects with loop & origin metadata and categories', async () => {
    const all = await listVfx()
    expect(all.length).toBeGreaterThanOrEqual(200)
    const rune = all.find((e) => e.id === 'arcane/rune-circle')
    expect(rune).toBeDefined()
    expect(rune!.loop).toBe(true)
    expect(rune!.origin.length).toBe(2)

    const cats = await listVfxCategories()
    expect(cats.some((c) => c.id === 'arcane' && c.count > 0)).toBe(true)
    expect(cats.some((c) => c.id === 'fire' && c.count > 0)).toBe(true)
  })

  test('previewVfxFrames produces crisp binary-alpha palette-locked pixels & auto-warmup for loops', async () => {
    const seq = await previewVfxFrames(
      {
        effect: 'arcane/rune-circle',
        seed: 7,
        frames: 6,
        fps: 12,
        palette: 'project',
        crispPixelArt: true,
        alphaThreshold: 96,
        warmup: 'auto',
      },
      32,
      32,
      PALETTE,
      true,
    )

    expect(seq.resolvedEffect).toBe('arcane/rune-circle')
    expect(seq.loop).toBe(true)
    expect(seq.warmupUsed).toBe(12)
    expect(seq.paletteApplied).toBe('project')
    expect(seq.combinedFrames.length).toBe(6)
    expect(seq.backFrames.length).toBe(6)
    expect(seq.frontFrames.length).toBe(6)

    // Verify crisp binary alpha (only 0 or 255) and palette-locked RGB values!
    const allowedRgb = new Set(
      PALETTE.map((hex) => {
        const n = parseInt(hex.slice(1), 16)
        return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`
      }),
    )
    let opaqueCount = 0
    for (const buf of seq.combinedFrames) {
      for (let i = 0; i < buf.length; i += 4) {
        const a = buf[i + 3]!
        expect(a === 0 || a === 255).toBe(true)
        if (a === 255) {
          opaqueCount++
          expect(allowedRgb.has(`${buf[i]},${buf[i + 1]},${buf[i + 2]}`)).toBe(true)
        }
      }
    }
    expect(opaqueCount).toBeGreaterThan(20)
  })

  test('one-shot effects default to warmupUsed = 0', async () => {
    const seq = await previewVfxFrames(
      { effect: 'explosions/small-explosion', frames: 4, fps: 12, warmup: 'auto' },
      32,
      32,
      PALETTE,
      false,
    )
    expect(seq.loop).toBe(false)
    expect(seq.warmupUsed).toBe(0)
  })

  test('generateVfx overlays split Back + Front layers onto current_clip, preserves sprite, and undoes in 1 step', async () => {
    resetDoc(32, 32, true)
    const bus = getBus()
    const beforeClip = bus.getProject().clips[0]!
    const originalSpriteLayerId = beforeClip.layers[0]!.id
    expect(beforeClip.frames.length).toBe(1)
    expect(beforeClip.layers.length).toBe(1)

    const res = await generateVfx({
      effect: 'arcane/rune-circle',
      target: 'current_clip',
      depth: 'split',
      frames: 6,
      seed: 7,
      palette: 'project',
      crispPixelArt: true,
      origin: 'ui',
    })

    expect(res.ok).toBe(true)
    expect(res.target).toBe('current_clip')
    expect(res.depth).toBe('split')
    expect(res.clipId).toBe(beforeClip.id)
    expect(res.frames).toBe(6)
    expect(res.createdLayerIds!.length).toBeGreaterThanOrEqual(1)

    const afterClip = bus.getProject().clips[0]!
    expect(afterClip.frames.length).toBe(6)
    // Back layer sits at index 0 behind the sprite; sprite sits in the middle; Front sits on top
    expect(afterClip.layers[0]!.name).toContain('(Back)')
    const spriteIdx = afterClip.layers.findIndex((l) => l.id === originalSpriteLayerId)
    expect(spriteIdx).toBeGreaterThan(0)
    if (res.createdLayerIds!.length === 2) {
      expect(afterClip.layers.at(-1)!.name).toContain('(Front)')
      expect(spriteIdx).toBeLessThan(afterClip.layers.length - 1)
    }

    // Sprite pixel at (16,16) must still be intact on EVERY duplicated frame!
    for (const frame of afterClip.frames) {
      const buf = frame.cels[originalSpriteLayerId]!.buffer
      const idx = (16 * 32 + 16) * 4
      expect(buf[idx]).toBe(56)
      expect(buf[idx + 1]).toBe(183)
      expect(buf[idx + 2]).toBe(100)
      expect(buf[idx + 3]).toBe(255)
    }

    // Single undo reverts BOTH the expanded frames and all created VFX layers!
    bus.undo()
    const undoneClip = bus.getProject().clips[0]!
    expect(undoneClip.frames.length).toBe(1)
    expect(undoneClip.layers.length).toBe(1)
    expect(undoneClip.layers[0]!.id).toBe(originalSpriteLayerId)
  })

  test('generateVfx target=new_clip remains backward-compatible and creates standalone clip', async () => {
    resetDoc(32, 32, false)
    const bus = getBus()
    expect(bus.getProject().clips.length).toBe(1)

    const res = await generateVfx({
      effect: 'campfire',
      target: 'new_clip',
      frames: 4,
      fps: 12,
      seed: 3,
      crispPixelArt: false,
    })

    expect(res.ok).toBe(true)
    expect(res.resolvedEffect).toBe('fire/campfire')
    expect(res.target).toBe('new_clip')
    expect(res.frames).toBe(4)
    expect(res.crispPixelArt).toBe(false)
    expect(bus.getProject().clips.length).toBe(2)
  })

  test('alphaOverRgba composites opaque top over bottom cleanly and supports blend + opacity', () => {
    const bottom = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 0])
    const top = new Uint8ClampedArray([200, 100, 50, 255, 100, 150, 200, 255])
    const out = alphaOverRgba(bottom, top)
    expect(Array.from(out)).toEqual([200, 100, 50, 255, 100, 150, 200, 255])

    // Screen blend over non-transparent pixel brightens; over transparent pixel preserves source RGB
    const screened = alphaOverRgba(bottom, top, { blend: 'screen', opacity: 1 })
    expect(screened[0]!).toBeGreaterThan(200)
    expect(screened[4]).toBe(100)
    expect(screened[5]).toBe(150)
    expect(screened[6]).toBe(200)
    expect(screened[7]).toBe(255)

    // Opacity scales alpha cleanly
    const half = alphaOverRgba(new Uint8ClampedArray([0, 0, 0, 0]), new Uint8ClampedArray([200, 100, 50, 255]), { opacity: 0.5 })
    expect(half[3]).toBe(128)
  })

  test('previewVfxFrames scales proportionally when canvas size increases (no zoom-out or top-left drift)', async () => {
    const measureCoverage = (buf: Uint8ClampedArray, w: number, h: number) => {
      let minX = w
      let maxX = -1
      let minY = h
      let maxY = -1
      let sumX = 0
      let sumY = 0
      let count = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (buf[(y * w + x) * 4 + 3]! > 0) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
            sumX += x
            sumY += y
            count++
          }
        }
      }
      return {
        count,
        widthFrac: count > 0 ? (maxX - minX + 1) / w : 0,
        cxFrac: count > 0 ? sumX / count / w : 0,
        cyFrac: count > 0 ? sumY / count / h : 0,
      }
    }

    const seq64 = await previewVfxFrames(
      { effect: 'arcane/rune-circle', seed: 7, frames: 2, fps: 12, fit: 'fit', crispPixelArt: true },
      64,
      64,
      PALETTE,
      true,
    )
    const seq256 = await previewVfxFrames(
      { effect: 'arcane/rune-circle', seed: 7, frames: 2, fps: 12, fit: 'fit', crispPixelArt: true },
      256,
      256,
      PALETTE,
      true,
    )

    expect(seq64.hasBackPass).toBe(true)
    expect(seq64.hasFrontPass).toBe(true)
    const m64 = measureCoverage(seq64.combinedFrames[0]!, 64, 64)
    const m256 = measureCoverage(seq256.combinedFrames[0]!, 256, 256)

    // Relative width and centroid must stay consistent across 64x64 and 256x256 (not 4x smaller in top-left!)
    expect(m256.widthFrac).toBeGreaterThan(m64.widthFrac * 0.85)
    expect(Math.abs(m256.cxFrac - m64.cxFrac)).toBeLessThan(0.08)
    expect(Math.abs(m256.cyFrac - m64.cyFrac)).toBeLessThan(0.08)
  })

  test('generateVfx anchor=active_layer wraps only the target layer and applies blend + opacity in 1 undoable step', async () => {
    resetDoc(32, 32, false)
    const bus = getBus()
    const clipId = bus.getProject().clips[0]!.id
    bus.execute('layer.setProps', { clipId, layerId: bus.getProject().clips[0]!.layers[0]!.id, patch: { name: 'Background' } }, 'ui')
    bus.execute('layer.add', { clipId, name: 'Hero' }, 'ui')
    bus.execute('layer.add', { clipId, name: 'Foreground' }, 'ui')

    const beforeLayers = bus.getProject().clips[0]!.layers
    const heroId = beforeLayers[1]!.id
    expect(beforeLayers.map((l) => l.name)).toEqual(['Background', 'Hero', 'Foreground'])

    const res = await generateVfx({
      effect: 'arcane/rune-circle',
      target: 'current_clip',
      depth: 'split',
      anchor: 'active_layer',
      anchorLayerId: heroId,
      blend: 'screen',
      opacity: 0.8,
      frames: 4,
      seed: 7,
      origin: 'ui',
    })

    expect(res.ok).toBe(true)
    expect(res.createdLayerIds!.length).toBe(2)

    const afterLayers = bus.getProject().clips[0]!.layers
    const names = afterLayers.map((l) => l.name)
    // Background stays at index 0; Back VFX sits directly below Hero; Front VFX directly above Hero; Foreground stays on top!
    expect(names[0]).toBe('Background')
    expect(names[1]).toContain('(Back)')
    expect(names[2]).toBe('Hero')
    expect(names[3]).toContain('(Front)')
    expect(names[4]).toBe('Foreground')

    expect(afterLayers[1]!.blend).toBe('screen')
    expect(afterLayers[1]!.opacity).toBeCloseTo(0.8, 3)
    expect(afterLayers[3]!.blend).toBe('screen')
    expect(afterLayers[3]!.opacity).toBeCloseTo(0.8, 3)

    bus.undo()
    expect(bus.getProject().clips[0]!.layers.map((l) => l.name)).toEqual(['Background', 'Hero', 'Foreground'])
  })
})
