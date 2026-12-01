// PixelForge AI — top bar: identity, project name, file ops, undo/redo, export

'use client'

import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useEditor, isUsableProject } from '@/lib/pixelforge/store'
import { importLegacyProjectJson } from '@/lib/pixelforge/project-io'
import { rememberLastProject } from '@/lib/pixelforge/last-session'
import { AGENT_FETCH_HEADERS } from '@/lib/pixelforge/agent-headers'
import { desktopConfirm } from '@/lib/pixelforge/desktop-bridge'
import { isDesktop } from '@/lib/pixelforge/desktop-bridge'
import { listRecentProjectFiles, type RecentProjectFile } from '@/lib/pixelforge/recent-files'
import { openRecentProjectFromPath } from '@/lib/pixelforge/project-files'
import { useSaveProject } from './use-save'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  ArrowDownToLine,
  FilePlus2,
  FolderOpen,
  Save,
  Scaling,
  Undo2,
  Redo2,
  Download,
  Loader2,
  Rocket,
  Settings,
  Clock,
  Film,
  Star,
} from 'lucide-react'
import { NewProjectDialog, OpenProjectDialog, ResizeCanvasDialog } from './project-dialogs'
import { ExportDialog } from './export-dialog'
import { TimelapseDialog } from './timelapse-dialog'
import { SettingsDialog } from './settings-dialog'
import { UpdateDialog } from './update-dialog'
import {
  GITHUB_REPO_URL,
  hasPendingUpdate,
  setUpdateDialogOpen,
  useAppUpdates,
} from '@/lib/pixelforge/updates'
import {
  ensureTimelapseRecorderAttached,
  getTimelapseSnapshot,
  subscribeTimelapse,
} from '@/lib/pixelforge/timelapse'

interface ProjectSummary {
  id: string
  name: string
  updatedAt: string
}

type RecentEntry =
  | { kind: 'file'; file: RecentProjectFile }
  | { kind: 'database'; project: ProjectSummary }

/** Recents dropdown — last 6 saved projects, one click to open.
 *  Rendered through a portal with fixed positioning: the header is
 *  h-12 + overflow-hidden, which used to CLIP the inline dropdown
 *  entirely (the "menu behind the app" bug). */
