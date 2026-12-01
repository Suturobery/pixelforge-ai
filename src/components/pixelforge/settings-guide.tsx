// PixelForge AI — In-app Reference Guide (Settings → Guide).
// Offline, searchable, medium-short documentation audited against every panel,
// tool, and workflow in the studio.

'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { GITHUB_REPO_URL, RELEASE_VERSION } from '@/lib/pixelforge/updates'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Flame,
  Grid3X3,
  Images,
  Layers,
  Maximize2,
  Palette,
  Pencil,
  PersonStanding,
  Search,
  X,
} from 'lucide-react'

interface GuideBullet {
  label: string
  detail: string
  keys?: string[]
}

interface GuideSection {
  id: string
  title: string
  summary: string
  icon: ReactNode
  accent: string
  keywords: string[]
  bullets: GuideBullet[]
  tip?: string
}

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'workspace',
    title: 'Workspace, Canvas & Viewport',
    summary: 'Canvas sizing, floating panels, safe-area auto-centering, and view modes.',
    icon: <Maximize2 className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-teal-400',
    keywords: ['canvas', 'zoom', 'pan', 'center', 'fit', 'resize', 'grid', 'floating', 'preview', 'grayscale'],
    bullets: [
      {
        label: 'Canvas & Resize',
        detail: 'Create 16×16 to 256×256+ canvases (or custom W×H). Resize Canvas anchors from the center by default and is fully undoable.',
        keys: ['Ctrl+Z'],
      },
      {
        label: 'Safe-Area Fit & Center',
        detail: 'Automatically fits your canvas inside the unobstructed stage (clearing the Palette panel and HUD). Press anytime to recenter.',
        keys: ['0', 'Ctrl+0'],
      },
      {
        label: 'Zoom & Pan',
        detail: 'Use crisp integer zoom steps (≥2×) and quarter-steps on large canvases. Zoom anchors to your cursor or pinch center.',
        keys: ['+', '-', 'middle drag'],
      },
      {
        label: 'View Overlays',
        detail: 'Toggle pixel grid, grayscale value-check mode, and collapse/drag the floating Palette, View, Preview, and Trace panels.',
        keys: ['G', 'P'],
      },
    ],
    tip: 'Reset floating panel positions or change their pill size anytime in Settings → General.',
  },
  {
    id: 'tools',
    title: '13 Drawing Tools & Selection Transforms',
    summary: 'Pixel-perfect drawing, shading, dither gradients, vectors, symmetry, and scaling.',
    icon: <Pencil className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-amber-400',
    keywords: ['pencil', 'eraser', 'shade', 'fill', 'gradient', 'bayer', 'line', 'rect', 'ellipse', 'vector', 'marquee', 'wand', 'eyedropper', 'move', 'symmetry', 'mirror', 'scale'],
    bullets: [
      {
        label: 'Core Brushes',
        detail: 'Pencil, Eraser, and Shade brush (Left-click darkens, Right-click or Shift lightens along your palette ramp).',
        keys: ['B', 'E', 'H'],
      },
      {
        label: 'Fills & Shapes',
        detail: 'Contiguous Fill, Bayer Dither Gradient, Line, Rectangle, and Ellipse (filled or outline using Primary/Secondary colors).',
        keys: ['F', 'V', 'L', 'R', 'C'],
      },
      {
        label: 'Pixel-Perfect Vectors',
        detail: 'Draw editable Bézier curves, shapes, and polygons that rasterize cleanly without L-corner doubles and stay editable per cel.',
        keys: ['N'],
      },
      {
        label: 'Selection & Free Scale',
        detail: 'Marquee Select, Magic Wand, Eyedropper, and Move Layer. Selections support copy/cut/paste, flip, rotate, nudge, and 8-handle free scale.',
        keys: ['S', 'U', 'I', 'M'],
      },
      {
        label: 'Symmetry & Brush Size',
        detail: 'Toggle Mirror X / Mirror Y symmetry, Dither fill, or resize brush from 1–8px directly.',
        keys: ['Y', 'Shift+Y', '[', ']'],
      },
    ],
    tip: 'Right-click any palette swatch to assign your Secondary color; press X to swap Primary and Secondary.',
  },
  {
    id: 'palette',
    title: 'Palette & Color Studio',
    summary: 'Document palettes, OKLab hue-shifted ramps, harvesting, and share codes.',
    icon: <Palette className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-pink-400',
    keywords: ['color', 'swatch', 'ramp', 'oklab', 'hue', 'harvest', 'remap', 'skin', 'preset', 'share'],
    bullets: [
      {
        label: 'Undoable Document Palette',
        detail: 'Every swatch edit, preset swap, or palette remap runs through the CommandBus so you can undo palette experiments safely.',
      },
      {
        label: 'Curated Library & Ramps',
        detail: 'Browse built-in retro & modern pixel-art palettes or generate perceptual OKLab hue-shifted shade ramps from any base color.',
      },
      {
        label: 'Harvest & Remap',
        detail: 'Extract active colors straight from your sprite with Harvest Palette, or remap existing pixels to a new palette in one click.',
      },
      {
        label: 'Palette Share Codes',
        detail: 'Copy or paste compact palette codes to share color sets across projects or with teammates.',
      },
    ],
    tip: 'Keep a compact 8–16 color palette when using Style Lock or VFX palette matching for cohesive art.',
  },
  {
    id: 'layers',
    title: 'Layers, Live FX, Templates & Craft Audit',
    summary: 'Per-clip layer stack, blend modes, non-destructive modifiers, and starter sprites.',
    icon: <Layers className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-sky-400',
    keywords: ['layer', 'blend', 'opacity', 'outline', 'shadow', 'modifier', 'bake', 'template', 'skin', 'craft', 'audit', 'linked'],
    bullets: [
      {
        label: 'Layer Stack & Blending',
        detail: 'Add, duplicate, lock, link cels across frames, reorder, merge down, adjust opacity, and choose from 6 blend modes (Normal, Multiply, Screen, Overlay, Darken, Lighten).',
      },
      {
        label: 'Non-Destructive Live FX',
        detail: 'Attach live pixel-art Outline and Drop Shadow modifiers to any layer—previewed in real time and bakeable into pixels whenever needed.',
      },
      {
        label: 'Starter Templates & Skin Variants',
        detail: 'Bootstrap projects with 8 built-in Starter Sprite Templates (including rigged humanoid parts) and generate palette-swapped Skin Variants.',
      },
      {
        label: 'Pixel Craft Audit',
        detail: 'Run an instant automated check on your sprite for stray pixels, mixels, palette discipline, and silhouette readability.',
      },
    ],
    tip: 'Keep outlines on Live FX while iterating animations so you never have to redraw outlines frame-by-frame.',
  },
  {
    id: 'timeline',
    title: 'Timeline, Clips & Contact Sheet',
    summary: 'Multi-clip animation playback, onion skinning, and side-by-side clip QA.',
    icon: <Film className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-violet-400',
    keywords: ['animation', 'frame', 'clip', 'fps', 'duration', 'onion', 'loop', 'ping-pong', 'preview', 'contact', 'sheet', 'baseline'],
    bullets: [
      {
        label: 'Clips, Per-Frame Timing & Large Animations',
        detail: 'Organize Idle, Walk, Run, Attack, and VFX as separate clips in one project, each with its own FPS, loop mode (Forward, Reverse, Ping-Pong), and optional per-frame ms overrides. Long animations automatically gain a Frame Jump selector, ‹/› scroll arrows, and mouse-wheel horizontal scrolling.',
        keys: ['Space', ',', '.', 'Alt+N'],
      },
      {
        label: 'Onion Skinning',
        detail: 'Ghost previous and next frames directly on the canvas with customizable tint colors and opacity.',
        keys: ['O'],
      },
      {
        label: 'Floating Live Preview',
        detail: 'Watch your animation loop at true pixel scale while painting; drag or collapse it to a compact pill.',
      },
      {
        label: 'Clips Contact Sheet',
        detail: 'Compare every clip side-by-side at identical scale with synchronized playback, shared ground-line baseline, height/drift checks, and 1-click PNG export.',
        keys: ['Shift+C'],
      },
    ],
    tip: 'Press T to collapse the bottom timeline strip when you need maximum vertical canvas space.',
  },
  {
    id: 'tiles',
    title: 'Tiles & Level Mockup Room',
    summary: 'Tileset slicing, stamp transforms, seamless wrapping, and live room testing.',
    icon: <Grid3X3 className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-emerald-400',
    keywords: ['tile', 'tileset', 'stamp', 'rotate', 'flip', 'wrap', 'seamless', 'level', 'mockup', 'room', 'theater', 'ground', 'props'],
    bullets: [
      {
        label: 'Tileset Picker (8px–64px)',
        detail: 'Choose tile size (8, 12, 16, 24, 32, or 64px). The responsive single-canvas Tileset Picker expands smoothly to fill the Tiles panel width.',
        keys: ['K', 'Shift+K'],
      },
      {
        label: 'Stamp Transforms & 3×3 Wrap',
        detail: 'Rotate tile stamps 90° CW or flip H/V before stamping, and toggle Seamless 3×3 Wrap mode to paint looping terrain edges effortlessly.',
        keys: ['Q', 'W'],
      },
      {
        label: 'Level Mockup Room',
        detail: 'Paint multi-layer test maps (Ground + Props Overlay) using presets from 6×4 up to 32×24—or any custom 1–32 × 1–32 size—with Theater zoom (Fit, 1×, 2×, 3×).',
      },
      {
        label: 'Animated Tile Playback',
        detail: 'Multi-frame tiles (water, torches, grass) animate live inside the Level Mockup Room so you can verify seams in motion.',
      },
    ],
    tip: 'Expand the right dock wider when working in Tiles—the Tileset Picker automatically reflows to show more tiles.',
  },
  {
    id: 'vfx',
    title: 'VFX Studio (244 Procedural Effects)',
    summary: 'Deterministic pixel-art fire, arcane, slashes, impacts, and depth-wrapped layering.',
    icon: <Flame className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-orange-400',
    keywords: ['vfx', 'pixelfx', 'fire', 'arcane', 'explosion', 'depth', 'split', 'front', 'behind', 'combined', 'anchor', 'blend', 'opacity', 'scale', 'warmup'],
    bullets: [
      {
        label: 'Consistent Canvas-Size Scaling',
        detail: 'Auto Fit renders each effect at its authored native size and resamples cleanly to your canvas (16×16 to 256×256+). Use 1:1 Crop for native pixel size, or dial Effect Scale (50%–200%).',
      },
      {
        label: 'Depth Layering (4 Modes)',
        detail: 'Choose Split B+F (true Back + Front sprite wrap), In Front, Behind, or Combined. A live badge tells you whether the selected effect emits Back + Front, Front only, or Back only.',
      },
      {
        label: 'Wrap Anchor (Protect Backgrounds)',
        detail: 'Switch between Whole Clip (bottom/top of stack) and Layer: <Active Layer> so Behind and Split B+F wrap directly around your character without hiding behind background layers.',
      },
      {
        label: 'Blend, Opacity & Pixel Crispness',
        detail: 'Preview and commit Blend Mode (Screen, Lighten, Overlay, etc.), Layer Opacity, Crisp Pixel Art cutoff, Auto-Warmup loops, and Project Palette Lock in one undoable step.',
      },
    ],
    tip: 'Try Screen or Lighten blend mode at 80–90% opacity for glowing fire, lightning, and arcane aura overlays.',
  },
  {
    id: 'motion',
    title: 'Motion Composer (Part Rigging)',
    summary: 'Non-destructive part tagging and deterministic animation presets with QA checks.',
    icon: <PersonStanding className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-cyan-400',
    keywords: ['motion', 'rig', 'parts', 'idle', 'walk', 'run', 'attack', 'jump', 'preset', 'qa'],
    bullets: [
      {
        label: 'Region-Based Part Tagging',
        detail: 'Tag Head, Torso, Arms, Legs, or Weapon using marquee or manual rects—regions never destructively cut your source sprite.',
      },
      {
        label: 'Procedural Presets',
        detail: 'Preview Idle, Walk, Run, Attack, and Jump cycles with tunable amplitude, bounce, and frame count before committing.',
      },
      {
        label: 'Built-In Motion QA',
        detail: 'Flags clipping, detached parts, or baseline drift before you click Accept (which creates the animated clip in one undoable step).',
      },
    ],
    tip: 'Starter template "Chibi Humanoid" comes pre-tagged with body parts so you can test Motion presets immediately.',
  },
  {
    id: 'trace-style',
    title: 'Trace Overlay vs. Style Tab',
    summary: 'Know the difference between floating visual tracing and Style Lock image import.',
    icon: <Images className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-indigo-400',
    keywords: ['trace', 'reference', 'overlay', 'style', 'lock', 'import', 'normalize', 'sketch', 'pack', 'background', 'outline'],
    bullets: [
      {
        label: 'Trace (Floating Overlay)',
        detail: 'Opened from the Trace floating pill on the canvas. Loads a local image you can drag, resize, and fade over/behind your art for manual tracing. Never exported.',
      },
      {
        label: 'Style Tab (Right Dock)',
        detail: 'Controls your project Style Profile (reference sprite, camera angle, and palette enforcement) used across VFX, normalization, and connected AI agents.',
      },
      {
        label: 'Offline Pixel-Art Image Import',
        detail: 'Import PNG, JPG, WebP, GIF, BMP, or AVIF images fully offline through normalize-v2: automatic pixel-grid snapping, outline-safe background cleanup, OKLab palette lock, and side-by-side review.',
      },
      {
        label: 'Sketch Packs',
        detail: 'Export a compact style + reference pack straight from the Style tab for external workflows.',
      },
    ],
    tip: 'Use Trace when drawing by hand from a photo/sketch; use Style when locking palette rules or converting external images into crisp pixel layers.',
  },
  {
    id: 'ai-mcp',
    title: 'Second Brain, Agent Console & MCP',
    summary: 'Local deterministic Brain, in-app Agent tools, and IDE agent pairing (zero API keys).',
    icon: <Bot className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-sky-300',
    keywords: ['ai', 'mcp', 'agent', 'brain', 'second brain', 'cursor', 'claude', 'codex', 'windsurf', 'compact', 'full', 'auto-eyes', 'pair', 'task'],
    bullets: [
      {
        label: 'Second Brain Tab',
        detail: 'Runs 100% locally: cleans/enhances rough prompts, tracks delegated IDE tasks on the Task Board, and remembers your project prefer/avoid feedback cues.',
      },
      {
        label: 'Agent Console Tab',
        detail: 'Inspect or execute the exact same undoable editor tool catalog locally and review a live log of remote IDE agent edits.',
      },
      {
        label: 'IDE Pairing (Settings → AI connection)',
        detail: 'Connect Cursor, Claude Code, Codex, Windsurf, or Antigravity over local loopback MCP (127.0.0.1) using your existing IDE subscription—no separate API keys.',
      },
      {
        label: 'Full (111) vs. Compact (28) & Auto-Eyes',
        detail: 'Use Compact profile to save agent tokens while keeping core drawing/animation tools; Auto-Eyes automatically returns visual PNG snapshots after edits so agents verify their own art.',
      },
    ],
    tip: 'Every edit made by a paired IDE agent is grouped on the CommandBus—one Ctrl+Z undoes the whole step.',
  },
  {
    id: 'export-timelapse',
    title: 'Export, Timelapse & File Formats',
    summary: 'Game-ready spritesheets, atlases, GIFs, Aseprite interop, and speedpaint videos.',
    icon: <Download className="h-3.5 w-3.5" aria-hidden />,
    accent: 'text-teal-300',
    keywords: ['export', 'png', 'spritesheet', 'atlas', 'json', 'phaser', 'godot', 'tileset', 'autotile', 'tres', 'unity', 'gif', 'aseprite', 'pixelforgeproj', 'timelapse', 'webm', 'save'],
    bullets: [
      {
        label: 'Pixel-True Exports, Clip Picker & Godot 3 / 4',
        detail: 'Pick clips and frames directly inside Export (dropdown or searchable multi-clip checklist with auto-Fit preview). Export single PNGs, Spritesheets + JSON metadata (Phaser, Godot, Unity, Aseprite), Master Atlases, Animated GIFs, Godot 4 SpriteFrames (.tres), and Godot 4.x / 3.x TileSets (.tres) with autotile rules (Atlas, 3×3 9-tile, 4-Bit 16-tile, 47-tile Blob), optional solid collision boxes, and custom res:// folder paths—honoring all layer blend modes up to 16× scale.',
      },
      {
        label: '1-Click Speedpaint Timelapse',
        detail: 'Open Timelapse from the top header to scrub your recorded painting + AI session and export crisp nearest-neighbor GIF or WebM videos.',
      },
      {
        label: 'Project Files & Autosave',
        detail: 'Saves lossless .pixelforgeproj v2 files (preserving layers, vectors, modifiers, style profile, and clips) with automatic local recovery and drag-and-drop image/Aseprite import.',
        keys: ['Ctrl+S'],
      },
    ],
    tip: 'Exports always use @pixelforge/core directly—grids, onion skins, selection ants, and Trace overlays never leak into your files.',
  },
]

