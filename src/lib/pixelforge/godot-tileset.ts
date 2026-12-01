// PixelForge AI — Native Godot TileSet (.tres) generator supporting BOTH
// Godot 4.x (format=3: TileSetAtlasSource + terrain_sets + physics_layer_0)
// AND Godot 3.x (format=2: AUTO_TILE / ATLAS_TILE + 3x3 bitmask_flags +
// ConvexPolygonShape2D collisions), with custom res:// resource paths.
//
// Pure, zero-DOM module so generated .tres output is deterministically testable.

export type GodotAutotileMode = 'none' | '3x3-basic' | 'wang-16' | 'blob-47'
export type GodotMajorVersion = '4' | '3'

export interface GodotTileCoord {
  col: number
  row: number
}

export interface GodotTileSetTresInput {
  /** Filename referenced by `path="<resPath><sheetFilename>"`. */
  sheetFilename: string
  /** Target Godot major version: '4' (Godot 4.0–4.4+ format=3, default) or '3' (Godot 3.2–3.6 format=2). */
  godotVersion?: GodotMajorVersion
  /** Optional Godot resource folder prefix (e.g. "res://assets/tiles/"). Defaults to "res://". */
  resPath?: string
  /** Native tile width/height in pixels (8, 16, 24, 32, 48, 64). */
  tileSize: number
  /** Integer upscale applied to the exported PNG (default 1). */
  scale?: number
  /** Total columns in the tileset sheet. */
  columns: number
  /** Total rows in the tileset sheet. */
  rows: number
  /** Non-empty tiles to register in TileSet (defaults to all cols × rows). */
  tiles?: GodotTileCoord[]
  /** Autotile peering-bit / bitmask rule layout to emit (default 'none' = atlas only). */
  autotile?: GodotAutotileMode
  /** Godot terrain / tileset name (default 'Terrain'). */
  terrainName?: string
  /** Optional RGB color tuple [r, g, b] in 0..1 for the Godot 4 editor terrain badge. */
  terrainColor?: [number, number, number]
  /** When true, emit full-tile solid physics collision shapes on every registered tile. */
  includeCollision?: boolean
}

