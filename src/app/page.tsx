// PixelForge AI — the studio.
//
// Layout (dark studio shell, per the original evidence screenshots):
//   ┌──────────────────────────────────────────────────────────────┐
//   │ Header — logo · project name · New/Open/Save · undo/redo · ⚙ Export │
//   ├──┬───────────────────────────────────────────────┬───────────┤
//   │ T│                                               │ PANELS    │
//   │ o│              CanvasStage                      │ [Layers | AI | Agent] │
//   │ o│   (floating palette · view bar · tool options │           │
//   │ l│    · preview overlay live inside the stage)   │           │
//   │ s├───────────────────────────────────────────────┤           │
//   │  │ Timeline — transport · scrubber · frames strip │           │
//   ├──┴───────────────────────────────────────────────┴───────────┤
//   │ Footer — size · zoom · hover · tool · clip/frame · save state │
//   └──────────────────────────────────────────────────────────────┘
//
// The page owns NO editor state: everything reads the zustand store; every
// mutation goes through the CommandBus. Keyboard shortcuts and the shared
// playback controller are wired here.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { importAseprite } from '@pixelforge/core'
import { getBus, useEditor, type RightTab } from '@/lib/pixelforge/store'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import {
  hydrateDesktopSettings,
  startDesktopSettingsSync,
  useAppSettings,
} from '@/lib/pixelforge/settings'
import { createProject } from '@/lib/pixelforge/factory'
import { PALETTES } from '@/lib/pixelforge/palettes'
import { initMcpBridge } from '@/lib/pixelforge/mcp-bridge'
import { restoreLastProject } from '@/lib/pixelforge/last-session'
import { autosaveProjectFile } from '@/lib/pixelforge/project-files'
import { isDesktop } from '@/lib/pixelforge/desktop-bridge'
import { useSaveProject } from '@/components/pixelforge/use-save'
import { useKeyboardShortcuts } from '@/components/pixelforge/use-keyboard'
import { useIsMobile } from '@/components/pixelforge/use-is-mobile'
import { Layers, Grid3X3, Brain, Bot, PersonStanding, Images, PanelRightClose, Maximize2, Minimize2, Flame } from 'lucide-react'
import { Header } from '@/components/pixelforge/header'
import { ToolRail } from '@/components/pixelforge/tool-rail'
import { CanvasStage } from '@/components/pixelforge/canvas-stage'
import { Timeline } from '@/components/pixelforge/timeline'
import { LayersPanel } from '@/components/pixelforge/layers-panel'
import { TilesPanel } from '@/components/pixelforge/tiles-panel'
import { ClipsContactSheetDialog } from '@/components/pixelforge/contact-sheet-dialog'
import { OnboardingTour } from '@/components/pixelforge/onboarding-tour'
import { SecondBrain } from '@/components/pixelforge/second-brain'
import { AgentPanel } from '@/components/pixelforge/agent-panel'
import { MotionPanel } from '@/components/pixelforge/motion-panel'
import { VfxPanel } from '@/components/pixelforge/vfx-panel'
import { ReferenceCreator } from '@/components/pixelforge/reference-creator'
import { Footer } from '@/components/pixelforge/footer'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'

const RIGHT_TABS: { id: RightTab; label: string; icon: React.ReactNode; tone: 'ember' | 'frost' }[] = [
  { id: 'layers', label: 'Layers', tone: 'ember', icon: <Layers className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'tiles', label: 'Tiles', tone: 'ember', icon: <Grid3X3 className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'agent', label: 'Agent', tone: 'frost', icon: <Bot className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'brain', label: 'Brain', tone: 'frost', icon: <Brain className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'motion', label: 'Motion', tone: 'frost', icon: <PersonStanding className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'vfx', label: 'VFX', tone: 'ember', icon: <Flame className="h-3.5 w-3.5" aria-hidden /> },
  { id: 'reference', label: 'Style', tone: 'ember', icon: <Images className="h-3.5 w-3.5" aria-hidden /> },
]

