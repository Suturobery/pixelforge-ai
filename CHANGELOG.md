# Changelog

All notable changes to **PixelForge AI** are documented here.

---

## [0.9.17] — 2026-12-18
- **Instant Incremental `Ctrl+S` Save on 300–1,000+ Asset Projects:**
  - Added a content-fingerprinted (`WeakMap` + 64-bit pixel hash) cel PNG encode cache, shared blank-cel cache, and open-time cache seeding in `packages/core/src/persist/serialize.ts` so unchanged cels skip PNG re-encoding completely while any in-place pixel mutation invalidates immediately (300-clip warm `Ctrl+S` drops to `<100 ms`).
  - Cached immutable cel PNG `SHA-256` digests (`container.ts`) and `CRC-32` values (`zip.ts`) across saves, added a 1-tick UI yield so the `Saving…` badge paints immediately, and applied a `≥5s` autosave debounce floor for `100+` clip projects.
- **Large-Scale Asset Pack UI (500–1,000+ Clips Stay Smooth):**
  - Replaced the overflow Timeline clip dropdown with a **Searchable, Group-Filterable Windowed Clip Picker** (`120` clips per page + instant search by clip or group name).
  - Added **Search + Windowed Pagination** (`60` cards at a time) in the **Clips Contact Sheet (`Shift+C`)** and windowed `100`-row rendering in the **Export Assets** multi-clip picker so even 1,000+ clips stay responsive.

## [0.9.16] — 2026-12-17
- **Clip Groups / Folders for Large Asset Packs:**
  - Added optional undoable `group` metadata on clips (saved losslessly in `.pixelforgeproj` v2 and settable via the Timeline **Folder** popover or MCP `set_clip_props`), plus automatic prefix grouping for `Group/ClipName` naming (e.g. `Hero/Idle`, `Props/Barrel`).
  - Grouped clips cleanly under collapsible/labeled sections in the **Timeline** clip selector and **Export Assets** single-clip dropdown, added a **Group Filter Bar** in the **Clips Contact Sheet (`Shift+C`)**, and added 1-click **Group Select** chips & group-aware search in the multi-clip Export picker.
- **ZIP64 `.pixelforgeproj` Save/Load Fix (>65,535 Entries) & Automatic Overflow Recovery:**
  - Added full ZIP64 support (`ZIP64 EOCD`, `ZIP64 Locator`, and `0x0001` ZIP64 Extended Information Extra Fields) in `packages/core/src/persist/zip.ts` so large multi-clip projects exceeding 65,535 ZIP entries save and reopen cleanly without 16-bit entry-count overflow or `MISSING_ENTRY` errors.
  - Added automatic backward-compatible recovery for legacy `.pixelforgeproj` archives whose 16-bit EOCD entry count wrapped modulo 65,536, preserving every clip, layer, frame, cel pixel buffer, linked buffer identity, metadata field, and Trash entry.
  - Added pre-rename ZIP/ZIP64 structural and CRC integrity verification (`zipVerify` / `verifyPixelforgeprojBytes`), atomic `.tmp` byte-size verification with cleanup on write failure, Trash cel decode-cache reuse, and Windows `pf:fs-rename` retry resilience for large project saves.

## [0.9.14] — 2026-12-08
- **Live AI Co-Pilot Overlay Flicker Fix:**
  - Eliminated flickering on the live AI canvas cursor, agent name badge (e.g. `Antigravity`, `Cursor`, `Claude Code`), and top AI Live HUD pill while an AI agent draws in rapid bursts.
  - Stabilized `pulses` and `feed` snapshot array references across non-pulse status updates (`src/lib/pixelforge/ai-live-activity.ts`) so the canvas overlay no longer resets its animation loop or flashes to `opacity: 0` on every tool event.
  - Added a `450 ms` busy-settle hold (`useAiBusySettled`) in `src/components/pixelforge/ai-live-overlay.tsx` so the HUD status pill, ping indicator, and canvas glow ring stay rock-steady across back-to-back MCP drawing calls.

## [0.9.13] — 2026-12-06
- **Large Multi-Clip Performance & Smooth Animation Playback (50–100+ Clips):**
  - Isolated the Timeline clip selector (`ClipSelectorArea`) from `activeFrameIndex` and `playing` (and skipped hidden width-measurement DOM for `>10` clips) so projects with 70+ clips no longer re-render the clip list or dropdown on every animation frame tick.
  - Stabilized `FrameThumb` callbacks so `React.memo` only updates the active frame transition, and skipped redundant `scrollIntoView` calls when the active frame is already visible.
  - Eliminated unnecessary per-frame playback redraws in **Layers Panel** thumbnails, **Tool Options Bar**, and **Canvas** empty-frame alpha scans.
- **5×–8× Faster Project Save, Open & Playback-Safe Autosave:**
  - Parallelized cel PNG encoding/decoding (16-way bounded pool), removed redundant stream buffer copies in `deflate()`, and batched SHA-256 checksum computation/verification (32-way parallel) in `.pixelforgeproj` containers — dramatically speeding up Save & Open on large multi-clip projects with zero change to lossless format fidelity.
  - Deferred background desktop autosave while animation playback is running so large saves never cause mid-playback hitches.