function RecentProjects() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [recents, setRecents] = useState<RecentEntry[]>([])
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuTop, setMenuTop] = useState(0)

  useEffect(() => {
    if (!open) return
    const r = rootRef.current?.getBoundingClientRect()
    if (r) setMenuTop(r.bottom + 4)
    setLoading(true)
    if (isDesktop()) {
      setRecents(listRecentProjectFiles().slice(0, 6).map((file) => ({ kind: 'file' as const, file })))
      setLoading(false)
    } else {
    void fetch('/api/projects', { headers: AGENT_FETCH_HEADERS })
      .then((r2) => r2.json())
      .then((j: { projects?: ProjectSummary[] }) => {
        setRecents((j.projects ?? []).slice(0, 6).map((project) => ({ kind: 'database' as const, project })))
      })
      .catch(() => setRecents([]))
      .finally(() => setLoading(false))
    }
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!rootRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    return () => document.removeEventListener('mousedown', onDocDown)
  }, [open])

  const load = async (entry: RecentEntry) => {
    // same guard as the Open dialog — never discard unsaved work silently.
    // desktopConfirm: Electron has no window.confirm — native dialog instead.
    if (useEditor.getState().dirty && !(await desktopConfirm('Discard unsaved changes and open this project?'))) return
    setLoading(true)
    try {
      if (entry.kind === 'file') {
        const opened = await openRecentProjectFromPath(entry.file.path)
        if (opened) setOpen(false)
        return
      }
      const id = entry.project.id
      const res = await fetch(`/api/projects/${id}`, { headers: AGENT_FETCH_HEADERS })
      const json = (await res.json()) as { ok: boolean; project?: unknown }
      if (!json.ok) throw new Error('load failed')
      const { project } = await importLegacyProjectJson(json.project, id)
      if (!isUsableProject(project)) throw new Error('unusable')
      useEditor.getState().loadProject(project, { projectId: id })
      rememberLastProject(id)
      setOpen(false)
    } catch {
      setLoading(false)
    }
  }

  return (
    <div ref={rootRef} className="relative shrink-0">
      <Button
        variant="ghost"
        size="sm"
        aria-label="Recent projects"
        title="Recent projects"
        className="h-7 shrink-0 px-1.5 text-xs text-zinc-300 2xl:px-2.5"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Clock className="h-3.5 w-3.5 2xl:mr-1.5" />
        <span className="hidden 2xl:inline">Recents</span>
      </Button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: 'fixed', left: rootRef.current ? rootRef.current.getBoundingClientRect().left : 0, top: menuTop }}
            className="pixelforge-scroll z-50 max-h-64 w-56 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950/95 p-1 shadow-xl backdrop-blur-xl"
          >
            {loading && <p className="px-2 py-2 font-mono text-[10px] text-zinc-400">Loading…</p>}
            {!loading && recents.length === 0 && (
              <p className="px-2 py-2 font-mono text-[10px] text-zinc-400">No saved projects yet.</p>
            )}
            {recents.map((entry) => {
              const p = entry.kind === 'file' ? entry.file : entry.project
              return (
              <button
                key={entry.kind === 'file' ? entry.file.path : entry.project.id}
                type="button"
                role="menuitem"
                onClick={() => void load(entry)}
                className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left hover:bg-zinc-900"
              >
                <span className="w-full truncate font-mono text-xs text-zinc-200">{p.name}</span>
                <span className="font-mono text-[9px] text-zinc-500">{new Date(p.updatedAt).toLocaleString()}</span>
              </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}

const noopSubscribe = () => () => {}
function getDesktopChromeSnapshot(): 'none' | 'win' | 'mac' {
  if (!isDesktop()) return 'none'
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
  return isMac ? 'mac' : 'win'
}
function getDesktopChromeServerSnapshot(): 'none' | 'win' | 'mac' {
  return 'none'
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={className}
    >
      <path d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.51 0-.25-.01-.92-.01-1.8-2.92.63-3.54-1.41-3.54-1.41-.48-1.21-1.16-1.54-1.16-1.54-.95-.65.07-.64.07-.64 1.05.07 1.6 1.08 1.6 1.08.93 1.6 2.45 1.14 3.05.87.09-.68.36-1.14.66-1.4-2.33-.26-4.78-1.17-4.78-5.19 0-1.15.41-2.08 1.08-2.82-.11-.27-.47-1.34.1-2.78 0 0 .88-.28 2.89 1.08a10.1 10.1 0 0 1 2.63-.35c.89 0 1.79.12 2.63.35 2.01-1.36 2.89-1.08 2.89-1.08.57 1.44.21 2.51.1 2.78.67.74 1.08 1.67 1.08 2.82 0 4.03-2.46 4.92-4.8 5.18.38.32.71.96.71 1.94 0 1.4-.01 2.53-.01 2.87 0 .28.19.61.73.51A10.51 10.51 0 0 0 22.5 12C22.5 6.2 17.8 1.5 12 1.5Z" />
    </svg>
  )
}

const TimelapseCountBadge = memo(function TimelapseCountBadge() {
  const timelapse = useSyncExternalStore(subscribeTimelapse, getTimelapseSnapshot, getTimelapseSnapshot)
  if (timelapse.frames.length <= 1) return null
  return (
    <span className="rounded bg-teal-500/15 px-1 py-0.5 font-mono text-[9px] text-teal-300">
      {timelapse.frames.length}
    </span>
  )
})

export function Header() {
  const name = useEditor((s) => s.project.name)
  const setName = useEditor((s) => s.setName)
  const dirty = useEditor((s) => s.dirty)
  const canUndo = useEditor((s) => s.canUndo)
  const canRedo = useEditor((s) => s.canRedo)
  const undo = useEditor((s) => s.undo)
  const redo = useEditor((s) => s.redo)
  const { save, saving } = useSaveProject()
  const [newOpen, setNewOpen] = useState(false)
  const [openOpen, setOpenOpen] = useState(false)
  const [resizeOpen, setResizeOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [timelapseOpen, setTimelapseOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const { status: updateStatus } = useAppUpdates()
  const showUpdateButton = hasPendingUpdate(updateStatus)
  useEffect(() => {
    ensureTimelapseRecorderAttached()
  }, [])
  const desktopChrome = useSyncExternalStore(
    noopSubscribe,
    getDesktopChromeSnapshot,
    getDesktopChromeServerSnapshot,
  )

  return (
    <TooltipProvider delayDuration={200}>
      <header
        className={`relative z-40 flex h-12 shrink-0 items-center gap-1 overflow-hidden border-b border-zinc-800/80 bg-zinc-950 px-2 sm:gap-1.5 sm:px-3 ${
          desktopChrome !== 'none' ? 'pf-titlebar-drag' : ''
        }`}
        style={
          desktopChrome === 'win'
            ? { paddingRight: 148 }
            : desktopChrome === 'mac'
              ? { paddingLeft: 78 }
              : undefined
        }
      >
        {/* logo — Glow Grid mark (matches build/icon.svg): 2×2 tiles, teal glow column */}
        <div className="flex shrink-0 items-center gap-2" aria-label="PixelForge AI">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="shrink-0">
            <defs>
              <linearGradient id="pf-header-glow" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#5eead4" />
                <stop offset="1" stopColor="#14b8a6" />
              </linearGradient>
            </defs>
            <rect x="0.5" y="0.5" width="19" height="19" rx="4.5" fill="#09090b" />
            <rect x="2" y="2" width="7.5" height="7.5" rx="1.75" fill="#3f3f46" />
            <rect x="2" y="10.5" width="7.5" height="7.5" rx="1.75" fill="#52525b" />
            <rect x="10.5" y="2" width="7.5" height="7.5" rx="1.75" fill="#5eead4" />
            <rect x="10.5" y="10.5" width="7.5" height="7.5" rx="1.75" fill="url(#pf-header-glow)" />
          </svg>
          <span className="hidden text-[13px] font-semibold tracking-tight text-zinc-100 lg:inline">
            PixelForge <span className="text-teal-400">AI</span>
          </span>
        </div>

        <Separator orientation="vertical" className="mx-0.5 hidden h-6 shrink-0 bg-zinc-800 xl:block" />

        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="hidden h-7 w-28 min-w-0 shrink border-zinc-800 bg-zinc-900 text-xs xl:block 2xl:w-44"
          aria-label="Project name"
        />

        <Separator orientation="vertical" className="mx-0.5 hidden h-6 shrink-0 bg-zinc-800 xl:block" />

        <Button variant="ghost" size="sm" aria-label="New project" title="New project" className="h-7 shrink-0 px-1.5 text-xs text-zinc-300 2xl:px-2.5" onClick={() => setNewOpen(true)}>
          <FilePlus2 className="h-3.5 w-3.5 2xl:mr-1.5" /><span className="hidden 2xl:inline">New</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="Open project" title="Open project" className="h-7 shrink-0 px-1.5 text-xs text-zinc-300 2xl:px-2.5" onClick={() => setOpenOpen(true)}>
          <FolderOpen className="h-3.5 w-3.5 2xl:mr-1.5" /><span className="hidden 2xl:inline">Open</span>
        </Button>
        <RecentProjects />
        <Button variant="ghost" size="sm" aria-label="Save project" title="Save project" className="h-7 shrink-0 px-1.5 text-xs text-zinc-300 2xl:px-2.5" onClick={() => save()} disabled={saving}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin 2xl:mr-1.5" /> : <Save className="h-3.5 w-3.5 2xl:mr-1.5" />}
          <span className="hidden 2xl:inline">Save</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="Resize canvas" title="Resize canvas" className="h-7 shrink-0 px-1.5 text-xs text-zinc-300 2xl:px-2.5" onClick={() => setResizeOpen(true)}>
          <Scaling className="h-3.5 w-3.5 2xl:mr-1.5" /><span className="hidden 2xl:inline">Resize</span>
        </Button>

        <Separator orientation="vertical" className="mx-0.5 hidden h-6 shrink-0 bg-zinc-800 sm:block" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-zinc-400" onClick={undo} disabled={!canUndo} aria-label="Undo">
              <Undo2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Undo [Ctrl+Z]</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-zinc-400" onClick={redo} disabled={!canRedo} aria-label="Redo">
              <Redo2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Redo [Ctrl+Shift+Z]</TooltipContent>
        </Tooltip>

        {/* status */}
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
          <span className="hidden items-center gap-1.5 font-mono text-[10px] text-zinc-400 sm:flex" aria-live="polite">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${dirty ? 'bg-amber-400' : 'bg-emerald-500'}`}
              aria-hidden
            />
            <span className="hidden xl:inline">{dirty ? 'unsaved changes' : 'saved'}</span>
          </span>
          {showUpdateButton && updateStatus && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative h-7 w-7 shrink-0 border border-teal-500/35 bg-teal-500/10 text-teal-300 hover:bg-teal-500/20 hover:text-teal-200"
                  onClick={() => setUpdateDialogOpen(true)}
                  aria-label={
                    updateStatus.state === 'downloaded'
                      ? `Update ${updateStatus.version ? `v${updateStatus.version} ` : ''}ready to install`
                      : updateStatus.state === 'downloading'
                        ? `Downloading update ${updateStatus.progress ?? 0}%`
                        : `New update ${updateStatus.version ? `v${updateStatus.version} ` : ''}available`
                  }
                >
                  {updateStatus.state === 'downloading' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : updateStatus.state === 'downloaded' ? (
                    <Rocket className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                  )}
                  <span
                    aria-hidden
                    className={`absolute -right-0.5 -top-0.5 flex h-2 w-2 items-center justify-center rounded-full ${
                      updateStatus.state === 'downloaded' ? 'bg-emerald-400' : 'bg-teal-400'
                    }`}
                  >
                    {updateStatus.state === 'available' && (
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-400 opacity-75" />
                    )}
                  </span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {updateStatus.state === 'downloaded'
                  ? `Update ${updateStatus.version ? `v${updateStatus.version} ` : ''}ready — click to restart & install`
                  : updateStatus.state === 'downloading'
                    ? `Downloading ${updateStatus.version ? `v${updateStatus.version} ` : ''}(${updateStatus.progress ?? 0}%) — click for details`
                    : `New update ${updateStatus.version ? `v${updateStatus.version} ` : ''}available — click to view details & download`}
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Star PixelForge AI on GitHub"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
              >
                <GitHubMark className="h-4 w-4" />
              </a>
            </TooltipTrigger>
            <TooltipContent>
              <span className="inline-flex items-center gap-1">
                <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" aria-hidden />
                <span>PixelForge AI on GitHub</span>
              </span>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-zinc-400"
                onClick={() => setSettingsOpen(true)}
                aria-label="Settings"
              >
                <Settings className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Settings</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Export speedpaint timelapse"
                className="h-7 shrink-0 gap-1.5 whitespace-nowrap px-2 text-xs text-zinc-300 hover:text-teal-200"
                onClick={() => setTimelapseOpen(true)}
              >
                <Film className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                <span className="hidden md:inline">Timelapse</span>
                <TimelapseCountBadge />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Export Speedpaint Timelapse (GIF / WebM)</TooltipContent>
          </Tooltip>
          <Button
            size="sm"
            aria-label="Export assets"
            className="h-7 shrink-0 rounded-md bg-teal-600 px-2 text-xs font-medium text-white shadow-sm hover:bg-teal-500 sm:px-3"
            onClick={() => setExportOpen(true)}
          >
            <Download className="h-3.5 w-3.5 sm:mr-1" /> <span className="hidden sm:inline">Export</span>
          </Button>
        </div>
      </header>

      {newOpen && <NewProjectDialog open onOpenChange={setNewOpen} />}
      {openOpen && <OpenProjectDialog open onOpenChange={setOpenOpen} />}
      {resizeOpen && <ResizeCanvasDialog open onOpenChange={setResizeOpen} />}
      {exportOpen && <ExportDialog open onOpenChange={setExportOpen} />}
      {timelapseOpen && <TimelapseDialog open onOpenChange={setTimelapseOpen} />}
      {settingsOpen && <SettingsDialog open onOpenChange={setSettingsOpen} />}
      <UpdateDialog />
    </TooltipProvider>
  )
}