const RIGHT_TAB_GROUPS = [
  { label: 'Artwork', tabs: ['layers', 'tiles', 'reference'] as RightTab[] },
  { label: 'Animate', tabs: ['motion', 'vfx'] as RightTab[] },
  { label: 'Assist', tabs: ['agent', 'brain'] as RightTab[] },
] as const

function RightDock({ mobile }: { mobile: boolean }) {
  const rightTab = useEditor((s) => s.rightTab)
  const setRightTab = useEditor((s) => s.setRightTab)
  const rightOpen = useEditor((s) => s.rightOpen)
  const setRightOpen = useEditor((s) => s.setRightOpen)
  const rightWidth = useEditor((s) => s.rightWidth)
  const setRightWidth = useEditor((s) => s.setRightWidth)
  const dragRef = useRef<{ startX: number; startW: number } | null>(null)
  // expand toggle: remembers the dragged width so collapse restores it
  const [expanded, setExpanded] = useState(false)
  const preExpandWidth = useRef(320)

  // on phones the dock is a slide-over drawer and starts CLOSED so the
  // canvas + timeline always get the full width (mobile UI audit fix).
  // Drawer state lives in the store so requestRightTab can open it from any
  // event handler without store writes during render (React 19 warns when a
  // render updates another subscribed component, e.g. CanvasStage).
  const drawerOpen = useEditor((s) => s.rightDrawerOpen)
  const setDrawerOpen = useEditor((s) => s.setRightDrawerOpen)
  const open = mobile ? drawerOpen : rightOpen
  const setOpen = (v: boolean) => (mobile ? setDrawerOpen(v) : setRightOpen(v))

  // Keep the documented Brain shortcut functional even when the panels dock
  // is hidden (or is a closed drawer on small screens). Keydown = event
  // context, so store writes here are fine.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.key.toLowerCase() !== 'b') return
      event.preventDefault()
      useEditor.getState().requestRightTab('brain')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Show panels"
        className="w-6 shrink-0 border-l border-zinc-800/80 bg-zinc-950/60 text-[10px] font-semibold uppercase tracking-widest text-zinc-500 hover:text-teal-400 [writing-mode:vertical-rl]"
      >
        Panels
      </button>
    )
  }

  return (
    <>
      {/* phone drawer: dim + tap-outside to close (desktop has no backdrop) */}
      {mobile && (
        <button
          type="button"
          aria-label="Hide panels"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="absolute inset-0 z-30 cursor-default bg-black/40"
        />
      )}
      <aside
        aria-label="Panels"
          className={
            mobile
              ? '@container absolute inset-y-0 right-0 z-40 flex w-[min(85vw,320px)] flex-col border-l border-zinc-800/80 bg-zinc-950/95 shadow-2xl'
              : '@container relative flex min-w-0 shrink-0 flex-col border-l border-zinc-800/80 bg-zinc-950/95'
          }
        style={mobile ? undefined : { width: rightWidth }}
      >
        {/* PANELS header row (original studio chrome) */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-zinc-800/80 pl-3 pr-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Panels</span>
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => {
                if (expanded) {
                  setRightWidth(preExpandWidth.current)
                  setExpanded(false)
                } else {
                  preExpandWidth.current = rightWidth
                  setRightWidth(560)
                  setExpanded(true)
                }
              }}
              aria-label={expanded ? 'Collapse panels' : 'Expand panels'}
              aria-pressed={expanded}
              title={expanded ? 'Collapse panel dock' : 'Expand panel dock'}
              className="rounded-md p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Hide panels"
              title="Hide panel dock"
              className="rounded-md p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
            >
              <PanelRightClose className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* tab bar — macOS segmented control; blue = artist panels, indigo = machine panels */}
        <div role="tablist" aria-label="Panel tabs" className="shrink-0 border-b border-zinc-800/80 p-2">
          <div className="space-y-1.5">
            {RIGHT_TAB_GROUPS.map((group) => (
              <div key={group.label} className="flex min-w-0 items-center gap-1.5">
                <span className="w-11 shrink-0 font-mono text-[9px] uppercase tracking-[0.04em] text-zinc-500">{group.label}</span>
                <div className="flex min-w-0 flex-1 gap-0.5 rounded-md bg-zinc-800/60 p-0.5">
                  {group.tabs.map((id) => {
                    const t = RIGHT_TABS.find((tab) => tab.id === id)!
                    return (
                      <button
                        key={t.id}
                        role="tab"
                        type="button"
                        aria-selected={rightTab === t.id}
                        onClick={() => setRightTab(t.id)}
                        title={
                          t.id === 'brain'
                            ? 'Brain (Ctrl+Shift+B)'
                            : t.id === 'reference'
                              ? 'Style Lock & Image Import'
                              : t.label
                        }
                        className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[11px] font-medium transition-all ${
                          rightTab === t.id
                            ? t.tone === 'frost'
                              ? 'bg-zinc-900/90 text-frost-300 shadow-sm ring-1 ring-white/10'
                              : 'bg-zinc-900/90 text-teal-400 shadow-sm ring-1 ring-white/10'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <span className="shrink-0">{t.icon}</span>
                        <span className="truncate">{t.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* panels stay MOUNTED across tab switches (keep-alive): drafts and
            live state in Brain/Motion/Agent survive switching to any other
            panel. Inactive ones are hidden, not unmounted. */}
        {([
          ['layers', <LayersPanel key="layers" />],
          ['tiles', <TilesPanel key="tiles" />],
          ['reference', <ReferenceCreator key="reference" />],
          ['brain', <SecondBrain key="brain" />],
          ['motion', <MotionPanel key="motion" />],
          ['vfx', <VfxPanel key="vfx" />],
          ['agent', <AgentPanel key="agent" />],
        ] as Array<[RightTab, React.ReactNode]>).map(([id, element]) => (
          <div
            key={id}
            role="tabpanel"
            aria-hidden={rightTab !== id}
            className={rightTab === id ? 'h-full min-h-0 w-full overflow-hidden' : 'hidden'}
          >
            {element}
          </div>
        ))}

      {/* width drag handle (desktop) */}
      {!mobile && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel dock"
          className="absolute left-0 top-0 h-full w-1 cursor-col-resize touch-none hover:bg-teal-500/40"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            dragRef.current = { startX: e.clientX, startW: rightWidth }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const d = dragRef.current
            if (!d) return
            setRightWidth(d.startW - (e.clientX - d.startX))
            const actualW = useEditor.getState().rightWidth
            const isWide = actualW >= 500
            setExpanded((cur) => (cur === isWide ? cur : isWide))
            if (!isWide) preExpandWidth.current = actualW
          }}
          onPointerUp={(e) => {
            dragRef.current = null
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId)
            }
          }}
          onPointerCancel={(e) => {
            dragRef.current = null
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId)
            }
          }}
          onLostPointerCapture={() => {
            dragRef.current = null
          }}
        />
      )}
      </aside>
    </>
  )
}

