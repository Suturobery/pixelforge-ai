# PixelForge AI — Overview

## What it is

PixelForge AI is a desktop pixel-art editor with frame-by-frame animation, layers, a
deterministic motion composer, procedural VFX and game-ready export. Alongside the canvas it
runs a local [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server, so an AI
assistant in your own IDE can read the project, draw, animate and export — as undoable edits on
the same document you are editing.

The original product promise, from the project plan:

> "Generate a character, animate it, correct the pixels, and export game-ready assets — inside
> one desktop workspace."

The product has since changed how the "generate" part works. See [The AI model](#the-ai-model).

## Who it is for

| User | Primary need | Example outcome |
| --- | --- | --- |
| Solo game developer | Produce playable assets quickly | A 32×32 NPC with idle and walk loops |
| Pixel artist | Keep precise control over pixels | Edit generated poses with layers and tools |
| AI-assisted developer | Automate repetitive asset work | Ask an IDE agent to build and export a sprite sheet |

## The AI model

PixelForge has **no in-app image generation and no API-key settings**. The code calls this a
"subscription-only product": reasoning happens in the artist's own IDE (**Cursor, Claude Code,
Codex, Windsurf, Antigravity**, or any MCP client) and reaches the editor through local MCP.
Concretely, the "AI" side is three pieces:

1. **External IDE agents over MCP.** The agent reasons; PixelForge executes. Every tool call
   runs on the editor's CommandBus, so agent edits are visible on the canvas and undoable with
   Ctrl+Z. There is no `generate_sprite` tool and none is planned.
2. **Second Brain (deterministic).** A prompt interpreter (typo correction, shorthand
   expansion, intent detection, tool recommendations), a local preference memory, an asset
   brief builder and a task board that hands work to connected agents. No model call is made.
3. **Knowledge base.** Pixel-art craft guidance shipped with the MCP server, which agents read
   with `get_knowledge` before drawing.

Images made elsewhere can still come in: the Reference panel cleans imported images
(**PNG, JPG/JPEG, WebP, GIF, BMP, or AVIF**) offline (grid snap, background removal, OKLab
palette mapping, auto-centering to any canvas size 16×16–256×256) and adds them as editable layers.

Details: [AI and agents](ai-agents.md), [Knowledge base](knowledge-base.md).

## Features

### Canvas and drawing

- Canvas from 16×16 up to 256×256 pixels, zoom 25% to 6400%, dynamic safe-area auto-fit &
  auto-centering (`0` / `Ctrl+0`), viewport-bounded canvas rendering, pixel grid, checkerboard.
- 13 tools: pencil (`B`), eraser (`E`), fill (`G`, with ordered dither option), shade brush (`H`),
  Bayer dither gradient (`V`), line (`L`), rectangle (`R`), ellipse (`C`), pixel-perfect editable
  vectors (`N`), marquee (`M`), magic wand (`U`), eyedropper (`I`), move (`K`).
- Brush size, square or round brush, and a custom brush saved from a selection.
- Symmetry drawing (mirror X and mirror Y), 3×3 seamless tiled wrap (`W`), pixel-perfect strokes.
- **Tileset Stamp Picker & 2-Layer Level Mockup Theater:** tile snap and tile stamp with
  **6 tile sizes (`8, 16, 24, 32, 48, 64` px)**, Rotate 90° CW (`Q`), Flip H/V, live auto-sync
  brush, 2-layer room (**Ground** + **Props Overlay**), 40-step room undo/redo, animated tiles,
  Bake to Clip, and PNG export.
- **Non-Destructive Live FX:** stackable per-layer 1px Solid / hue-shifted **Sel-Out** outlines,
  drop shadows, and OKLab color/skin remaps.
- Marquee selection with copy, cut, paste, delete, nudge, flip, rotate and scaling (free drag
  or to an exact width and height).
- Onion skinning of up to 3 previous and 3 next frames, with tint and opacity.
- **8 Starter Sprite Templates**, **1-Click Sprite Skins** (8 presets), **Automatic Hue Shifter**,
  and **Clips Contact Sheet** (`Shift+C`).

### Layers

- A layer stack per clip, with per-frame cels.
- Linked layers: share one cel across all frames of a clip (for backgrounds, shadows, or static props).
- Visibility, opacity, paint lock, and blend modes (normal, multiply, screen, overlay, darken,
  lighten).
- Add, duplicate, delete, merge down, reorder. Deletes go to a project trash (20 entries).

### Animation

- Named clips (idle, walk, attack…) with their own layer stack, 1–60 fps, loop on or off, and
  forward, reverse or ping-pong playback.
- Animation tags: label frame ranges (e.g. idle, walk, attack) directly on the timeline.
- Per-frame duration overrides.
- Timeline with drag-and-drop reordering, duplicate, copy, delete, tags popover and scrubber.
- Import a PNG sequence as an animated clip.
- Floating preview that mirrors the shared playback clock.
- Game-ready export: sprite sheet with JSON metadata, animated GIF, and Godot 4 `SpriteFrames` (`.tres`) resources.

### Motion Composer

Tag body parts as regions on a layer, pick a preset — idle, walk, run, attack, jump, spin,
duck, hurt, swim or death — preview the generated frames, then accept them as one undoable
step. Composition is deterministic: same sprite, parts and offsets give identical pixels.

### VFX

Procedural pixel-art effects from the `pixelfx` library (fire, explosions, ice, lightning,
arcane, nature, UI, pickups…), rendered deterministically from a seed into a new clip.

### Palettes and Style Lock

- A project palette, four built-in presets (`forge16`, `pico8`, `sweetie16`, `gray8`), palette
  harvesting from any image, and clipboard share codes (`PF1-…`).
- A library of 2006 named palettes that agents can search and apply.
- **Style Lock**: a per-project style contract (art direction, camera angle, lighting, outline,
  palette policy, transparent background, notes, up to 6 reference frames, prefer/avoid cues)
  shared with connected agents and used by technical validation.

### Reference

- A floating reference image you can draw under, with opacity, mirror, palette quantization and resize.
- Offline image cleaning (**PNG, JPG/JPEG, WebP, GIF, BMP, AVIF**) fitted & centered to **any**
  canvas size (16×16–256×256): pixel-grid detection & snapping, background removal (preserving dark
  outlines on transparent PNGs), OKLab palette mapping, with an original-versus-cleaned review and
  technical checks.
- A sketch pack export (`sketch.png`, `study.png`, `prompt.txt`, optional
  `style-reference.png`) for finishing a rough sketch with an external model.

### Export

- PNG frames, sprite sheet (strip or grid layout), **Master Atlas** (all clips packed together),
  animated GIF, **Speedpaint Timelapse (`GIF` & `WebM`)**, **Aseprite JSON** (Unity / Phaser /
  PixiJS), and **Godot 4 `SpriteFrames` (`.tres`)**.
- Nearest-neighbour scale `1×`, `2×`, `4×`, `8×`, or `16×`; the source document is never rescaled.
- A JSON metadata sidecar per sheet (version 2) with frame rectangles, playback order and a
  Godot-friendly block. See [Export metadata schema](export-metadata.md).
- Deterministic: the same document and options produce byte-identical output.
- **Aseprite import:** drag-and-drop `.ase` / `.aseprite` files with layers, timings, tags, and palettes preserved.

### Files

- Native `.pixelforgeproj` files on desktop: atomic saves, embedded history journal,
  autosave, rolling backups and crash recovery prompts.
- In a plain browser the studio saves to a local SQLite database instead.
- Recent files, backup snapshots, last-session restore.

### Agents

- A loopback-only MCP server with **1-Click IDE Auto-Setup** (**Cursor, Claude Code, Codex,
  Windsurf, Antigravity**), 6-word pairing codes, permission tiers (`L0`/`L1`/`L2`), rate limits
  and an audit log.
- **111 Full Studio tools** / **28 Compact ("Token-Saver") tools** with live profile switching
  (`notifications/tools/list_changed`) and **Auto-Eyes** (`Full` & `Eco` modes): reading,
  painting, pixel-accurate auto-centered image import, animation, motion, VFX, tilesets, level
  mockups, vectors, palettes, Aseprite import, Godot/Atlas export, macros and batch transactions.
- Live AI brush cursor, progressive pixel reveal, **Hold `Before`**, and draggable **Before/After
  Wipe Slider (`Split`)** directly on the canvas.
- An Agent Console to run the same tools by hand in the app.
- A task board for handing work to IDE agents, gated to the project it was queued for.
- Human artwork review in the Brain panel: native-size and animated proof, craft checks,
  approval, and project-bound revision requests.
- Asset set consistency checks before batch export and via `validate_asset_set` for IDE agents.

### Desktop shell

- Cross-platform Electron app (**Windows `.exe`, macOS `.dmg`/`.zip`, Linux `.AppImage`**) with a
  sandboxed renderer, a bundled renderer server and a supervised MCP sidecar — no terminal needed.
- Versioned settings file, native file dialogs, and in-app GitHub Release update checks & manual download.

## What is not included

These are absent from the code today, not merely turned off:

- Image generation from a prompt, paid tools, API-key settings, spend limits.
- Accounts, cloud sync, marketplace or collaboration.
- Skeleton rigging, interpolation or 3D-to-pixel workflows.
- Commercial code signing for installers (see [`CODE_SIGNING.md`](../CODE_SIGNING.md)).

## Components and versions

| Component | Path | Stack | Version |
| --- | --- | --- | --- |
| Desktop shell | `apps/desktop` | Electron 45, electron-builder 25.1.8, electron-updater 6.8.11 | `0.9.12` |
| Editor UI (renderer) | `src/` | Next.js 16.4.6, React 19, Tailwind CSS 4, Zustand 5, Radix UI | `0.9.12` (root `package.json`) |
| Editor core | `packages/core` | Pure TypeScript, zero dependencies | `@pixelforge/core` `0.9.12` |
| MCP server | `mini-services/mcp-server` | Bun, `@modelcontextprotocol/server` 2.4.0, zod 4 | `@pixelforge/mcp-server` `1.0.0` |
| Database | `prisma/schema.prisma` | SQLite through Prisma 6.11 | — |

The desktop, renderer, and core package manifests (plus `CORE_VERSION`) are unified at `0.9.12`;
the MCP server package has its own `1.0.0` manifest version.

## Quick start

### Use the web studio in a browser

```bash
bun install
bun run dev          # studio on http://localhost:3000
bun run mcp:dev      # MCP server on http://127.0.0.1:3030
```

On Windows, `start-pixelforge.cmd` starts both in minimized windows. In a browser the studio
saves to SQLite and has no native file dialogs.

### Use the desktop app in development

```bash
bun install
cd mini-services/mcp-server && bun install --frozen-lockfile && cd ../..
cd apps/desktop && npm ci && cd ../..
bun run dev          # terminal 1: renderer on :3000
bun run desktop:dev  # terminal 2: compiles main and preload, launches Electron
```

In development the shell loads the dev server and adopts an MCP server already running on
port 3030, or starts one itself.

### Build an installer

```bash
cd apps/desktop
npm run dist
```

This compiles the shell, builds and stages the renderer, compiles the MCP sidecar from current
source and runs electron-builder. Installers land in `apps/desktop/release/` as
`PixelForge-AI-Setup-<version>.exe` (Windows), `PixelForge-AI-<version>-<arch>.dmg`/`.zip`
(macOS), or `PixelForge-AI-<version>-<arch>.AppImage` (Linux). See
[Desktop app](desktop-app.md#packaging-and-release).

## Repository map

| Path | Contents |
| --- | --- |
| `apps/desktop` | Electron main, preload, shared bridge types, settings store, 1-click IDE installer, MCP supervisor, embedded renderer server, packaging config |
| `src` | The Next.js editor: `app` (page and API routes), `components/pixelforge`, `lib/pixelforge` |
| `packages/core` | `@pixelforge/core`: document model, CommandBus, pixel ops, vectors, Live FX, tilesets, history, persistence, Aseprite import, export, motion, normalize-v2, tests |
| `mini-services/mcp-server` | MCP server source, its tests, the knowledge base, stdio proxy, live client test scripts |
| `prisma`, `src/lib/db.ts` | SQLite schema and Prisma client |
| `scripts` | Seed, audit and benchmark scripts, CI and smoke orchestrators, packaging helpers |
| `tests` | Root-level tests (web persistence, hardening, viewport/pixel conversion, Brain, IDE guide, MCP review) |
| `.github/workflows` | CI (`ci.yml`) and multi-OS release automation (`release.yml`) |
| `db` | Local runtime data in development: SQLite database, MCP data, task board |
| `sprite-review` | Sample projects and review images (straw hat, watering farmer) |

Three dependency trees are installed separately: root (bun), `mini-services/mcp-server` (bun)
and `apps/desktop` (npm). They are not a workspace.

## History

For the complete release history through `v0.9.12`, see [`CHANGELOG.md`](../CHANGELOG.md). Major milestones:

| Version | What landed |
| --- | --- |
| `0.1.x`–`0.2.x` | Embedded knowledge skill system, palette library, MCP SDK v2 migration, removal of legacy in-app AI providers, task-board project gating |
| `0.3.x`–`0.5.x` | Starter Sprite Templates, 1-Click Sprite Skins, Hero Style Anchor, Pixel-Perfect Editable Vectors, Non-Destructive Live FX, Tileset Picker & Level Mockup, Clips Contact Sheet, Aseprite import, Godot 4 `.tres` & Master Atlas export |
| `0.6.x`–`0.8.x` | Live AI Co-Pilot brush cursor & progressive reveal, Before/After Wipe Slider, Auto-Eyes & Surgical Vision, 1-Click IDE Auto-Setup, Full Studio 111-tool MCP catalog |
| `0.9.x` | Universal Token-Saver Compact Mode (28 vs 111 tools), Auto-Eyes Eco Mode, Speedpaint Timelapse (`GIF`/`WebM`), multi-OS GitHub Releases, built-in searchable Guide, Godot 3.x/4.x TileSet (`.tres`) export with autotile & physics collisions, virtualized Tileset Picker & Theater, in-dialog Export clip picker, Timeline many-frames jump/scroll UX, 53-item performance/stability audit, new **Pixel Anvil** brand & icon kit, and resilient desktop updater with automated changelog release notes |

## Status and known notes

- Official releases are built automatically for **Windows, macOS, and Linux** via
  `.github/workflows/release.yml` with GitHub auto-update manifests attached. Installers are
  currently unsigned (see [`CODE_SIGNING.md`](../CODE_SIGNING.md)); local `npm run dist` runs
  without `GH_REPO` set `publish: null`.
- `apps/desktop/resources/renderer/.env` (if present locally in dev) is inert at runtime because
  the packaged renderer server sets `DATABASE_URL` explicitly at launch.
