import { describe, expect, test } from 'bun:test'
import {
  generateGodot4SpriteFramesTres,
  generateGodot4TileSetTres,
  buildExportArtifacts,
  buildAtlasExportArtifacts,
  buildGodotTileSetArtifacts,
} from '@/lib/pixelforge/export'
import {
  BLOB_47_MASKS,
  generateGodot3TileSetTres,
  normalizeGodotResPath,
} from '@/lib/pixelforge/godot-tileset'
import { executeMcpTool } from '@/lib/pixelforge/mcp-tools'
import { useEditor } from '@/lib/pixelforge/store'
import {
  buildAsepriteJson,
  buildAtlasAsepriteJson,
  composeAtlasRgba,
  createProject,
  createClip,
  createFrame,
  decodePng,
} from '@pixelforge/core'

describe('Godot 4 SpriteFrames (.tres) Exporter', () => {
  test('generates valid Godot 4 text resource format with frames and animations', () => {
    const tres = generateGodot4SpriteFramesTres({
      sheetFilename: 'hero_idle_sheet.png',
      clipName: 'idle',
      fps: 8,
      loop: true,
      frames: [
        { index: 0, x: 0, y: 0, w: 32, h: 32, durationMs: 125 },
        { index: 1, x: 32, y: 0, w: 32, h: 32, durationMs: 250 },
      ],
      tags: [{ name: 'blink', from: 1, to: 1 }],
    })

    expect(tres).toContain('[gd_resource type="SpriteFrames"')
    expect(tres).toContain('format=3')
    expect(tres).toContain('[ext_resource type="Texture2D" path="res://hero_idle_sheet.png" id="1_tex"]')
    expect(tres).toContain('[sub_resource type="AtlasTexture" id="AtlasTexture_0"]')
    expect(tres).toContain('region = Rect2(0, 0, 32, 32)')
    expect(tres).toContain('[sub_resource type="AtlasTexture" id="AtlasTexture_1"]')
    expect(tres).toContain('region = Rect2(32, 0, 32, 32)')
    expect(tres).toContain('name": &"idle"')
    expect(tres).toContain('speed": 8')
    expect(tres).toContain('name": &"blink"')
  })

  test('buildExportArtifacts includes .tres artifact when includeTres is true', async () => {
    const project = createProject({ name: 'GodotTest', width: 16, height: 16 })
    const clip = project.clips[0]
    clip.tags = [{ name: 'walk', from: 0, to: 0 }]

    const artifacts = await buildExportArtifacts(
      project,
      {
        scope: 'clip',
        clipId: clip.id,
        format: 'sheet',
        includeJson: true,
      },
      1,
      true,
    )

    const filenames = artifacts.map((a) => a.filename)
    expect(filenames.some((f) => f.endsWith('.png'))).toBeTrue()
    expect(filenames.some((f) => f.endsWith('.json'))).toBeTrue()
    expect(filenames.some((f) => f.endsWith('.tres'))).toBeTrue()

    const tresArtifact = artifacts.find((a) => a.filename.endsWith('.tres'))
    expect(tresArtifact).toBeDefined()
    const content = new TextDecoder().decode(tresArtifact!.bytes)
    expect(content).toContain('SpriteFrames')
    expect(content).toContain('&"walk"')
  })

  test('buildAsepriteJson emits Unity/Phaser/Godot-compatible frames hash & scaled coords', () => {
    const project = createProject({ name: 'Knight', width: 16, height: 16 })
    const clip = project.clips[0]!
    clip.name = 'idle'
    clip.fps = 10
    clip.loopMode = 'pingpong'
    const f2 = createFrame(16, 16, clip.layers)
    f2.durationMs = 150
    clip.frames.push(f2)
    clip.tags = [{ name: 'breathe', from: 0, to: 1 }]

    const ase = buildAsepriteJson(project, clip, { columns: 0, padding: 1, spacing: 2 }, 'knight_idle_sheet.png', 2)
    expect(ase.meta.image).toBe('knight_idle_sheet.png')
    expect(ase.meta.format).toBe('RGBA8888')
    expect(ase.meta.scale).toBe('2')
    // Native sheet: 2*1 + 2*16 + 2 = 36 wide, 2*1 + 16 = 18 tall -> 2x = 72x36
    expect(ase.meta.size).toEqual({ w: 72, h: 36 })
    expect(ase.frames.idle_00.frame).toEqual({ x: 2, y: 2, w: 32, h: 32 })
    expect(ase.frames.idle_01.frame).toEqual({ x: 38, y: 2, w: 32, h: 32 })
    expect(ase.frames.idle_01.duration).toBe(150)
    expect(ase.meta.frameTags).toEqual([
      { name: 'idle', from: 0, to: 1, direction: 'pingpong' },
      { name: 'breathe', from: 0, to: 1, direction: 'pingpong' },
    ])
  })

  test('Master Atlas packs all clips into one PNG + Aseprite JSON + combined Godot 4 .tres', async () => {
    const project = createProject({ name: 'HeroPack', width: 16, height: 16 })
    const idle = project.clips[0]!
    idle.name = 'idle'
    idle.frames.push(createFrame(16, 16, idle.layers))
    const walk = createClip({ name: 'walk', width: 16, height: 16, fps: 12, loop: true, frameCount: 3 })
    project.clips.push(walk)

    const { layout } = composeAtlasRgba(project, { padding: 1, spacing: 1 })
    expect(layout.clips.length).toBe(2)
    expect(layout.frames.length).toBe(5)
    expect(layout.columns).toBe(3)
    expect(layout.rows).toBe(2)

    const ase = buildAtlasAsepriteJson(project, { padding: 1, spacing: 1 }, 'heropack_atlas.png', 1)
    expect(ase.meta.frameTags).toEqual([
      { name: 'idle', from: 0, to: 1, direction: 'forward' },
      { name: 'walk', from: 2, to: 4, direction: 'forward' },
    ])

    const artifacts = await buildAtlasExportArtifacts(project, {
      scale: 2,
      padding: 1,
      spacing: 1,
      includeJson: true,
      jsonFormat: 'aseprite',
      includeTres: true,
    })
    expect(artifacts.map((a) => a.filename)).toEqual([
      'heropack_atlas.png',
      'heropack_atlas.json',
      'heropack_atlas.tres',
    ])

    const png = await decodePng(artifacts[0]!.bytes)
    expect(png.width).toBe(layout.width * 2)
    expect(png.height).toBe(layout.height * 2)

    const tresText = new TextDecoder().decode(artifacts[2]!.bytes)
    expect(tresText).toContain('path="res://heropack_atlas.png"')
    expect(tresText).toContain('&"idle"')
    expect(tresText).toContain('&"walk"')
    expect(tresText).toContain('AtlasTexture_4')
  })
})