- **High-Contrast Thick Tile Snap Grid + Color Picker:**
  - Upgraded the canvas **Tile Snap** boundary overlay to a crisp dual-stroke grid (`4 px` dark contrast underlay + `2 px` bright foreground line, visible down to `zoom * tileSize >= 4`) so tile seams stay clearly readable over both dark and bright pixel art.
  - Added a **Grid color** selector inside the **Tilemap** popover (**Amber**, **Cyan**, **Magenta**, **Lime**, **White**; default Amber `#fbbf24`).

## [0.9.12] — 2026-12-02
- **New *Pixel Anvil* Brand Identity & Desktop App Icons:**
  - Rolled out the new geometric **Pixel Anvil** emblem across the entire studio and desktop installers: Windows multi-resolution `icon.ico`, macOS/Linux `icon.png` (`512×512`) and crisp small-size taskbar cuts (`16 px` / `32 px`), the desktop startup splash screen, the `20 px` Studio Header mark, full web/PWA favicon pack (`favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `site.webmanifest`), adaptive dark/light GitHub `README.md` lockup, and updated `1280×640` social preview.
- **Desktop Software Updater Resilience:**
  - Added `formatUpdateError()` and `isTransientUpdateError()` in `apps/desktop` so transient GitHub `502` / `503` / `504` gateway responses automatically retry once (`1.5s` delay) and display a clean, readable notice in **Settings → Software Updates** instead of raw HTML error pages.
- **Release Notes & Documentation Polish:**
  - Automated `CHANGELOG.md` extraction in `.github/workflows/release.yml` so GitHub Release pages and the in-app **"What's New"** update dialog stay cleanly populated on every release, and hardened multi-OS release publishing when an individual hosted runner hits capacity.
  - Refreshed package metadata, web metadata, `README.md`, and `docs/` (`overview`, `core-engine`, `desktop-app`, `development`) to `v0.9.12`.

## [0.9.11] — 2026-12-02
- **Major Studio Performance & Smoothness Pass:**
  - **Tileset Picker & Level Mockup Theater:** Virtualized `TilesetSheetCanvas` onto a pre-uploaded GPU source sheet with synchronous visible-row scroll drawing, cached checkerboard `CanvasPattern`, and imperative `translate3d` hover overlay (zero scroll delay or hover re-renders). Added O(1) incremental single-cell patching during Level Mockup drag and true `ResizeObserver` aspect-preserving `Fit` / non-clipping `1×–3×` zoom in Theater mode.
  - **Canvas, Playback & Panels:** Added sub-pixel pointer-move deduplication for paint/shape/move tools; made marching ants ref-driven; eliminated closed-dialog store subscriptions & 60fps `ClipsContactSheetDialog` metric recomputes; gated hidden keep-alive panels (`MotionPanel`, `SecondBrain`, `ReferenceCreator`, `LayersPanel`, `PalettePanel`); cached `EditorPlaybackController` schedules; deferred timelapse capture & throttled localStorage backup snapshots.
- **Full Deep Audit Fixes (53 Bug, Data-Safety, Desktop & MCP Fixes):**
  - **Core Engine & Exports:** Preserved shared linked cels on `frame.add(copy: false)`, preserved vectors on `layer.setLinked` & trash serialization, added W3C alpha-over blend-mode support across all exports and `layer.mergeDown`, raised core export scale limit to `16×`, remapped trashed cels on `canvas.resize`, enforced `layer.locked` on pixel ops/transforms, clamped `clip.tags` on `frame.delete`, fixed `#000000` GIF background hex parsing, and used the user-chosen Save As filename on desktop single-file exports.
  - **Canvas, Overlays & Save Safety:** Fixed desktop save race (`docVersion` check, queued `Ctrl+S` during autosave, dirty preservation on crash recovery), debounced autosave on `docVersion`, prevented first save from resetting zoom/pan, added `onPointerCancel`/`onLostPointerCapture` + `Escape` stroke sync, fixed locked Trace overlay click-through & transparency, fixed inverted empty-frame hint, fixed eyedropper sampling onion-skin ghosts, fixed pinch-zoom stray dot commits, fixed marquee handle hover above 12× zoom, fixed Color Picker hue snap on white/black/grey, and guarded global shortcuts behind modals and text selection.
  - **Desktop Shell & MCP Server:** Fixed drive-root allowlist paths (`C:\`, `/`), persisted window bounds on `'close'`, added child `'error'` handlers & fast startup exit aborts on `RenderServer`/`McpSupervisor`, guarded `UpdateService` sends & serialized `ensureUpdater()`, eliminated concurrent MCP `initialize` race, cleaned up closed/idle MCP sessions with TTL + cap, throttled `touchClient` disk writes with Windows `EBUSY`/`EPERM` resilience, authenticated `DELETE /mcp` & WS `hello` settings, and fixed UTF-8 `timingSafeEqual`.
- **Studio UX Upgrades:**
  - **Export Dialog:** Pinned header/footer with bounded scrollable body, compact collapsible file list (`+N more`), auto-fit preview (`Fit` / `1×` / slider), and in-dialog **Clip & Frame selection** (dropdown for single-clip/frame/GIF/TileSet + searchable multi-clip checklist with live preview for All Clips & Master Atlas).
  - **Timeline Many-Frames UX:** Locked horizontal containment (`min-w-0 max-w-full overflow-hidden`), bounded clip dropdown height, added a **Frame Jump** selector (`Frame X/N`) for clips with `> 6` frames, **`‹` / `›` scroll buttons**, and mouse-wheel horizontal scrolling.
  - **VFX Studio, Settings & Help & Feedback:** Added collapsible `Target & Depth` and `Quality & Tuning` cards in VFX Studio; streamlined **Settings → AI Connection** into compact collapsible sections with cleaned-up, essential-only **Troubleshooting**; synced **Settings → Keys** 1:1 with live app shortcuts; upgraded **Help & Feedback** with popup-blocker-proof **Discord** & pre-filled **GitHub Issue** actions, fallback clipboard copy, `Esc` close, and collapsible report preview.

## [0.9.10] — 2026-12-02
- **Native Godot 4.x & Godot 3.x `TileSet` (`.tres`) Export + Autotile Rules, Physics Collisions & Custom `res://` Path:**
  - Added `src/lib/pixelforge/godot-tileset.ts` and a new **Godot TileSet** format tab in Export Assets + MCP `export_godot_tres(scope="tileset")` supporting both **Godot 4.0–4.4+ (`format=3`)** (`TileSetAtlasSource`, `terrain_set_0` peering bits, `physics_layer_0`) and **Godot 3.1–3.6 (`format=2`)** (`AUTO_TILE`/`ATLAS_TILE`, exact 9-bit `bitmask_flags`, `ConvexPolygonShape2D`).
  - Automatically skips transparent empty grid cells and supports 4 autotile presets: **Atlas only (`none`)**, **3×3 Platformer (`3x3-basic`, 9-tile)**, **4-Bit Cardinal Sides (`wang-16`, 16-tile)**, and **3×3 Minimal Blob (`blob-47`, 47-tile)**.
  - Added optional **Solid physics collision boxes** (`includeCollision`) and customizable **Godot `res://` resource folder** (`resPath`, default `res://`).
- **Fixed Canvas Drifting Left During AI Live:**
  - Added `computeCenteredZoomViewport()` and independent axis clamping in `computeSmartPanForBBox()` so AI `set_studio_view({ zoom })` and `panX: 0, panY: 0` reset calls cleanly center inside the unobstructed safe stage rect (never slamming behind the Palette panel).
  - Added `fit: true` support to `set_studio_view` and ensured one-shot `centerZoomRequest` clears immediately after firing so later canvas resizes never replay stale zoom requests.
- **MCP Security Hardening & Docs:**
  - Inlined the literal `http://127.0.0.1:${loopbackPort}/mcp` loopback URL directly at the `fetch()` call site in `stdio-proxy.ts`, synced **Settings → Guide** with Godot 3/4 TileSets, and added a clear **License & Commercial Use** callout to `README.md`.

## [0.9.9] — 2026-12-01
- **Built-in Settings → `Guide` Tab (Offline Studio Reference):**
  - Added a searchable, collapsible **Guide** tab inside Settings (`src/components/pixelforge/settings-guide.tsx`) audited against all 36 studio components across 11 concise topics: Workspace & Viewport, 13 Drawing Tools & Selection Transforms, Palette & Color Studio, Layers / Live FX / Templates & Craft Audit, Timeline / Clips & Contact Sheet, Tiles & Level Mockup Room, VFX Studio (244 effects & Depth Layering), Motion Composer, Trace Overlay vs. Style Tab, Second Brain / Agent Console & MCP, and Export / Timelapse & File Formats.
  - Includes instant offline keyword filtering, Expand/Collapse all controls, inline `<kbd>` shortcut chips, per-topic tips, and a direct link to the full GitHub documentation.
  - Added `0` / `Ctrl+0` (`Fit & center canvas`) to the Settings → **Keys** shortcut cheat sheet.

## [0.9.8] — 2026-12-01
- **VFX Studio Scaling & Complete Depth Layering:**
  - **Consistent Canvas-Size VFX Scaling (No Zoom-Out or Top-Left Drift):** Fixed `previewVfxFrames` so `Auto Fit` always renders effects at their authored `meta.size` and cleanly resamples (upscale or downscale, aspect-preserving and centered) onto any canvas size (`16×16` through `256×256+`). Centered `1:1 Crop` mode, added an **Effect Scale** slider (`50%–200%`), and expanded the live preview card (`max-h-[224px]`) with a live resolution badge.
  - **Complete Depth Layering Controls:** Exposed all 4 depth modes (**Split B+F**, **In Front**, **Behind**, **Combined**), added **Wrap Anchor** (`Whole Clip` vs `Layer: <Active Layer>` so VFX wraps your character without dropping behind background layers), added **Blend Mode** (`Normal`, `Screen`, `Lighten`, `Overlay`, `Multiply`, `Darken`) + **Layer Opacity** (`10%–100%`) reflected identically in live preview and 1-step undoable commits, and added a live `Back + Front` / `Front only` / `Back only` pass indicator.
- **Responsive Tiles Panel & Expanded Level Mockup Room:**
  - Upgraded `TilesetSheetCanvas` with a live `ResizeObserver` so tiles fill 100% of the Tiles panel width as you resize/expand the right dock.
  - Expanded Level Mockup Room presets to `6×4`, `8×6`, `12×8`, `16×12`, `24×16`, and `32×24` plus custom `1–32 × 1–32` width/height inputs and Theater zoom controls (`Fit`, `1×`, `2×`, `3×`).
- **Workspace Labeling & Header Polish:**
  - Disambiguated the two reference features by renaming the floating canvas overlay to **Trace / Trace Overlay** and the right-dock tab to **Style** (`Style Lock & Image Import`).
  - Replaced the `"Star"` text in the header GitHub link tooltip with a crisp filled amber Lucide `<Star />` icon.

## [0.9.7] — 2026-12-01
- **Accurate Pixel Conversion & Auto-Centering (External AI Agents, IDEs & Imports):**
  - **Transparent PNG Outline Preservation:** Added `detectOpaqueBorderColor()` in `normalizeV2` so already-transparent PNGs never fall back to `[0, 0, 0]` black and erase dark 1px pixel-art outlines; threaded `alphaThreshold` and true pre-removal `borderColor` end-to-end.
  - **No More Slightly-Oversized Half-Size Cliff:** Fixed `normalizeV2` so sprites slightly exceeding canvas bounds (e.g. `34×34` on `32×32`) fit cleanly and centered instead of halving to `17×17`, and gated large downscale blocks against single-pixel silhouette bloat.
  - **Auto-Fit & Center on AI/IDE Imports & Transforms:** `import_image_as_layer` now defaults to `fit="auto"` (1:1 verbatim on exact match; automatic pixel conversion + aspect-preserving centering on mismatched dimensions; `fit="exact"` rejects mismatches). `import_and_normalize_image` enables `strayCleanup="normal"` by default and exposes `alphaThreshold`/`strayCleanup`. `resize_canvas`, UI `resizeCanvas` (now undoable via `canvas.resize`), and `scale_sprite` all default to `anchor="center"`. `center_content` also shifts editable `cel.vectors`.
  - **Full PNG & VFX Conversion Reliability:** Upgraded `decodePng` to support 1/2/4/8/16-bit indexed/grayscale PNGs and RGB/grayscale `tRNS` chunks; upgraded drag-and-drop image import to use `normalizeV2`; upgraded VFX resampling to preserve aspect ratio, center cleanly, and use premultiplied-alpha soft downsampling.
- **Dynamic Viewport Scaling & Safe-Area Centering (`0` / `Ctrl+0`):**
  - Added pure viewport math (`src/lib/pixelforge/viewport.ts`) with unobstructed safe-area centering (clearing `PalettePanel` and HUD bars) inside `useLayoutEffect` (zero 1-frame flash).
  - Removed the `Math.floor(< 1) === 0 → 0.25×` zoom collapse on large canvases (`256×256` / `512×512`) and added quarter-step zoom (`1×–2×`) alongside crisp integer zoom (`≥ 2×`).
  - Preserved manual zoom/pan on dock/window resizes, anchored keyboard `+`/`-` and touch pinch-zoom cleanly, added `0`/`Ctrl+0` Fit & Center shortcut, and upgraded Smart AI Auto-Pan so centered canvases are never pushed off-screen.
- **High-Performance Canvas, Tile Management & AI Drawing:**
  - **Viewport-Bounded Canvas Backing Store:** Clipped `CanvasStage` (`≤ 2048px` unclipped, viewport-bounded beyond) and capped `AiLiveCanvasOverlay` (`≤ 2048px`) so zooming `256×256` to `64×` stays `O(viewport)` instead of allocating multi-GB GPU textures. Culled grid lines to visible pixels, kept tile grid visible at low zoom, cached tile-stamp ghost canvases, and fixed Mirror X/Y tile alignment on non-multiple canvases.
  - **100× Faster Tileset Picker & Level Mockup Room:** Replaced up to 1,024 individual `<TileThumb>` DOM `<canvas>` elements with a single-canvas `TilesetSheetCanvas`, paused background compositing/animation when hidden, switched to single-frame compositing + `preSliced` reuse, added `patchLevelMockupCell`, cached room base/ghost canvases, and removed nested `setState` in `applyRoomCell`.
  - **Coalesced AI Batch Transactions & Fast Pixel Diff:** Coalesced `store`, `timelapse`, and `mcp-bridge` updates inside `bus.inTransaction`, skipped redundant per-step SHA-256/`buildCraftGate`/`localStorage` work on inner batch steps, reused composited `hit.afterBuffer` for Auto-Eyes PNGs, fixed async `finishToolReview` timing, and rewrote `diffChangedPixels` with a zero-allocation `Uint32Array` serpentine pass.
- **Geometry & State Bug Fixes:**
  - Preserved `cel.vectors` across `replaceCelBuffer` and brush strokes; fixed out-of-bounds ellipse squashing in `drawEllipsePixels`; fixed `selectionScaleTo` origin-only drags; fixed `mcp-follow` clip-switch frame index; fixed `renderFrameScaled` non-square thumbnail stretching.
- **Complete Documentation & README Audit:**
  - Synced `README.md` and all 10 guides in `docs/` to match `v0.9.7` (111 Full / 28 Compact tools, L0/L1/L2 tier counts, all 15 previously undocumented tools, 13 tools & full shortcuts, 6 tile sizes `8–64px`, multi-OS packaging, manual update downloads, `.pixelforgeproj` v2 parity, and current test suites).

## [0.9.6] — 2026-11-30
- **Header `Timelapse` Label & Palette Clearance Polish:**
  - Kept the full **Timelapse** label visible from `md:` (`768px`+) upward with balanced left-header breakpoints so **GitHub, Settings, Timelapse, and Export** stay fully visible and unclipped on Windows/macOS desktop windows (`960px`+).
  - Widened top-center HUD left clearance to `md:left-[236px]` to match the full `216px` width of `PalettePanel`.
- **Performance & Lightness Optimizations (Lower CPU, GPU & RAM):**
  - **Zero Idle rAF on 1-Frame Sprites:** Stopped `PreviewOverlay`'s 60fps `requestAnimationFrame` loop on single-frame clips and auto-paused animation/polling timers (`PreviewOverlay`, marching ants, `SecondBrain`, `McpSettings`, `VfxPanel`, `TilesPanel`, `MotionPanel`) whenever the window is hidden/minimized.
  - **Active-Only Thumbnail Redraws During Painting:** Memoized `FrameThumb`, `FrameChip`, and `LayerThumb` so live pencil strokes only redraw the active frame/layer (`renderTick`), while inactive thumbnails refresh on committed document changes (`docVersion`), cutting live painting canvas redraws by 10×–30× on multi-frame animations.
  - **Lighter GPU Compositing:** Removed redundant full-panel `backdrop-blur-xl` GPU blur passes from static dark shell panels (`Header`, `ToolRail`, `Timeline`, `RightDock`, `Footer`) and switched floating overlays (`PalettePanel`, `FloatPill`) to lightweight `backdrop-blur-sm`.
  - **Leaner Timelapse Memory:** Removed double `Uint8ClampedArray` copies per captured keyframe, fixed duplicate `'Start'` captures on project load, and added a 24 MB RGBA RAM cap for marathon `256×256` sessions.
- **State & Undo Bug Fixes:**
  - Fixed React 19 state-setter side-effect hazards in `MotionPanel` playback end-stop and `TilesPanel` room undo/redo handlers.

## [0.9.5] — 2026-11-30
- **Working Canvas & Startup Settings End-to-End:**
  - Wired **Default clip FPS** into `NewProjectDialog` (with an editable Clip FPS picker) and fresh studio startup so new projects and untouched starter canvases always honor your Canvas defaults (`defaultSize`, `defaultClipFps`, `defaultPaletteId`).
  - Wired **Show grid on load** and **Onion skin on load** (`showGridDefault`, `onionSkinDefault`) on studio startup and `newProject`.
  - Added a 1-click **Apply now** action in **Settings → Canvas** to apply your chosen size, clip FPS, and palette immediately to the active canvas (undoable via `Ctrl+Z`).
- **Desktop Header & Windows Titlebar Overlay Fix:**
  - Fixed Tailwind `sm:px-3` overriding the Windows titlebar padding (`pr-[144px]`), which previously clipped `Timelapse` and `Export` behind the native `— □ ×` window buttons. Applied OS titlebar insets cleanly via inline style and refined header responsive breakpoints so **GitHub, Settings, Timelapse, and Export** stay fully visible on Windows and macOS.
- **Top HUD Clearance (`ToolOptionsBar` vs `Palette` & `Ref`):**
  - Added horizontal corner clearance (`md:left-[194px] md:right-[104px]`) to the top-center HUD stack, hid redundant Magic Wand hint text when a selection is active, and compacted selection/cel transform buttons (`h-6 w-6`) so the toolbar never covers `PalettePanel` or `Ref`.
- **`View` Button Right-Side Placement & Clamping:**
  - Anchored both the collapsed **`View`** pill and expanded View toolbar cleanly to the bottom-right (`bottom-3 right-3`), clear of `Ref` (`top-3 right-3`).
  - Fixed missing `hidden` dependencies and added synchronous clamping when expanding `View` so the toolbar never overflows or hides off the right edge.
  - Preserved fractional `pillPos` coordinates in the Desktop `settings.json` schema (`apps/desktop/src/settings/schema.ts`) instead of rounding them to `1` (which pushed right-side pills off-screen) and added render-time clamping in `FloatPill`.

## [0.9.4] — 2026-11-30
- **Manual-Download Software Updates (No Auto-Download on Startup):**
  - Disabled `autoDownload` and `autoInstallOnAppQuit` in the Electron updater (`apps/desktop/src/update/service.ts`). Opening the app now performs a lightweight read-only check and never downloads installers in the background without user consent.
  - Added a pulsing **Download Update icon button** in the top header whenever a new release is available, downloading, or ready to install, paired with synced pills in the **Footer** and **Settings → General → Software updates**.
  - Added a dedicated **"What's New / Update Available" Dialog** (`update-dialog.tsx`) showing current → new version, release date, safely formatted **update description / release notes** (with automatic GitHub Releases fallback), an explicit **Download Update** button, live progress bar, **Restart & Install** (with unsaved-changes confirmation), and direct **View on GitHub** link.
- **Direct GitHub Star Icon in Header:**
  - Added a crisp **GitHub icon button** right in the top bar (works in both Desktop and Web) linking directly to `https://github.com/Suturobery/pixelforge-ai` so users can easily star the project.

## [0.9.3] — 2026-11-30
- **Studio UX, Layout & Responsive Polish (19 components):**
  - **Zero Top-Center HUD Collisions:** Unified `AiLiveStatusPill`, `ToolOptionsBar`, and the empty-frame hint into a single responsive top-center stack so they never overlap each other or slide under `PalettePanel`. Replaced dead container queries with `hidden lg:inline`, enlarged Live AI action controls & Wipe Slider close button (`24×24`), and guarded `BEFORE`/`AFTER` badges on tiny zoomed-out canvases.
  - **Responsive Header, Timeline, Tool Rail & Footer:** Compacted `StepperInput` (`w-9`) and Timeline `FPS` stepper (`w-[84px]`, down from `221px`) to prevent Timeline clipping at `1024px`, tuned header responsive labels so `Timelapse` and `Export` always stay visible, hid Tool Rail scrollbar gutter so icons stay centered on `720p` screens, fixed `1 frame` pluralization, and cleaned up footer separators.
  - **Floating Overlays (`Palette`, `Preview`, `Reference`):** Raised Palette grid height (`184px`) so 16-color (4×4) palettes show with zero scrollbar clipping, fixed `Preview` `ResizeObserver` clamping so it never overlaps the Timeline, and aligned the collapsed Reference pill (`Ref`) level with `Palette` at `top-3 right-3`.
  - **Right Dock & Modals:** Compacted dock tabs so `Layers`, `Tiles`, and `Reference` fit without truncation (`Refer...`), aligned `Merge down` icon cleanly, grouped Motion `Width`/`Height` into a 2-column row, added VFX Studio bottom scroll clearance, un-truncated Second Brain & Agent Panel headers, moved the primary **Export** CTA + filename preview into a sticky footer inside `ExportDialog`, and refined Settings segmented controls & Token-Saver contrast.
- **MCP Security & Directory Compliance (M8ven Verified Publisher):**
  - Added explicit 4-hint boolean MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`) to all **111/111 tools** for OpenAI, Claude Code, Cursor, Codex, Windsurf, and Antigravity directory & auto-approve compatibility.
  - Hardened `stdio-proxy.ts` with `resolveLoopbackMcpEndpoint()` (reconstructs literal `http://127.0.0.1:<port>/mcp` + `redirect: 'error'`) so `PF_MCP_TOKEN` can never reach any non-loopback host, and raised MCP tool test coverage to **100% (`111/111` tools)**.
- **Visual README & Desktop App Gallery:** Added full-window Desktop UI screenshots (`Studio`, `AI Connection`, `VFX Studio`, `Timelapse Theater`, `Export Dialog`, `Tileset`), live looping animation GIF, and feature cards.

## [0.9.2] — 2026-11-29
- **Roomier Speedpaint Timelapse Theater & UX:** Fixed Tailwind `sm:max-w-lg` specificity squeezing the Timelapse modal to 512px — upgraded to a spacious `sm:max-w-4xl` theater stage (`min-h-[440px]`) with Prev/Next frame stepping, a manual **Snap** capture button, `24×`/`32×` pixel scales (auto-clamped to `1024px`), estimated duration badge, and clear empty-state instructions.
- **Multi-Format Reference Panel & All Canvas Sizes:** Upgraded the Reference sidebar (`ReferenceCreator` & `buildSketchPack`) to accept **PNG, JPG/JPEG, WebP, GIF, BMP, and AVIF** (lossless fast-path for PNGs, local canvas conversion for other formats), auto-fit imported references cleanly to `16×16`/`32×32`, unlock offline image cleanup & sketch-pack export for **any canvas size** (not just `16×16`/`32×32`), and fix stale preview caching when replacing files with the same filename.
- **Floating Reference Overlay Fixes:** Fixed `NotFoundError` when releasing pointer capture after dragging an unlocked reference image, prevented `Quantize to palette` toggles from resetting custom resized widths, cleared `<input>` values so re-picking the same file works, accepted image extensions when OS MIME types are empty, and revoked object URLs cleanly on unmount.
- **Updated Settings & Troubleshooting Copy:** Replaced legacy `Z.AI` / `L3 (§5.5)` / hardcoded `3030` strings in Settings → AI Connection with accurate live-endpoint info, **1-Click IDE Setup** (including Windsurf & Antigravity), **Compact Mode / Eco Auto-Eyes** guidance, and `artist_paused` / `editor_busy` troubleshooting.
- **README Polish:** Added 60-Second Setup, copy-pasteable Example Prompts, comparison table, and Quick FAQ.

## [0.9.1] — 2026-11-29
- **Universal Token-Saver MCP Profile (`Compact` vs `Full Studio`):** Switch between **Compact Mode** (**28 core tools**, **~65% smaller schema** — ~3× lighter, faster, and friendly to IDE tool-count limits) and **Full Studio Mode** (**111 tools**) right in **Settings → AI Connection**. Controlled server-side so it works universally across **Cursor, Claude Code, Codex, Windsurf, Antigravity, Cline, Zed**, and any MCP IDE agent with live `notifications/tools/list_changed` updates.
- **Auto-Eyes Eco Mode:** Optional toggle in **Settings → AI Connection** that omits per-step preview PNGs and ASCII pixel maps on routine edits (keeping compact bounds, symmetry %, and warnings) while explicit vision calls (`get_frame_png`, `get_region_png`, `get_layer_png`, `compare_frames_png`, `preview_animation`) remain available on demand.
- **Token-Aware Agent Instructions:** Updated MCP server instructions to guide every IDE agent toward `generate_template`, shapes, `copy_region`, `apply_motion_preset`, `generate_vfx`, `batch`, and `includePng: false` on metadata-only exports.

## [0.9.0] — 2026-11-29
- **Interactive Before/After Wipe Slider:** Toggle **Split** from the Live AI HUD pill or any Activity Feed row to drag a crisp vertical split-screen divider directly across the canvas (**BEFORE** on the left, **AFTER** on the right), with pointer-capture dragging, Left/Right keyboard nudging, and `Esc` to close.
- **1-Click Speedpaint Timelapse Export (`GIF` & `WebM` Video):**
  - Automatic session recorder captures manual strokes and live AI MCP edits (CRC32 deduplicated, smartly thinned up to 180 keyframes, zero canvas lag).
  - New **Timelapse** button in the top bar and AI Activity Feed opens a live preview scrubber with configurable scale (`4×`–`16×`), FPS (`2`–`24`), final-frame hold (`0`–`3s`), custom background color, optional progressive serpentine brush-sweep interpolation, and optional `PixelForge AI` step badge for WebM videos ready for TikTok, Shorts, Reddit, and Discord.

## [0.8.0] — 2026-11-29
- **Full Studio Co-Pilot MCP Pack (111 MCP Tools):** Added 15 new MCP tools giving paired IDE agents (Cursor, Claude Code, Codex, Windsurf, Antigravity) end-to-end studio control while preserving artist-first safety guardrails (`L0`/`L1`/`L2`, Pause AI, `dirty_project` guard).
- **Direct Game-Engine Export & Smart Imports:**
  - `export_godot_tres` (`L2`) — Generate native Godot 4 `SpriteFrames` (`.tres`) + matching PNG for a single clip or multi-clip Master Atlas.
  - `import_and_normalize_image` (`L1`) — Import any PNG (up to 2048×2048) with automatic background removal, pixel-grid snapping, despeckle, fringe cleanup, and OKLab palette lock onto a new layer.
  - `import_aseprite` (`L2`) — Import binary `.ase`/`.aseprite` files with layers, blend modes, timings, tags → clips, and palettes.
- **Checkpoint Rollback Snapshots:** `create_snapshot` (`L1`), `list_snapshots` (`L0`), and `restore_snapshot` (`L2`) for safe named checkpoints before major redesigns.
- **Surgical Vision & Region Editing:**
  - `get_layer_png` (`L0`) — Isolated single-layer vision preview (with vectors & Live FX).
  - `get_region_png` (`L0`) — High-zoom (`8×`) cropped region vision with grid & rulers for fixing tiny facial/weapon details.
  - `compare_frames_png` (`L0`) — Side-by-side zoomed comparison of any two frames/clips with exact pixel-diff, height delta, and ground-line delta.
  - `clear_rect`, `copy_region`, and `scale_sprite` (`L1`) — Fast undoable region clearing, cross-frame/layer copy-paste, and nearest-neighbor sprite scaling.
- **Live Studio Focus, Playback & 2-Layer Level Mockup MCP Tools:**
  - `select_studio_context` & `set_studio_view` (`L0`) — Switch active clip/frame/layer/panel, set marquee selection, control animation playback, onion skin, grid, tiled wrap, mirror guides, grayscale value check, zoom, and pan.
  - `compose_level_room` (`L1`) — Compose 2-layer Level Mockup Theater rooms (`Ground` + `Overlay/Props`), inspect via vision PNG, and bake animated frames into a new clip.
  - Enriched `get_project_state.artistContext` with live studio playback, zoom, onion skin, grid, grayscale, and panel state.
- **Smaller Repo & Installers:** Untracked 132.9 MB of generated build/Prisma vendor bloat and filtered desktop `extraResources` so multi-OS installers stay lean.

## [0.7.2] — 2026-11-27
- **8–64px Tile Sizes:** Full tileset support for `8`, `16`, `24`, `32`, `48`, and `64` px grids.
- **2-Layer Level Mockup Theater:** Paint on separate **Ground** and alpha-composited **Overlay/Props** layers with expandable theater view, room presets (`6×4` to `12×8`), and `Alt+click` tile eyedropper.
- **Room Undo/Redo & Hover Ghost Preview:** 40-step room undo/redo stack plus live hover ghost stamping.
- **Live Brush Sync:** Active tile brush refreshes automatically as you edit pixels in the source tileset.

## [0.7.1] — 2026-11-27
- **Spacious Clips Contact Sheet Theater:** Expanded modal layout for inspecting every clip at once.
- **Zero-Jitter Animation Playback:** Tightened frame timing and playback clock synchronization.
- **Core Typecheck Fix:** Explicit `Uint8ClampedArray` typing for TypeScript 5.9 compatibility.

## [0.7.0] — 2026-11-27
- **Tileset Stamp Picker:** Slice tiles from the canvas with Rotate (`Q`), Flip H/V, and canvas stamp painting.
- **Animated Level Mockup:** Build multi-frame animated rooms, bake to clips, or export as PNG.
- **Clips Contact Sheet:** Side-by-side clip preview modal.

## [0.6.1] — 2026-11-27
- **Integrated Dark Titlebar:** Seamless dark desktop window chrome.
- **In-Window Startup Splash:** Smooth loading screen during studio & MCP sidecar initialization.

## [0.6.0] — 2026-11-27
- **Pixel-Perfect Editable Vectors (`N` Tool):** Crisp lines, quadratic/cubic Bézier curves, rects, ellipses, and polygons with live draggable handles, MCP support (`set_vectors` / `bake_vectors`), and 1-click Bake.
- **Non-Destructive Live FX Modifiers:** Live 1px Solid / Sel-Out outlines, drop shadows, and OKLab skin/color remaps across every frame.
- **Automatic Hue Shifter:** Build cool-shadow / warm-highlight shading ramps from a single color (UI + `generate_hue_ramp`).
- **Auto-Eyes Upgrades:** Enhanced zoomed visual preview and spatial checks for paired MCP agents.

## [0.5.5] — 2026-11-26
- **Auto-Eyes Visual Preview & Spatial Self-Critique:** Pixel-writing MCP tools automatically return zoomed gridded PNGs and `visualCheck` (ASCII pixel map, bounds, floating fragments, symmetry %, warnings).

## [0.5.4] — 2026-11-26
- **Actionable Second Brain & Agent Panels:** 1-click local actions (**Drop Starter Base**, **Open Motion**, **Run VFX**, **Copy for IDE AI**) and task-board wake triggers.
- **UI Polish:** Fixed palette overflow, tightened dock tab spacing, and updated docs.

## [0.5.3] — 2026-11-26
- **Live AI Artist Co-Pilot Overlay:** 60fps moving AI brush cursor, corner focus brackets, progressive pixel reveal, `+N px` pill, **Hold `Before`** compare, 1-click Undo, and **Pause AI** lock.
- **Sprite Skins Fix:** Resolved edge cases when cloning palette-variant clips.

## [0.5.2] — 2026-11-26
- **Codex TOML Fix:** Cleanly replaces Codex TOML sub-tables during 1-Click MCP Auto-Setup to prevent duplicate key errors.

## [0.5.1] — 2026-11-26
- **16-Bit Starter Templates:** Upgraded all 8 Starter Templates to hand-crafted 16-bit pixel-art masters.
- **Live Sprite Thumbnails:** Real pixel previews in Skins & Starter Templates pickers.

## [0.5.0] — 2026-11-26
- **1-Click IDE MCP Auto-Setup:** Auto-detects and configures Cursor, Claude Code, Codex, Windsurf, and Antigravity with `.pixelforge.bak` backups.
- **Aseprite Importer:** Open or drag-and-drop `.ase` / `.aseprite` files with layers, frames, timings, tags, and palettes preserved.
- **1-Click Sprite Skins:** Clone clips into `Fire`, `Ice`, `Poison`, `Shadow`, `Royal Gold`, `Cyber`, `Retro GB`, and `Stone` variants.
- **Artwork Review, Asset Set Check & Multi-OS Releases:** Added Windows, macOS (`arm64`), and Linux (`AppImage`) release automation.

## [0.4.1] — 2026-11-26
- **Discord Community Feedback:** Replaced email reporting with one-click Discord report templates.
- **Automatic In-App Update Notifications:** Toast notifications and restart pill for new desktop releases.

## [0.4.0] — 2026-11-25
- **AI-Proof Consistency Pack:** Starter Sprite Templates, Hero Style Anchor, Style Lock, and Auto Craft Gate.

## [0.3.0] — Earlier
- **Studio Pack & VFX Studio:** 244 built-in deterministic `pixelfx` procedural VFX, Motion Composer, and game-ready exports.
