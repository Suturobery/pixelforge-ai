<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/brand/pixelforge-lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/images/brand/pixelforge-lockup-light.svg" />
    <img alt="PixelForge AI" src="docs/images/brand/pixelforge-lockup-dark.svg" width="380" />
  </picture>
</p>

### Local-first pixel art, animation, tileset & VFX studio with a live AI Co-Pilot

Use the AI IDE subscriptions you already pay for (**Cursor, Claude Code, Codex, Windsurf, Antigravity**) to paint, animate, and review directly on your live pixel canvas — **100% local, deterministic, and open source.**

<p>
  <a href="./LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-14b8a6.svg?style=flat-square"></a>
  <a href="https://github.com/Suturobery/pixelforge-ai/releases/latest"><img alt="Latest Release" src="https://img.shields.io/github/v/release/Suturobery/pixelforge-ai?style=flat-square&color=14b8a6&label=download"></a>
  <a href="https://github.com/Suturobery/pixelforge-ai/releases"><img alt="Total Downloads" src="https://img.shields.io/github/downloads/Suturobery/pixelforge-ai/total?style=flat-square&color=0ea5e9&label=downloads"></a>
  <a href="https://github.com/Suturobery/pixelforge-ai/actions/workflows/ci.yml"><img alt="CI Build Status" src="https://img.shields.io/github/actions/workflow/status/Suturobery/pixelforge-ai/ci.yml?style=flat-square&label=build"></a>
  <img alt="Platform: Windows | macOS | Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-334155.svg?style=flat-square">
  <a href="./CONTRIBUTING.md"><img alt="PRs Welcome" src="https://img.shields.io/badge/PRs-welcome-10b981.svg?style=flat-square"></a>
  <a href="https://discord.gg/2f5MvmAqF"><img alt="Discord Community" src="https://img.shields.io/badge/Discord-Join%20Community-5865F2?style=flat-square&logo=discord&logoColor=white"></a>
  <a href="https://paypal.me/Jaysu386"><img alt="Sponsor via PayPal" src="https://img.shields.io/badge/Sponsor-PayPal-00457C?style=flat-square&logo=paypal&logoColor=white"></a>
  <a href="https://m8ven.ai/mcp/suturobery/pixelforge-ai?s=readme"><img alt="M8ven Score" src="https://m8ven.ai/badge/mcp/suturobery/pixelforge-ai"></a>
</p>

![PixelForge AI — Full Dark Studio Workspace (Canvas, Timeline, Layers, Live Preview & Built-In pixelfx VFX)](docs/images/studio-workspace.png)

<p>
  <img alt="PixelForge AI — Live Animations: 32x32 Bow + Arcane VFX, Slime Bounce + Rune VFX, and Built-in pixelfx Portal VFX" src="docs/images/live-animations.gif">
</p>

![PixelForge AI — Starter Templates & 1-Click Sprite Skins](docs/images/pixelforge-showcase.png)

</div>

---

## Inside the Desktop App

Real screenshots captured directly from the PixelForge AI Desktop Studio (click any image for full resolution):

| Desktop 1-Click IDE Setup & Token-Saver | VFX Studio (244 Built-In `pixelfx`) |
| :---: | :---: |
| ![Settings — AI Connection, Token-Saver & 1-Click IDE Setup](docs/images/app-ai-settings.png) | ![VFX Studio — 244 Procedural pixelfx Effects & Back+Front Layers](docs/images/app-vfx-studio.png) |
| **Speedpaint Timelapse Theater (`GIF` & `WebM`)** | **Game Engine Export (`Godot 4 .tres`, `Master Atlas`, `Aseprite JSON`)** |
| ![Speedpaint Timelapse Export Theater](docs/images/app-timelapse-dialog.png) | ![Export Assets — Sprite Sheet, Master Atlas, GIF & Godot 4 .tres](docs/images/app-export-dialog.png) |

<details>
<summary><strong>🧱 Click to view Tileset Stamp Picker & 2-Layer Level Mockup UI screenshot</strong></summary>
<br />

![Tileset Picker & 2-Layer Level Mockup Room UI](docs/images/app-tiles-studio.png)

</details>

---

## Download