/** Normalize a Godot `res://` folder path prefix safely (always starts with `res://` and ends with `/`). */
export function normalizeGodotResPath(rawPath?: string): string {
  const cleaned = (rawPath ?? '')
    .replace(/[\r\n"]/g, '')
    .replace(/\\/g, '/')
    .trim()
  if (!cleaned || cleaned === 'res://' || cleaned === '/') return 'res://'
  const withoutScheme = cleaned.startsWith('res://') ? cleaned.slice('res://'.length) : cleaned
  const trimmed = withoutScheme.replace(/^\/+|\/+$/g, '')
  return trimmed ? `res://${trimmed}/` : 'res://'
}

// 8-bit neighbor flags matching standard 3×3 minimal / 47-tile blob bitmasks
const BIT_N = 1
const BIT_NE = 2
const BIT_E = 4
const BIT_SE = 8
const BIT_S = 16
const BIT_SW = 32
const BIT_W = 64
const BIT_NW = 128

// Godot 4 TileSet.CellNeighbor peering-bit property names in canonical order
const PEERING_BIT_ORDER: ReadonlyArray<{ bit: number; prop: string }> = [
  { bit: BIT_E, prop: 'right_side' },
  { bit: BIT_SE, prop: 'bottom_right_corner' },
  { bit: BIT_S, prop: 'bottom_side' },
  { bit: BIT_SW, prop: 'bottom_left_corner' },
  { bit: BIT_W, prop: 'left_side' },
  { bit: BIT_NW, prop: 'top_left_corner' },
  { bit: BIT_N, prop: 'top_side' },
  { bit: BIT_NE, prop: 'top_right_corner' },
]

// 3×3 Platformer (9-slice) peering-bit masks indexed by (row * 3 + col)
const BASIC_3X3_MASKS: readonly number[] = [
  // Row 0: Top-Left, Top, Top-Right
  BIT_E | BIT_SE | BIT_S,
  BIT_E | BIT_SE | BIT_S | BIT_SW | BIT_W,
  BIT_S | BIT_SW | BIT_W,
  // Row 1: Left, Center, Right
  BIT_N | BIT_NE | BIT_E | BIT_SE | BIT_S,
  BIT_N | BIT_NE | BIT_E | BIT_SE | BIT_S | BIT_SW | BIT_W | BIT_NW,
  BIT_N | BIT_S | BIT_SW | BIT_W | BIT_NW,
  // Row 2: Bottom-Left, Bottom, Bottom-Right
  BIT_N | BIT_NE | BIT_E,
  BIT_N | BIT_NE | BIT_E | BIT_W | BIT_NW,
  BIT_N | BIT_W | BIT_NW,
]

/**
 * Canonical 47-tile 3×3 Minimal Blob bitmask table (diagonal corners are only
 * enabled when both adjacent cardinal sides are present).
 * Index 0..46 covers every valid 3×3 minimal neighbor combination.
 */
export const BLOB_47_MASKS: readonly number[] = [
  // 0 cardinal sides (1)
  0,
  // 1 cardinal side (4)
  BIT_N,
  BIT_E,
  BIT_S,
  BIT_W,
  // 2 opposite cardinal sides (2)
  BIT_N | BIT_S,
  BIT_E | BIT_W,
  // 2 adjacent cardinal sides (8)
  BIT_N | BIT_E,
  BIT_N | BIT_E | BIT_NE,
  BIT_E | BIT_S,
  BIT_E | BIT_S | BIT_SE,
  BIT_S | BIT_W,
  BIT_S | BIT_W | BIT_SW,
  BIT_W | BIT_N,
  BIT_W | BIT_N | BIT_NW,
  // 3 cardinal sides (16)
  BIT_N | BIT_E | BIT_S,
  BIT_N | BIT_E | BIT_S | BIT_NE,
  BIT_N | BIT_E | BIT_S | BIT_SE,
  BIT_N | BIT_E | BIT_S | BIT_NE | BIT_SE,
  BIT_E | BIT_S | BIT_W,
  BIT_E | BIT_S | BIT_W | BIT_SE,
  BIT_E | BIT_S | BIT_W | BIT_SW,
  BIT_E | BIT_S | BIT_W | BIT_SE | BIT_SW,
  BIT_S | BIT_W | BIT_N,
  BIT_S | BIT_W | BIT_N | BIT_SW,
  BIT_S | BIT_W | BIT_N | BIT_NW,
  BIT_S | BIT_W | BIT_N | BIT_SW | BIT_NW,
  BIT_W | BIT_N | BIT_E,
  BIT_W | BIT_N | BIT_E | BIT_NE,
  BIT_W | BIT_N | BIT_E | BIT_NW,
  BIT_W | BIT_N | BIT_E | BIT_NE | BIT_NW,
  // 4 cardinal sides (16)
  BIT_N | BIT_E | BIT_S | BIT_W,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SE,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SE,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SE | BIT_SW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SE | BIT_SW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SE | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SE | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SW | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SW | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_SE | BIT_SW | BIT_NW,
  BIT_N | BIT_E | BIT_S | BIT_W | BIT_NE | BIT_SE | BIT_SW | BIT_NW,
]

/**
 * Scan a composited RGBA buffer and return all grid cells that contain at
 * least one visible pixel (`alpha > 0`), in row-major order.
 */
export function detectNonEmptyTiles(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  tileSize: number,
): GodotTileCoord[] {
  const cols = Math.floor(width / tileSize)
  const rows = Math.floor(height / tileSize)
  const out: GodotTileCoord[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let hasOpaque = false
      const y0 = row * tileSize
      const x0 = col * tileSize
      outer: for (let dy = 0; dy < tileSize; dy++) {
        const rowOff = (y0 + dy) * width
        for (let dx = 0; dx < tileSize; dx++) {
          if ((rgba[(rowOff + x0 + dx) * 4 + 3] ?? 0) > 0) {
            hasOpaque = true
            break outer
          }
        }
      }
      if (hasOpaque) out.push({ col, row })
    }
  }
  return out
}

function maskForTile(
  mode: GodotAutotileMode,
  col: number,
  row: number,
  columns: number,
  seqIndex: number,
): number | null {
  if (mode === 'none') return null
  if (mode === '3x3-basic') {
    if (col < 3 && row < 3) {
      return BASIC_3X3_MASKS[row * 3 + col] ?? null
    }
    return null
  }
  if (mode === 'wang-16') {
    const idx = row * columns + col
    if (idx < 0 || idx > 15) return null
    // 4-bit cardinal mask: N=1, E=2, S=4, W=8 -> map onto 8-bit neighbor flags
    let mask = 0
    if (idx & 1) mask |= BIT_N
    if (idx & 2) mask |= BIT_E
    if (idx & 4) mask |= BIT_S
    if (idx & 8) mask |= BIT_W
    return mask
  }
  if (mode === 'blob-47') {
    if (seqIndex < 0 || seqIndex >= BLOB_47_MASKS.length) return null
    return BLOB_47_MASKS[seqIndex] ?? null
  }
  return null
}

// Godot 3 TileSet::AutotileBindings 3×3 grid bits (BIND_CENTER is always set)
const G3_BIND_TOPLEFT = 1
const G3_BIND_TOP = 2
const G3_BIND_TOPRIGHT = 4
const G3_BIND_LEFT = 8
const G3_BIND_CENTER = 16
const G3_BIND_RIGHT = 32
const G3_BIND_BOTTOMLEFT = 64
const G3_BIND_BOTTOM = 128
const G3_BIND_BOTTOMRIGHT = 256

function toGodot3Bitmask(mask8: number): number {
  let g3 = G3_BIND_CENTER
  if (mask8 & BIT_NW) g3 |= G3_BIND_TOPLEFT
  if (mask8 & BIT_N) g3 |= G3_BIND_TOP
  if (mask8 & BIT_NE) g3 |= G3_BIND_TOPRIGHT
  if (mask8 & BIT_W) g3 |= G3_BIND_LEFT
  if (mask8 & BIT_E) g3 |= G3_BIND_RIGHT
  if (mask8 & BIT_SW) g3 |= G3_BIND_BOTTOMLEFT
  if (mask8 & BIT_S) g3 |= G3_BIND_BOTTOM
  if (mask8 & BIT_SE) g3 |= G3_BIND_BOTTOMRIGHT
  return g3
}

/**
 * Generate a native Godot 3.x `TileSet` (`.tres`, `format=2`) resource
 * compatible with Godot 3.2–3.6 `TileMap`, including `bitmask_flags` autotile
 * rules and optional full-tile `ConvexPolygonShape2D` physics collisions.
 */
export function generateGodot3TileSetTres(options: GodotTileSetTresInput): string {
  const {
    sheetFilename,
    resPath,
    tileSize,
    scale = 1,
    columns,
    rows,
    autotile = 'none',
    terrainName = 'Terrain',
    includeCollision = false,
  } = options

  const scaledTile = Math.max(1, Math.round(tileSize * scale))
  const sheetW = Math.max(scaledTile, Math.max(1, columns) * scaledTile)
  const sheetH = Math.max(scaledTile, Math.max(1, rows) * scaledTile)
  const safeName = (terrainName.trim() || 'Terrain').replace(/"/g, '\\"')
  const texPath = `${normalizeGodotResPath(resPath)}${sheetFilename}`
  const tiles: GodotTileCoord[] =
    options.tiles && options.tiles.length > 0
      ? options.tiles
      : Array.from({ length: Math.max(0, rows * columns) }, (_, i) => ({
          col: i % Math.max(1, columns),
          row: Math.floor(i / Math.max(1, columns)),
        }))

  const bitmaskEntries: string[] = []
  if (autotile !== 'none') {
    tiles.forEach((tile, seqIndex) => {
      const mask = maskForTile(autotile, tile.col, tile.row, columns, seqIndex)
      if (mask !== null) {
        bitmaskEntries.push(`Vector2( ${tile.col}, ${tile.row} ), ${toGodot3Bitmask(mask)}`)
      }
    })
  }

  const hasAutotile = autotile !== 'none' && bitmaskEntries.length > 0
  const hasShapes = includeCollision && tiles.length > 0
  const loadSteps = hasShapes ? 3 : 2
  const iconTile = tiles[0] ?? { col: 0, row: 0 }

  let out = `[gd_resource type="TileSet" load_steps=${loadSteps} format=2]\n\n`
  out += `[ext_resource path="${texPath}" type="Texture" id=1]\n\n`
  if (hasShapes) {
    out += `[sub_resource type="ConvexPolygonShape2D" id=1]\n`
    out += `points = PoolVector2Array( 0, 0, ${scaledTile}, 0, ${scaledTile}, ${scaledTile}, 0, ${scaledTile} )\n\n`
  }

  out += `[resource]\n`
  out += `0/name = "${safeName}"\n`
  out += `0/texture = ExtResource( 1 )\n`
  out += `0/tex_offset = Vector2( 0, 0 )\n`
  out += `0/modulate = Color( 1, 1, 1, 1 )\n`
  out += `0/region = Rect2( 0, 0, ${sheetW}, ${sheetH} )\n`
  // Godot 3 TileSet::TileMode: 1 = AUTO_TILE, 2 = ATLAS_TILE
  out += `0/tile_mode = ${hasAutotile ? 1 : 2}\n`
  // Godot 3 TileSet::BitmaskMode: 1 = BITMASK_3X3_MINIMAL
  out += `0/autotile/bitmask_mode = 1\n`
  out += `0/autotile/bitmask_flags = [ ${bitmaskEntries.join(', ')} ]\n`
  out += `0/autotile/icon_coordinate = Vector2( ${iconTile.col}, ${iconTile.row} )\n`
  out += `0/autotile/tile_size = Vector2( ${scaledTile}, ${scaledTile} )\n`
  out += `0/autotile/spacing = 0\n`
  out += `0/autotile/occluder_map = [  ]\n`
  out += `0/autotile/navpoly_map = [  ]\n`
  out += `0/autotile/priority_map = [  ]\n`
  out += `0/autotile/z_index_map = [  ]\n`
  out += `0/occluder_offset = Vector2( 0, 0 )\n`
  out += `0/navigation_offset = Vector2( 0, 0 )\n`
  out += `0/shape_offset = Vector2( 0, 0 )\n`
  out += `0/shape_transform = Transform2D( 1, 0, 0, 1, 0, 0 )\n`
  if (hasShapes) {
    const shapeBlocks = tiles.map(
      (t) =>
        `{\n"autotile_coord": Vector2( ${t.col}, ${t.row} ),\n"one_way": false,\n"one_way_margin": 1.0,\n"shape": SubResource( 1 ),\n"shape_transform": Transform2D( 1, 0, 0, 1, 0, 0 )\n}`,
    )
    out += `0/shapes = [ ${shapeBlocks.join(', ')} ]\n`
  } else {
    out += `0/shapes = [  ]\n`
  }
  out += `0/z_index = 0\n`
  return out
}

/**
 * Generate a native Godot `TileSet` (`.tres`) resource referencing the exported
 * tileset PNG. Emits Godot 4.x (`format=3`) by default, or Godot 3.x (`format=2`)
 * when `godotVersion === '3'`, with optional autotile rules, full-tile physics
 * collision shapes, and custom `res://` resource folder path.
 */
export function generateGodot4TileSetTres(options: GodotTileSetTresInput): string {
  if (options.godotVersion === '3') {
    return generateGodot3TileSetTres(options)
  }

  const {
    sheetFilename,
    resPath,
    tileSize,
    scale = 1,
    columns,
    rows,
    autotile = 'none',
    terrainName = 'Terrain',
    terrainColor = [0.22, 0.74, 0.65],
    includeCollision = false,
  } = options

  const scaledTile = Math.max(1, Math.round(tileSize * scale))
  const half = scaledTile / 2
  const safeName = (terrainName.trim() || 'Terrain').replace(/"/g, '\\"')
  const texPath = `${normalizeGodotResPath(resPath)}${sheetFilename}`
  const tiles: GodotTileCoord[] =
    options.tiles && options.tiles.length > 0
      ? options.tiles
      : Array.from({ length: Math.max(0, rows * columns) }, (_, i) => ({
          col: i % Math.max(1, columns),
          row: Math.floor(i / Math.max(1, columns)),
        }))

  let out = `[gd_resource type="TileSet" load_steps=3 format=3]\n\n`
  out += `[ext_resource type="Texture2D" path="${texPath}" id="1_tex"]\n\n`
  out += `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_1"]\n`
  out += `texture = ExtResource("1_tex")\n`
  out += `texture_region_size = Vector2i(${scaledTile}, ${scaledTile})\n`

  let hasTerrainTiles = false
  tiles.forEach((tile, seqIndex) => {
    const key = `${tile.col}:${tile.row}/0`
    out += `${key} = 0\n`
    if (includeCollision) {
      out += `${key}/physics_layer_0/polygon_0/points = PackedVector2Array(${-half}, ${-half}, ${half}, ${-half}, ${half}, ${half}, ${-half}, ${half})\n`
    }
    const mask = maskForTile(autotile, tile.col, tile.row, columns, seqIndex)
    if (mask !== null) {
      hasTerrainTiles = true
      out += `${key}/terrain_set = 0\n`
      out += `${key}/terrain = 0\n`
      for (const { bit, prop } of PEERING_BIT_ORDER) {
        if ((mask & bit) !== 0) {
          out += `${key}/terrains_peering_bit/${prop} = 0\n`
        }
      }
    }
  })

  out += `\n[resource]\n`
  out += `tile_size = Vector2i(${scaledTile}, ${scaledTile})\n`
  if (includeCollision && tiles.length > 0) {
    out += `physics_layer_0/collision_layer = 1\n`
  }
  if (autotile !== 'none' && hasTerrainTiles) {
    // Godot 4 TileSet.TerrainMode: 0 = MATCH_CORNERS_AND_SIDES, 2 = MATCH_SIDES
    const terrainMode = autotile === 'wang-16' ? 2 : 0
    out += `terrain_set_0/mode = ${terrainMode}\n`
    out += `terrain_set_0/terrain_0/name = "${safeName}"\n`
    out += `terrain_set_0/terrain_0/color = Color(${terrainColor[0]}, ${terrainColor[1]}, ${terrainColor[2]}, 1)\n`
  }
  out += `sources/0 = SubResource("TileSetAtlasSource_1")\n`
  return out
}

export const generateGodotTileSetTres = generateGodot4TileSetTres