describe('Godot 4 TileSet (.tres) Exporter & Autotile Terrain Rules', () => {
  test('Atlas-only mode registers non-empty tiles without terrain_set_0', () => {
    const tres = generateGodot4TileSetTres({
      sheetFilename: 'dungeon_tileset.png',
      tileSize: 16,
      scale: 2,
      columns: 4,
      rows: 2,
      tiles: [
        { col: 0, row: 0 },
        { col: 2, row: 1 },
      ],
      autotile: 'none',
    })
    expect(tres).toContain('[gd_resource type="TileSet" load_steps=3 format=3]')
    expect(tres).toContain('path="res://dungeon_tileset.png"')
    expect(tres).toContain('texture_region_size = Vector2i(32, 32)')
    expect(tres).toContain('tile_size = Vector2i(32, 32)')
    expect(tres).toContain('0:0/0 = 0')
    expect(tres).toContain('2:1/0 = 0')
    expect(tres).not.toContain('1:0/0 = 0')
    expect(tres).not.toContain('terrain_set_0/mode')
  })

  test('3x3-basic mode emits MATCH_CORNERS_AND_SIDES terrain_set_0 and exact 9-slice peering bits', () => {
    const tres = generateGodot4TileSetTres({
      sheetFilename: 'grass_tileset.png',
      tileSize: 16,
      columns: 3,
      rows: 3,
      autotile: '3x3-basic',
      terrainName: 'Grass',
    })
    expect(tres).toContain('terrain_set_0/mode = 0')
    expect(tres).toContain('terrain_set_0/terrain_0/name = "Grass"')
    // Top-left (0,0) connects right, bottom_right, bottom
    expect(tres).toContain('0:0/0/terrains_peering_bit/right_side = 0')
    expect(tres).toContain('0:0/0/terrains_peering_bit/bottom_right_corner = 0')
    expect(tres).toContain('0:0/0/terrains_peering_bit/bottom_side = 0')
    expect(tres).not.toContain('0:0/0/terrains_peering_bit/top_side = 0')
    // Center (1,1) connects all 8 neighbors
    expect(tres).toContain('1:1/0/terrains_peering_bit/top_left_corner = 0')
    expect(tres).toContain('1:1/0/terrains_peering_bit/bottom_right_corner = 0')
  })

  test('wang-16 mode emits MATCH_SIDES (mode=2) and exact 4-bit cardinal peering bits', () => {
    const tres = generateGodot4TileSetTres({
      sheetFilename: 'walls_tileset.png',
      tileSize: 16,
      columns: 4,
      rows: 4,
      autotile: 'wang-16',
      terrainName: 'StoneWall',
    })
    expect(tres).toContain('terrain_set_0/mode = 2')
    expect(tres).toContain('terrain_set_0/terrain_0/name = "StoneWall"')
    // Index 5 (col=1, row=1) = N(1) + S(4)
    expect(tres).toContain('1:1/0/terrains_peering_bit/top_side = 0')
    expect(tres).toContain('1:1/0/terrains_peering_bit/bottom_side = 0')
    expect(tres).not.toContain('1:1/0/terrains_peering_bit/right_side = 0')
    // Index 15 (col=3, row=3) = all 4 cardinal sides
    expect(tres).toContain('3:3/0/terrains_peering_bit/top_side = 0')
    expect(tres).toContain('3:3/0/terrains_peering_bit/right_side = 0')
    expect(tres).toContain('3:3/0/terrains_peering_bit/bottom_side = 0')
    expect(tres).toContain('3:3/0/terrains_peering_bit/left_side = 0')
  })

  test('blob-47 table has 47 unique canonical 3x3 minimal masks and emits valid TileSet .tres', () => {
    expect(BLOB_47_MASKS.length).toBe(47)
    expect(new Set(BLOB_47_MASKS).size).toBe(47)
    const tres = generateGodot4TileSetTres({
      sheetFilename: 'blob_tileset.png',
      tileSize: 16,
      columns: 12,
      rows: 4,
      autotile: 'blob-47',
      terrainName: 'Dirt',
    })
    expect(tres).toContain('terrain_set_0/mode = 0')
    // Tile index 46 (col=10, row=3) is full 255 mask (all 8 neighbors)
    expect(tres).toContain('10:3/0/terrains_peering_bit/top_left_corner = 0')
    expect(tres).toContain('10:3/0/terrains_peering_bit/bottom_right_corner = 0')
  })

  test('buildGodotTileSetArtifacts & MCP export_godot_tres(scope="tileset") skip empty cells cleanly', async () => {
    const project = createProject({ name: 'PlatformTiles', width: 48, height: 48 })
    useEditor.getState().newProject(project)
    // Paint 1 opaque pixel in tile (0,0) and 1 in tile (1,1); leave all other 7 tiles empty
    const paint = await executeMcpTool(
      'set_pixels',
      {
        pixels: [
          { x: 2, y: 2, color: '#ffffff' },
          { x: 20, y: 20, color: '#22c55e' },
        ],
      },
      { clientId: 'test', clientName: 'Test', tier: 'L2' },
    )
    expect(paint.ok).toBe(true)

    const liveProj = useEditor.getState().project
    const clip = liveProj.clips[0]!
    const artifacts = await buildGodotTileSetArtifacts(liveProj, {
      clipId: clip.id,
      frameIndex: 0,
      tileSize: 16,
      scale: 1,
      autotile: '3x3-basic',
      terrainName: 'Moss',
    })
    expect(artifacts.map((a) => a.filename)).toEqual(['platformtiles_tileset.png', 'platformtiles_tileset.tres'])
    const tresText = new TextDecoder().decode(artifacts[1]!.bytes)
    expect(tresText).toContain('0:0/0 = 0')
    expect(tresText).toContain('1:1/0 = 0')
    expect(tresText).not.toContain('2:2/0 = 0')

    const mcpRes = await executeMcpTool(
      'export_godot_tres',
      { scope: 'tileset', tileSize: 16, autotile: '3x3-basic', terrainName: 'Moss', includePng: true },
      { clientId: 'test', clientName: 'Test', tier: 'L2' },
    )
    expect(mcpRes.ok).toBe(true)
    const data = mcpRes.data as Record<string, unknown>
    expect(data.scope).toBe('tileset')
    expect(data.tileCount).toBe(2)
    expect(String(data.tres)).toContain('[gd_resource type="TileSet"')
    expect(String(data.tres)).toContain('terrain_set_0/terrain_0/name = "Moss"')
    expect(typeof data.png).toBe('string')
  })

  test('Godot 4 TileSet emits full-tile physics_layer_0 collisions and normalized custom res:// paths', () => {
    expect(normalizeGodotResPath(undefined)).toBe('res://')
    expect(normalizeGodotResPath('assets/tiles')).toBe('res://assets/tiles/')
    expect(normalizeGodotResPath('res://art\\tilesets\\')).toBe('res://art/tilesets/')

    const tres = generateGodot4TileSetTres({
      sheetFilename: 'dungeon_tileset.png',
      resPath: 'assets/tiles',
      tileSize: 16,
      columns: 2,
      rows: 2,
      autotile: 'none',
      includeCollision: true,
    })
    expect(tres).toContain('path="res://assets/tiles/dungeon_tileset.png"')
    expect(tres).toContain('physics_layer_0/collision_layer = 1')
    expect(tres).toContain('0:0/0/physics_layer_0/polygon_0/points = PackedVector2Array(-8, -8, 8, -8, 8, 8, -8, 8)')
  })

  test('Godot 3.x TileSet (format=2) emits valid AUTO_TILE bitmask_flags, ConvexPolygonShape2D collisions, and ATLAS_TILE mode', async () => {
    const tresAuto = generateGodot3TileSetTres({
      sheetFilename: 'grass_tileset.png',
      resPath: 'res://tilesets/',
      tileSize: 16,
      columns: 3,
      rows: 3,
      autotile: '3x3-basic',
      terrainName: 'Grass3',
      includeCollision: true,
    })
    expect(tresAuto).toContain('[gd_resource type="TileSet" load_steps=3 format=2]')
    expect(tresAuto).toContain('[ext_resource path="res://tilesets/grass_tileset.png" type="Texture" id=1]')
    expect(tresAuto).toContain('[sub_resource type="ConvexPolygonShape2D" id=1]')
    expect(tresAuto).toContain('points = PoolVector2Array( 0, 0, 16, 0, 16, 16, 0, 16 )')
    expect(tresAuto).toContain('0/name = "Grass3"')
    expect(tresAuto).toContain('0/tile_mode = 1')
    // Top-left (0,0) = CENTER(16) | RIGHT(32) | BOTTOM(128) | BOTTOMRIGHT(256) = 432
    expect(tresAuto).toContain('Vector2( 0, 0 ), 432')
    // Center (1,1) = all 9 bits = 511
    expect(tresAuto).toContain('Vector2( 1, 1 ), 511')
    expect(tresAuto).toContain('"autotile_coord": Vector2( 0, 0 )')
    expect(tresAuto).toContain('"shape": SubResource( 1 )')

    // Atlas-only Godot 3 without collision -> load_steps=2, tile_mode=2, empty shapes
    const tresAtlas = generateGodot3TileSetTres({
      sheetFilename: 'props_tileset.png',
      tileSize: 16,
      columns: 2,
      rows: 1,
      autotile: 'none',
      includeCollision: false,
    })
    expect(tresAtlas).toContain('[gd_resource type="TileSet" load_steps=2 format=2]')
    expect(tresAtlas).toContain('0/tile_mode = 2')
    expect(tresAtlas).toContain('0/shapes = [  ]')

    // Also verify MCP export_godot_tres with godotVersion="3"
    const project = createProject({ name: 'RetroTiles', width: 48, height: 48 })
    useEditor.getState().newProject(project)
    await executeMcpTool('set_pixels', { pixels: [{ x: 1, y: 1, color: '#ffffff' }] }, { clientId: 'test', clientName: 'Test', tier: 'L2' })
    const mcpRes = await executeMcpTool(
      'export_godot_tres',
      {
        scope: 'tileset',
        godotVersion: '3',
        tileSize: 16,
        autotile: '3x3-basic',
        includeCollision: true,
        resPath: 'res://maps/',
        includePng: false,
      },
      { clientId: 'test', clientName: 'Test', tier: 'L2' },
    )
    expect(mcpRes.ok).toBe(true)
    const data = mcpRes.data as Record<string, unknown>
    expect(data.godotVersion).toBe('3')
    expect(data.includeCollision).toBe(true)
    expect(String(data.tres)).toContain('format=2')
    expect(String(data.tres)).toContain('path="res://maps/retrotiles_tileset.png"')
  })
})