Get the latest desktop installer for **Windows** (`.exe`), **macOS** (`arm64.dmg` / `.zip`), or **Linux** (`.AppImage`) from **[GitHub Releases](https://github.com/Suturobery/pixelforge-ai/releases/latest)**.

Desktop builds bundle the studio and local MCP sidecar automatically (no terminal needed) and include manual-download Software Updates with in-app **"What's New"** release notes.

> **Unsigned indie builds:** Releases are built transparently via GitHub Actions and are currently unsigned, so Windows SmartScreen or macOS Gatekeeper may show a first-run prompt. See **[CODE_SIGNING.md](CODE_SIGNING.md)** for quick instructions (or build from source below).

---

## 60-Second Setup

```text
PixelForge Desktop App  ──►  1-Click IDE Setup (Local 127.0.0.1 MCP)  ──►  Your IDE Agent Paints Live
```

1. **Install & open PixelForge AI** from [GitHub Releases](https://github.com/Suturobery/pixelforge-ai/releases/latest) (no terminal or API keys needed).
2. Open **Settings → AI Connection** and click **Connect** next to your IDE (**Cursor, Claude Code, Codex, Windsurf, or Antigravity**), then reload/restart your IDE once.
3. **Ask your IDE agent to paint!** Watch the live 60fps AI brush cursor work on your canvas, compare with the **Before/After Wipe Slider (`Split`)**, press `Ctrl+Z` anytime, or click **Timelapse** to export a GIF/WebM speedpaint.

### Example Prompts to Try

- *"Create a 32×32 knight sprite with a 4-frame idle and 6-frame walk cycle, then export a Godot 4 `.tres` SpriteFrames file."*
- *"Generate a Fire skin and an Ice skin from my active sprite and check frame alignment with `compare_frames_png`."*
- *"Add a 1px hue-shifted Sel-Out outline Live FX and a seeded fire-slash VFX clip."*
- *"Build an 8×6 2-layer dungeon mockup room from my tileset (Ground + Props) and bake the animated torch frames to a clip."*
- *"Import and clean this external concept JPG/WebP into our project palette on a new layer."*

---

## Why PixelForge AI?

| Capability | PixelForge AI | Traditional Pixel Editors | Cloud AI Image Generators |
| :--- | :---: | :---: | :---: |
| **Live AI Co-Pilot via your existing IDE subscription** | ✅ Local MCP (`127.0.0.1`) | ❌ | ❌ Paid cloud credits / API keys |
| **Token-Saver Mode (28 Compact vs 111 Full tools)** | ✅ Universal across all IDEs | — | — |
| **True pixel-by-pixel editable layers & `Ctrl+Z` undo** | ✅ Native layers + vectors | ✅ | ❌ Flat raster output / mixels |
| **Before/After Wipe Slider & 1-Click Speedpaint Timelapse** | ✅ Built-in GIF & WebM | ❌ / plugins | ❌ |
| **Pixel-Perfect Vectors (`N`) + Non-Destructive Live FX** | ✅ Sel-Out, shadows, OKLab skins | Partial | ❌ |
| **Multi-Format Reference Cleanup (PNG/JPG/WebP/GIF/BMP)** | ✅ Offline grid-snap & palette lock | ❌ | ❌ |
| **Aseprite Import + Godot 4 `.tres` & Master Atlas Export** | ✅ Built-in | Partial | ❌ |

---

## Built for Both Beginners & Pixel Artists

### Live AI Artist Co-Pilot & Local MCP (No Cloud API Keys)

![Live AI Co-Pilot — Interactive Before/After Wipe Slider & Auto-Eyes Surgical Vision](docs/images/live-copilot-wipe.png)

- **Watch AI Paint Live:** Connected IDE agents paint onto the exact same canvas, layers, palette, and `Ctrl+Z` undo history you use by hand — with a 60fps moving AI brush cursor, progressive pixel reveal, corner focus brackets, and a live `+N px` pill.
- **Stay in Control & Show Off Your Process:** Use **Hold `Before`** or the draggable **Before/After Wipe Slider (`Split`)** right on the canvas, undo in 1 click, toggle **Pause AI** while you paint manually, draw a marquee selection so agents know *exactly* where to work (`artistContext`), and export your entire manual + AI painting session as a crisp **1-Click Speedpaint Timelapse (`GIF` or `WebM` video)**.
- **Auto-Eyes & Surgical Vision:** Every pixel-writing MCP tool automatically returns a zoomed gridded PNG plus a structured `visualCheck` (ASCII pixel map, bounds, floating fragments, symmetry %, and warnings). Plus `get_layer_png` (isolated layer), `get_region_png` (8× zoomed crop for eyes/details), and `compare_frames_png` (side-by-side frame/clip diff & ground-line check).
- **1-Click IDE Setup (111 MCP Tools):** Auto-detects **Cursor, Claude Code, Codex, Windsurf, and Antigravity** (with safe `.pixelforge.bak` backups, loopback `127.0.0.1` binding, revocable tokens, `L0`/`L1`/`L2` permission tiers, Godot 4 `.tres` export, Aseprite & auto-normalized PNG import, rollback snapshots, 2-layer level room composition, and live studio playback/focus controls).

### ⚡ Token-Saver MCP Mode (Universal Across All IDE Agents)

![Local MCP Architecture & Universal Token-Saver Mode — 28 Compact vs 111 Full Studio Tools](docs/images/mcp-token-saver.png)

Worried about AI IDE token budgets or tool-count limits? PixelForge AI includes a **server-side MCP Tool Profile** in **Settings → AI Connection** that works automatically with **every MCP IDE agent** (**Cursor, Claude Code, Codex, Windsurf, Antigravity, Cline, Zed**, etc.) — no per-IDE config edits needed:

| Mode | Active MCP Tools | Schema Footprint | Best For |
| :--- | :---: | :---: | :--- |
| **⚡ Compact Mode** | **28 Core Tools** | **~65% smaller** *(~3× lighter)* | Daily sprite drawing, templates, skins, Motion presets, VFX, vision checks, `batch`, and Godot/sheet export — fast & IDE tool-limit friendly |
| **🧰 Full Studio Mode** | **111 Tools** | **Full catalog** *(prompt-cached)* | Power workflows: tilesets, 2-layer level mockup rooms, editable vectors, Aseprite import, snapshots, macros, and live studio playback control |

- **Auto-Eyes Eco Mode:** Toggle **Eco Mode** in **Settings → AI Connection** to return compact spatial metrics & warnings on routine edits instead of attaching a zoomed PNG + ASCII grid on every step, while keeping `get_frame_png`, `get_region_png`, `get_layer_png`, and `compare_frames_png` ready on demand.
- **Live Switching:** Changing profiles broadcasts `notifications/tools/list_changed` to every connected IDE session immediately.

### Pixel Art, Animation, Tilesets & VFX Studio

![Animation Timeline & 244 Built-In Procedural pixelfx VFX](docs/images/vfx-animation-gallery.png)

![Tileset 2-Layer Level Mockup Theater, Non-Destructive Live FX & Pixel-Perfect Vectors](docs/images/tileset-level-mockup.png)

- **Pixel-Perfect Editable Vectors (`N`) & Live FX:** Draw crisp, zero-anti-aliasing lines, quadratic/cubic Bézier curves, rects, ellipses, and polygons with live draggable handles + 1-click Bake. Stack **Non-Destructive Live FX** (1px Solid or hue-shifted **Sel-Out** outlines, drop shadows, and OKLab skin/color remaps) across every frame.
- **Tileset Stamp Picker & 2-Layer Level Mockup Theater:** `8`–`64` px tiles with single-canvas virtualized sheet rendering (smooth even on 256×256 canvases), live brush sync, Rotate/Flip (`Q`), 2-layer rooms (**Ground** + **Overlay/Props**), 40-step room undo, hover ghost preview, animated multi-frame tiles, Bake to Clip, and PNG export.
- **Motion Composer & 244 Procedural VFX:** 10 deterministic body-part presets (`idle`, `walk`, `run`, `attack`, `jump`, `spin`, `duck`, `hurt`, `swim`, `death`) and seeded `pixelfx` VFX (`fire`, `lightning`, `explosion`, `portal`, `smoke`, and more).
- **Beginner-Friendly Head Starts:** 8 hand-crafted 16-bit **Starter Sprite Templates**, **1-Click Sprite Skins** (`Fire`, `Ice`, `Poison`, `Shadow`, `Royal Gold`, `Cyber`, `Retro GB`, `Stone`), **Automatic Hue Shifter**, 2,000+ curated palettes, **Second Brain** prompt interpreter & instant actions, **Hero Style Anchor**, and **Clips Contact Sheet** theater.

![Offline Multi-Format Reference Cleanup & 1-Click Speedpaint Timelapse Theater](docs/images/timelapse-reference.png)

- **Reference & Offline Image Cleanup:** Import **PNG, JPG/JPEG, WebP, GIF, BMP, or AVIF** (or drag-and-drop onto the canvas, or via MCP `import_image_as_layer` / `import_and_normalize_image`) — PixelForge detects the pixel grid, removes solid backgrounds while preserving dark outlines on transparent PNGs, maps to your OKLab project palette, and automatically scales & centers to **any** canvas size (`16×16`–`256×256`) with safe-area viewport auto-fit (`0` / `Ctrl+0`). Plus a floating **Reference Overlay** over the canvas with opacity, mirror, drag/resize, and live palette quantization.
- **Aseprite Import & Game Engine Export:** Drag-and-drop `.ase` / `.aseprite` files with layers, timings, tags, and palettes preserved. Export PNG frames, Sprite Sheets, **Master Atlas**, lossless **GIF**, **Speedpaint Timelapse (`GIF`/`WebM`)**, **Aseprite JSON** (Unity / Phaser / PixiJS), **Godot 4 `SpriteFrames` (`.tres`)**, and native **Godot 3.x / 4.x `TileSet` (`.tres`)** with autotile rules, physics collisions, and custom `res://` paths.

---

## FAQ

- **Does PixelForge AI require separate AI API keys or paid credits?**
  No. PixelForge never charges for AI usage or requires cloud API keys. When you connect an IDE agent (**Cursor, Claude Code, Codex, Windsurf, Antigravity**), it uses the IDE subscription you already have and calls 100% local editor tools.
- **Will connecting PixelForge eat a lot of tokens in my IDE?**
  Switch to **⚡ Compact Mode (28 tools)** + **Auto-Eyes Eco Mode** in **Settings → AI Connection** to cut MCP schema overhead by **~65%** (~3× lighter) and avoid per-step preview images on routine edits.
- **Can I use PixelForge AI completely offline without any AI IDE?**
  Yes! Every drawing tool, editable vector, Live FX modifier, tileset & 2-layer level mockup theater, Motion composer, 244 procedural VFX, Reference cleanup, Timelapse exporter, and Godot/Aseprite export works 100% offline.
- **Who owns the artwork I create?**
  **100% you.** The AGPL-3.0 license applies only to PixelForge AI's source code — sprites, animations, tilesets, timelapses, and game assets you create belong entirely to you for personal or commercial games.

---

## Quick Start (Development)

```bash
# Install dependencies (3 independent trees)
bun install
cd mini-services/mcp-server && bun install && cd ../..
cd apps/desktop && npm ci && cd ../..

# Generate Prisma client & run web studio + MCP server
bunx prisma generate
bun run dev        # Studio on http://localhost:3000
bun run mcp:dev    # MCP server on http://127.0.0.1:3030/mcp
```

For the Electron desktop shell:

```bash
bun run desktop:dev
```

---

## Documentation

Full guides live in [`docs/`](docs/README.md):

- [User Guide](docs/user-guide.md) — Tools, vectors, Live FX, timeline, Motion, VFX, export, and settings
- [Connecting AI Agents (MCP)](docs/connect-agents.md) — 1-click pairing for Cursor, Claude Code, Codex, Windsurf, and Antigravity
- [AI & MCP Reference](docs/ai-agents.md) — Permission tiers, tool catalog, task board, and Second Brain
- [Architecture](docs/architecture.md) — Desktop shell, `CommandBus`, editor bridge, and security boundaries
- [Development Guide](docs/development.md) — Running locally, testing, and building installers

---

## Community, Contributing & License

- **Community & Support:** Join the **[PixelForge AI Discord](https://discord.gg/2f5MvmAqF)** or use **Help & feedback (?)** inside the app.
- **Contributing:** PRs and bug reports are welcome! Read [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and [`SECURITY.md`](SECURITY.md).
- **Changelog:** See [`CHANGELOG.md`](CHANGELOG.md) or [GitHub Releases](https://github.com/Suturobery/pixelforge-ai/releases).

### License & Commercial Use

> [!IMPORTANT]
> - **Source Code — [GNU AGPL-3.0](LICENSE):** Free to use, study, and modify. Any distributed build or publicly hosted/networked fork **must** stay open-source under AGPL-3.0, keep copyright and license notices intact, and provide its full modified source code to users. Closed-source or proprietary re-packaging is **not permitted**.
> - **Brand & Assets — [All Rights Reserved](LICENSE-ASSETS):** The **PixelForge AI** name, logos, desktop icons (`apps/desktop/build/`), and showcase images (`docs/images/`) are reserved. Forks must rebrand and may not present themselves as official releases.
> - **Your Artwork — 100% Yours:** AGPL-3.0 applies only to the app's source code—never to the sprites, animations, tilesets, palettes, or VFX you create with it. Use them freely in personal or commercial games.
> - **Commercial / Dual Licensing:** Need a closed-source commercial license? Contact the author via [GitHub](https://github.com/Suturobery) or [Discord](https://discord.gg/2f5MvmAqF).
