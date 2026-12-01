import { describe, expect, test } from 'bun:test'
import { createProject, encodePng } from '@pixelforge/core'
import {
  computeAnchoredZoom,
  computeCenteredZoomViewport,
  computeFitViewport,
  computeSmartPanForBBox,
} from '../src/lib/pixelforge/viewport'
import { diffChangedPixels } from '../src/lib/pixelforge/ai-live-activity'
import { executeMcpTool } from '../src/lib/pixelforge/mcp-tools'
import { getBus, MIN_ZOOM, MAX_ZOOM, useEditor } from '../src/lib/pixelforge/store'

const mcpCtx = { clientId: 'test-agent', clientName: 'Test Agent', tier: 'L2' as const }

describe('dynamic viewport fitting & safe-area centering', () => {
  test('returns null on unlaid-out zero-size stage', () => {
    expect(
      computeFitViewport({
        stageW: 0,
        stageH: 0,
        canvasW: 32,
        canvasH: 32,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
      }),
    ).toBeNull()
  })

  test('fits large 256×256 canvas in compact 290×290 stage smoothly without collapsing to 0.25×', () => {
    const vp = computeFitViewport({
      stageW: 290,
      stageH: 290,
      canvasW: 256,
      canvasH: 256,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: false,
      isMobile: true,
    })
    expect(vp).not.toBeNull()
    expect(vp!.zoom).toBeGreaterThan(0.7)
    expect(vp!.zoom).toBeLessThan(1.1)
    // Centered cleanly inside 290×290
    const centerX = vp!.panX + (256 * vp!.zoom) / 2
    const centerY = vp!.panY + (256 * vp!.zoom) / 2
    expect(Math.abs(centerX - 145)).toBeLessThanOrEqual(2)
    expect(Math.abs(centerY - 145)).toBeLessThanOrEqual(2)
  })

  test('centers canvas inside unobstructed safe area when PalettePanel is open on desktop', () => {
    const vp = computeFitViewport({
      stageW: 1000,
      stageH: 700,
      canvasW: 64,
      canvasH: 64,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: true,
      isMobile: false,
    })
    expect(vp).not.toBeNull()
    // Left edge of canvas MUST clear PalettePanel (236px)
    expect(vp!.panX).toBeGreaterThanOrEqual(236)
    // Right edge MUST stay inside stage
    expect(vp!.panX + 64 * vp!.zoom).toBeLessThanOrEqual(1000 - 24)
  })

  test('handles extreme rectangular canvases (256×32 and 32×256) cleanly', () => {
    const wide = computeFitViewport({
      stageW: 800,
      stageH: 600,
      canvasW: 256,
      canvasH: 32,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: true,
    })
    expect(wide).not.toBeNull()
    expect(wide!.zoom).toBeGreaterThanOrEqual(2)
    expect(wide!.panX).toBeGreaterThanOrEqual(236)

    const tall = computeFitViewport({
      stageW: 800,
      stageH: 600,
      canvasW: 32,
      canvasH: 256,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: true,
    })
    expect(tall).not.toBeNull()
    expect(tall!.zoom).toBeGreaterThanOrEqual(1.75)
  })

  test('computeAnchoredZoom preserves the exact pixel under the anchor point', () => {
    const anchorX = 420
    const anchorY = 310
    const before = { zoom: 4, panX: 200, panY: 150 }
    const wxBefore = (anchorX - before.panX) / before.zoom
    const wyBefore = (anchorY - before.panY) / before.zoom

    const after = computeAnchoredZoom({
      ...before,
      nextZoom: 10,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      anchorX,
      anchorY,
    })
    const wxAfter = (anchorX - after.panX) / after.zoom
    const wyAfter = (anchorY - after.panY) / after.zoom
    expect(Math.abs(wxAfter - wxBefore)).toBeLessThan(1e-6)
    expect(Math.abs(wyAfter - wyBefore)).toBeLessThan(1e-6)
  })

  test('computeSmartPanForBBox leaves centered canvas untouched and re-centers whole canvas if off-screen', () => {
    const vp = computeFitViewport({
      stageW: 1000,
      stageH: 700,
      canvasW: 32,
      canvasH: 32,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: true,
    })!
    // Draw pulse inside centered canvas → null (no jump!)
    expect(
      computeSmartPanForBBox({
        ...vp,
        stageW: 1000,
        stageH: 700,
        canvasW: 32,
        canvasH: 32,
        bbox: { x: 8, y: 8, w: 12, h: 12 },
        paletteOpen: true,
      }),
    ).toBeNull()

    // Canvas dragged off-screen at normal zoom → re-centers WHOLE canvas inside safe rect
    const recovered = computeSmartPanForBBox({
      panX: -500,
      panY: -500,
      zoom: 8,
      stageW: 1000,
      stageH: 700,
      canvasW: 32,
      canvasH: 32,
      bbox: { x: 0, y: 0, w: 4, h: 4 },
      paletteOpen: true,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.panX).toBeGreaterThanOrEqual(236)
  })

  test('computeCenteredZoomViewport centers canvas inside safe area and AI set_studio_view never slams canvas to (0,0)', async () => {
    const centered = computeCenteredZoomViewport({
      stageW: 1000,
      stageH: 700,
      canvasW: 64,
      canvasH: 64,
      zoom: 6,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      paletteOpen: true,
      isMobile: false,
    })
    expect(centered).not.toBeNull()
    expect(centered!.zoom).toBe(6)
    // Safe rect left=236, width=740 -> board=384 -> panX = 236 + (740 - 384)/2 = 414 (dead center!)
    expect(centered!.panX).toBe(414)
    expect(centered!.panX).toBeGreaterThanOrEqual(236)

    // AI calling set_studio_view({ zoom: 6, panX: 0, panY: 0 }) requests centered zoom instead of slamming panX=0
    useEditor.setState({ panX: 400, panY: 180, centerZoomRequest: null })
    const prevFit = useEditor.getState().fitEpoch
    const res1 = await executeMcpTool('set_studio_view', { zoom: 6, panX: 0, panY: 0 }, mcpCtx)
    expect(res1.ok).toBe(true)
    expect(useEditor.getState().centerZoomRequest?.zoom).toBe(6)
    expect(useEditor.getState().panX).not.toBe(0)

    // AI calling set_studio_view({ fit: true }) bumps fitEpoch
    const res2 = await executeMcpTool('set_studio_view', { fit: true }, mcpCtx)
    expect(res2.ok).toBe(true)
    expect(useEditor.getState().fitEpoch).toBeGreaterThan(prevFit)
  })
})

describe('AI MCP pixel conversion, centering & undoable canvas resize', () => {
  test('import_image_as_layer auto-converts & centers mismatched PNGs by default, rejects only when fit="exact"', async () => {
    useEditor.getState().newProject(createProject({ name: 'AutoFit', width: 32, height: 32 }))
    // Create a solid 16×16 red PNG (half the canvas size)
    const src = new Uint8ClampedArray(16 * 16 * 4)
    for (let i = 0; i < src.length; i += 4) {
      src[i] = 255
      src[i + 3] = 255
    }
    const png = await encodePng(16, 16, src)
    const b64 = Buffer.from(png).toString('base64')

    // fit="exact" still rejects mismatch
    const exactRes = await executeMcpTool('import_image_as_layer', { pngBase64: b64, fit: 'exact' }, mcpCtx)
    expect(exactRes.ok).toBe(false)
    expect(exactRes.error?.code).toBe('dimension_mismatch')

    // Default fit="auto" converts & scales cleanly to 32×32 (exact 2× integer upscale!)
    const autoRes = await executeMcpTool('import_image_as_layer', { name: 'Hero', pngBase64: b64 }, mcpCtx)
    expect(autoRes.ok).toBe(true)
    const proj = getBus().getProject()
    const layer = proj.clips[0]!.layers.find((l) => l.name === 'Hero')!
    const buf = proj.clips[0]!.frames[0]!.cels[layer.id]!.buffer
    // Every pixel should be opaque red after 16×16 → 32×32 integer 2× upscale
    let opaque = 0
    for (let i = 3; i < buf.length; i += 4) if (buf[i] === 255) opaque++
    expect(opaque).toBe(32 * 32)
  })

  test('resize_canvas and store.resizeCanvas default to center anchor and remain undoable', async () => {
    useEditor.getState().newProject(createProject({ name: 'CenterResize', width: 16, height: 16 }))
    const bus = getBus()
    const clip = bus.getProject().clips[0]!
    // Paint a single pixel at (8, 8) (center of 16×16)
    bus.execute(
      'pixels.applyOp',
      {
        clipId: clip.id,
        frameId: clip.frames[0]!.id,
        layerId: clip.layers[0]!.id,
        color: [255, 0, 0, 255],
        ops: [{ op: 'stamp', x: 8, y: 8 }],
      },
      'ui',
    )

    // UI resizeCanvas → 32×32 centered: (8,8) shifts by (+8,+8) → (16,16) and is undoable!
    useEditor.getState().resizeCanvas(32, 32)
    expect(bus.getProject().width).toBe(32)
    expect(bus.getProject().height).toBe(32)
    const buf32 = bus.getProject().clips[0]!.frames[0]!.cels[clip.layers[0]!.id]!.buffer
    expect(buf32[(16 * 32 + 16) * 4 + 3]).toBe(255)
    expect(buf32[(8 * 32 + 8) * 4 + 3]).toBe(0)

    // Undo restores exact 16×16 canvas!
    useEditor.getState().undo()
    expect(bus.getProject().width).toBe(16)
    expect(bus.getProject().height).toBe(16)
  })

  test('scale_sprite defaults to center anchor', async () => {
    useEditor.getState().newProject(createProject({ name: 'ScaleCenter', width: 16, height: 16 }))
    const bus = getBus()
    const clip = bus.getProject().clips[0]!
    // Fill entire 16×16 cel
    const full = new Uint8ClampedArray(16 * 16 * 4)
    for (let i = 0; i < full.length; i += 4) {
      full[i] = 40
      full[i + 1] = 200
      full[i + 2] = 180
      full[i + 3] = 255
    }
    bus.execute(
      'pixels.applyOp',
      {
        clipId: clip.id,
        frameId: clip.frames[0]!.id,
        layerId: clip.layers[0]!.id,
        ops: [{ op: 'setBuffer', buffer: full }],
      },
      'mcp',
    )

    const res = await executeMcpTool('scale_sprite', { factor: 0.5 }, mcpCtx)
    expect(res.ok).toBe(true)
    const after = bus.getProject().clips[0]!.frames[0]!.cels[clip.layers[0]!.id]!.buffer
    // Centered 8×8 occupies x: 4..11, y: 4..11
    expect(after[(0 * 16 + 0) * 4 + 3]).toBe(0)
    expect(after[(4 * 16 + 4) * 4 + 3]).toBe(255)
    expect(after[(11 * 16 + 11) * 4 + 3]).toBe(255)
  })

  test('fast Uint32 diffChangedPixels computes exact serpentine order and bbox', () => {
    const before = new Uint8ClampedArray(8 * 8 * 4)
    const after = new Uint8ClampedArray(8 * 8 * 4)
    // Paint a 2×2 block at (3,2)..(4,3)
    for (const [x, y] of [
      [3, 2],
      [4, 2],
      [3, 3],
      [4, 3],
    ]) {
      const i = (y * 8 + x) * 4
      after[i] = 255
      after[i + 3] = 255
    }
    const diff = diffChangedPixels(before, after, 8, 8)
    expect(diff.totalChanged).toBe(4)
    expect(diff.bbox).toEqual({ x: 3, y: 2, w: 2, h: 2 })
    // Row 2 left→right: (3,2), (4,2); Row 3 right→left: (4,3), (3,3)
    expect(diff.pixels).toEqual([
      { x: 3, y: 2 },
      { x: 4, y: 2 },
      { x: 4, y: 3 },
      { x: 3, y: 3 },
    ])
  })
})