export function SettingsGuide() {
  const [query, setQuery] = useState('')
  const [openIds, setOpenIds] = useState<string[]>(['workspace'])

  const normalizedQuery = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    if (!normalizedQuery) return GUIDE_SECTIONS
    const terms = normalizedQuery.split(/\s+/).filter(Boolean)
    return GUIDE_SECTIONS.filter((sec) => {
      const haystack = [
        sec.title,
        sec.summary,
        sec.tip ?? '',
        ...sec.keywords,
        ...sec.bullets.flatMap((b) => [b.label, b.detail, ...(b.keys ?? [])]),
      ]
        .join(' ')
        .toLowerCase()
      return terms.every((t) => haystack.includes(t))
    })
  }, [normalizedQuery])

  const allExpanded =
    filtered.length > 0 && filtered.every((sec) => openIds.includes(sec.id))

  const toggleSection = (id: string) => {
    setOpenIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const toggleAll = () => {
    if (allExpanded) {
      setOpenIds([])
    } else {
      setOpenIds(filtered.map((s) => s.id))
    }
  }

  return (
    <div className="space-y-3">
      {/* Search + expand/collapse controls */}
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search guide (vfx, trace, tiles, mcp, export)..."
            aria-label="Search PixelForge guide"
            className="h-8 border-zinc-800 bg-zinc-900/80 pl-8 pr-7 font-mono text-xs text-zinc-100 placeholder:text-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear guide search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {!normalizedQuery && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleAll}
            className="h-8 shrink-0 border border-zinc-800 bg-zinc-900/70 px-2.5 font-mono text-[10px] text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
      </div>

      {/* Topic count / filter summary */}
      <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <BookOpen className="h-3 w-3 text-teal-400" aria-hidden />
          {normalizedQuery
            ? `${filtered.length} of ${GUIDE_SECTIONS.length} topics matching "${query.trim()}"`
            : `${GUIDE_SECTIONS.length} studio topics · PixelForge AI v${RELEASE_VERSION}`}
        </span>
        <span>Works 100% offline</span>
      </div>

      {/* Collapsible topic cards */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-4 py-6 text-center font-mono text-xs text-zinc-400">
          No guide topics match &ldquo;{query.trim()}&rdquo;. Try searching for{' '}
          <span className="text-zinc-200">vfx</span>,{' '}
          <span className="text-zinc-200">tiles</span>,{' '}
          <span className="text-zinc-200">trace</span>, or{' '}
          <span className="text-zinc-200">mcp</span>.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((sec) => {
            const isOpen = normalizedQuery.length > 0 || openIds.includes(sec.id)
            return (
              <section
                key={sec.id}
                className="overflow-hidden rounded-lg border border-zinc-800/90 bg-zinc-900/45"
              >
                <button
                  type="button"
                  onClick={() => toggleSection(sec.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-zinc-900/90"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span className={`mt-0.5 shrink-0 ${sec.accent}`}>{sec.icon}</span>
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-medium text-zinc-100">{sec.title}</p>
                      <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">{sec.summary}</p>
                    </div>
                  </div>
                  <span className="shrink-0 text-zinc-500">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                    )}
                  </span>
                </button>

                {isOpen && (
                  <div className="space-y-2 border-t border-zinc-800/80 bg-zinc-950/40 px-3 py-2.5">
                    <ul className="space-y-1.5">
                      {sec.bullets.map((b) => (
                        <li key={b.label} className="text-[11px] leading-relaxed text-zinc-300">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-medium text-zinc-100">
                              {b.label}
                            </span>
                            {b.keys && b.keys.length > 0 && (
                              <span className="inline-flex flex-wrap items-center gap-1">
                                {b.keys.map((k) => (
                                  <kbd
                                    key={k}
                                    className="rounded border border-zinc-700/90 bg-zinc-900 px-1 py-0.5 font-mono text-[9px] leading-none text-zinc-300"
                                  >
                                    {k}
                                  </kbd>
                                ))}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">{b.detail}</p>
                        </li>
                      ))}
                    </ul>

                    {sec.tip && (
                      <div className="rounded border border-teal-900/50 bg-teal-950/20 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-teal-200/90">
                        <span className="font-semibold text-teal-300">Tip:</span> {sec.tip}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      {/* Footer link to full GitHub documentation */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-900/35 px-3 py-2 font-mono text-[10px] text-zinc-400">
        <span>Need full technical docs &amp; MCP schemas?</span>
        <a
          href={`${GITHUB_REPO_URL}/tree/main/docs`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-teal-300 underline-offset-2 hover:text-teal-200 hover:underline"
        >
          GitHub docs
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </div>
  )
}