/** True when all dragged files are raster images (handled by CanvasStage, not the Aseprite drop modal). */
function isLikelyImageDrag(dt: DataTransfer | null): boolean {
  if (!dt?.items || dt.items.length === 0) return false
  let sawFile = false
  for (const item of Array.from(dt.items)) {
    if (item.kind !== 'file') continue
    sawFile = true
    if (!item.type.startsWith('image/')) return false
  }
  return sawFile
}

export default function Home() {
  const dirty = useEditor((s) => s.dirty)
  const docVersion = useEditor((s) => s.docVersion)
  const autosave = useEditor((s) => s.autosave)
  const autosaveDelay = useAppSettings((s) => s.autosaveDelay)
  const uiTextScale = useAppSettings((s) => s.uiTextScale)
  const { save } = useSaveProject()
  const mobile = useIsMobile()

  // skip the pre-hydration frame: the persisted settings store rehydrates
  // after first paint, and the factory-default layout (floating palette,
  // empty stage) flashes before the real one — hold a splash until mounted
  // (post-hydration flip is the point of this flag — not a data effect)
  const [mounted, setMounted] = useState(false)
  // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional mount flag, see comment above
  useEffect(() => setMounted(true), [])

  // Cmd/Ctrl+S · transport · tools — shared keyboard hook
  useKeyboardShortcuts(useCallback(() => void save(), [save]))

  // Debounced background autosave. Desktop must never call the manual Save
  // path here: an untitled desktop project has no file target yet, and manual
  // Save correctly opens a folder picker. Autosave simply waits for the user
  // to choose a file once, so Resize and every other edit stay picker-free.
  // Tracking `docVersion` ensures rapid edits debounce from the LAST edit and
  // re-arms autosave after any transient failure while `dirty` stays true.
  useEffect(() => {
    if (!autosave || !dirty) return
    void docVersion
    let t: ReturnType<typeof setTimeout> | null = null
    const clipCount = useEditor.getState().project.clips.length
    // Large multi-clip projects (100+ clips) use a gentler minimum autosave
    // debounce so rapid edits never thrash disk writes back-to-back.
    const minDelay = clipCount >= 100 ? 5000 : 500
    const delay = Math.max(minDelay, autosaveDelay)
    const run = () => {
      // Defer background autosave during active paint strokes OR animation
      // playback so large multi-clip archives never cause a mid-playback hitch.
      if (getBus().activeStroke || useEditor.getState().playing) {
        t = setTimeout(run, 1000)
        return
      }
      if (isDesktop()) void autosaveProjectFile()
      else void save(true)
    }
    t = setTimeout(run, delay)
    return () => {
      if (t !== null) clearTimeout(t)
    }
  }, [autosave, dirty, docVersion, autosaveDelay, save])

  // MCP editor bridge (renderer ⇄ mini-services/mcp-server) + desktop settings
  // vault hydrate/write-through. Browser-safe: both are no-ops outside their
  // environment, and the bridge guards itself against double-init.
  useEffect(() => {
    initMcpBridge()
    return startDesktopSettingsSync()
  }, [])

  // Hydrate desktop settings, apply startup view defaults (showGridDefault,
  // onionSkinDefault), restore the last saved project, or initialize the fresh
  // empty canvas with the user's Canvas defaults (size, clip FPS, palette).
  const { toast } = useToast()
  const [aseDragOver, setAseDragOver] = useState(false)
  const dragDepthRef = useRef(0)

  // Always clear drag-over modal if a drag ends outside or window loses focus
  useEffect(() => {
    const clearDrag = () => {
      dragDepthRef.current = 0
      setAseDragOver(false)
    }
    window.addEventListener('dragend', clearDrag)
    window.addEventListener('blur', clearDrag)
    return () => {
      window.removeEventListener('dragend', clearDrag)
      window.removeEventListener('blur', clearDrag)
    }
  }, [])
  useEffect(() => {
    if (!mounted) return
    let alive = true
    void (async () => {
      await hydrateDesktopSettings()
      if (!alive) return
      const s = useAppSettings.getState()
      const ed = useEditor.getState()
      ed.setShowGrid(s.showGridDefault)
      ed.setOnionSkin(s.onionSkinDefault)

      const restoredName = await restoreLastProject()
      if (!alive) return
      if (restoredName) {
        toast({ title: 'Last project restored', description: restoredName })
        return
      }
      // Fresh session (no saved project restored): apply Canvas defaults if
      // the user has not edited the starter canvas yet.
      const cur = useEditor.getState()
      if (!cur.dirty && !cur.canUndo && !cur.savedAt && !cur.filePath && !cur.projectId) {
        const targetSize = Math.max(16, Math.min(256, s.defaultSize))
        const targetFps = Math.max(1, Math.min(60, s.defaultClipFps))
        const targetPalette = PALETTES.find((p) => p.id === s.defaultPaletteId)?.colors
        const activeClip = cur.project.clips[0]
        const paletteMatches =
          !targetPalette ||
          (cur.project.palette.length === targetPalette.length &&
            cur.project.palette.every((c, idx) => c.toLowerCase() === targetPalette[idx]?.toLowerCase()))
        if (
          cur.project.width !== targetSize ||
          cur.project.height !== targetSize ||
          (activeClip && activeClip.fps !== targetFps) ||
          !paletteMatches
        ) {
          cur.newProject(
            createProject({
              name: 'untitled',
              width: targetSize,
              height: targetSize,
              fps: targetFps,
              palette: targetPalette,
            }),
            { dirty: false },
          )
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [mounted, toast])

  const handleStudioDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      const files = Array.from(e.dataTransfer?.files ?? [])
      const aseFile = files.find((f) => /\.(aseprite|ase)$/i.test(f.name))
      dragDepthRef.current = 0
      setAseDragOver(false)
      if (!aseFile) return
      e.preventDefault()
      if (
        useEditor.getState().dirty &&
        !(await confirmDialog({
          title: 'Discard unsaved changes?',
          message: `Import "${aseFile.name}"? Your current unsaved changes will be replaced.`,
          confirmLabel: 'Discard & Import',
          destructive: true,
        }))
      )
        return
      try {
        const bytes = new Uint8Array(await aseFile.arrayBuffer())
        const { project, stats, warnings } = await importAseprite(bytes, { name: aseFile.name })
        useEditor.getState().loadProject(project, { filePath: null, projectId: null })
        toast({
          title: `Imported ${project.name}`,
          description:
            warnings[0] ??
            `${stats.width}×${stats.height} · ${stats.layers} layer${stats.layers === 1 ? '' : 's'} · ${stats.frames} frame${stats.frames === 1 ? '' : 's'}`,
        })
      } catch (err) {
        toast({
          title: 'Aseprite import failed',
          description: err instanceof Error ? err.message : String(err),
          variant: 'destructive',
        })
      }
    },
    [toast],
  )

  // pre-mount paint: plain dark canvas only (Screen A removed — the studio
  // mounts directly; settings rehydrate within the first frame)
  if (!mounted) {
    return <div className="h-dvh bg-zinc-950" aria-hidden="true" />
  }

  return (
    <div
      className={cn('pixelforge-studio relative flex h-dvh min-h-0 flex-col overflow-hidden bg-zinc-950 text-zinc-100', uiTextScale === 'large' && 'pixelforge-text-large')}
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        if (isLikelyImageDrag(e.dataTransfer)) return
        dragDepthRef.current += 1
        setAseDragOver(true)
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        if (isLikelyImageDrag(e.dataTransfer)) return
        e.preventDefault()
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setAseDragOver(false)
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0
        setAseDragOver(false)
        void handleStudioDrop(e)
      }}
    >
      {aseDragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 grid place-items-center bg-zinc-950/75 backdrop-blur-sm">
          <div className="rounded-xl border border-teal-500/60 bg-zinc-900/95 px-6 py-4 text-center shadow-2xl">
            <p className="font-mono text-sm font-medium text-teal-300">Drop Aseprite file (.ase / .aseprite)</p>
            <p className="mt-1 font-mono text-xs text-zinc-400">Imports layers, frames, timings, tags, and palette</p>
          </div>
        </div>
      )}
      <Header />

      <div className="relative flex min-h-0 flex-1">
        <ToolRail />

        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasStage />
          <Timeline />
        </main>

        <RightDock mobile={mobile} />
      </div>


      {/* first-run onboarding (shown once per browser) */}
      <OnboardingTour />
      <ClipsContactSheetDialog />

      <Footer />
    </div>
  )
}
