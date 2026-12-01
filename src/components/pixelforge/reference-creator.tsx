// PixelForge AI — Reference & Offline Image Import panel.
//
// Cleans external images (PNG, JPG/JPEG, WebP, GIF, BMP, AVIF — e.g. sprites
// produced by external AI tools or IDEs) so they match an approved reference
// sprite and project style rules:
//   pick/import the reference (saved with the project via Style Lock) → import
//   a local image (fully offline) → grid-snap + palette-map + background cleanup
//   via core normalize-v2 → review original vs cleaned beside the reference →
//   add the cleaned candidate to the canvas as one editable layer (one undoable
//   op). Works on any canvas size.

'use client'

import { useEffect, useRef, useState } from 'react'
import {
  buildReferenceCandidate,
  buildReferencePrompt,
  cloneStyleProfile,
  composeFrameRgba,
  decodePng,
  defaultStyleProfile,
  encodePng,
  normalizeV2,
  STYLE_CAMERA_ANGLES,
  STYLE_REFERENCE_MAX_PNG_BASE64,
  validateStyleCandidate,
  type ReferenceCandidate,
  type StyleCameraAngle,
  type StyleCheck,
  type StyleProfile,
} from '@pixelforge/core'
import { getActiveClip, getActiveFrame, useEditor } from '@/lib/pixelforge/store'
import { buildSketchPack } from '@/lib/pixelforge/sketch-pack'
import { downloadData } from '@/lib/pixelforge/export'
import { slugify } from '@/lib/pixelforge/factory'
import { drawSpritePreview } from './sprite-preview'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { CheckCircle2, ImagePlus, Info, TriangleAlert, Upload, Wand2 } from 'lucide-react'

const MAX_CANDIDATES = 4
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/*'
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

function isPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
}

/**
 * Decode any browser-supported image (PNG, JPG/JPEG, WebP, GIF, BMP, AVIF) into
 * RGBA pixels and lossless PNG bytes. Native PNGs bypass re-encoding so pixel
 * art sprites keep exact original bytes.
 */
async function decodeImageFileToPng(file: File): Promise<{
  bytes: Uint8Array
  rgba: Uint8ClampedArray
  width: number
  height: number
}> {
  const raw = new Uint8Array(await file.arrayBuffer())
  if (isPngSignature(raw)) {
    const decoded = await decodePng(raw)
    return { bytes: raw, rgba: decoded.rgba, width: decoded.width, height: decoded.height }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Unsupported or unreadable image file.'))
      el.src = url
    })
    const width = img.naturalWidth
    const height = img.naturalHeight
    if (!width || !height) throw new Error('Image has zero dimensions.')
    const cv = document.createElement('canvas')
    cv.width = width
    cv.height = height
    const ctx = cv.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context unavailable.')
    ctx.drawImage(img, 0, 0)
    const rgba = ctx.getImageData(0, 0, width, height).data
    const bytes = await encodePng(width, height, rgba)
    return { bytes, rgba, width, height }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

interface ResolvedReference {
  label: string
  width: number
  height: number
  /** Composed RGBA preview pixels. */
  buffer: Uint8ClampedArray
  /** PNG bytes of the stored reference. */
  png: Uint8Array
}

/** Decode the saved reference (embedded PNG or project frame) into pixels. */
function useResolvedReference(
  profile: StyleProfile,
  project: ReturnType<typeof useEditor.getState>['project'],
  enabled: boolean,
) {
  const ref = profile.references[0] ?? null
  const pngBase64 = ref?.pngBase64 ?? null
  const refLabel = ref?.label ?? ''
  const refClipId = ref?.clipId ?? ''
  const refFrameId = ref?.frameId ?? ''
  const key = ref
    ? pngBase64
      ? `png:${ref.width}:${refLabel}:${pngBase64.length}:${pngBase64.slice(0, 24)}`
      : `frame:${refClipId}:${refFrameId}`
    : 'none'
  const [state, setState] = useState<{ key: string; value: ResolvedReference | null }>({ key: '', value: null })
  const decodedPngKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled || !ref) return
    let cancelled = false
    if (pngBase64) {
      if (decodedPngKeyRef.current === key) return
      let bytes: Uint8Array
      try {
        const bin = atob(pngBase64)
        bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      } catch {
        return
      }
      void decodePng(bytes)
        .then((img) => {
          if (cancelled) return
          decodedPngKeyRef.current = key
          setState({ key, value: { label: refLabel, width: img.width, height: img.height, buffer: img.rgba, png: bytes } })
        })
        .catch(() => {
          if (!cancelled) setState({ key, value: null })
        })
      return () => {
        cancelled = true
      }
    }
    decodedPngKeyRef.current = null
    const clip = project.clips.find((c) => c.id === refClipId)
    const frame = clip?.frames.find((f) => f.id === refFrameId) ?? clip?.frames[0]
    if (!clip || !frame) return
    try {
      const rgba = composeFrameRgba(project, clip, frame)
      void encodePng(project.width, project.height, rgba)
        .then((png) => {
          if (!cancelled) setState({ key, value: { label: refLabel, width: project.width, height: project.height, buffer: rgba, png } })
        })
        .catch(() => {
          if (!cancelled) setState({ key, value: null })
        })
    } catch {
      /* composition failure (dangling clip) — reference stays unavailable */
    }
    return () => {
      cancelled = true
    }
  }, [enabled, key, pngBase64, refLabel, refClipId, refFrameId, project, ref])

  return ref && state.key === key ? state.value : null
}

function CheckRow({ check }: { check: StyleCheck }) {
  const tone =
    check.status === 'pass'
      ? 'bg-emerald-500/10 text-emerald-300'
      : check.status === 'warning'
        ? 'bg-amber-500/10 text-amber-300'
        : 'bg-zinc-800/60 text-zinc-400'
  return (
    <li className={`flex items-start gap-1.5 rounded-md px-2 py-1.5 text-[11px] leading-snug ${tone}`}>
      {check.status === 'pass' ? (
        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
      ) : check.status === 'warning' ? (
        <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
      ) : (
        <Info className="mt-0.5 h-3 w-3 shrink-0" />
      )}
      <span>
        <span className="font-medium">{check.label}</span>
        <span className="block text-[10px] opacity-80">{check.detail}</span>
      </span>
    </li>
  )
}

/** Fit large sources in the panel and show an integer zoom for small sprites. */
function SpritePair({ rgba, width, height, caption }: {
  rgba: Uint8ClampedArray | null
  width: number
  height: number
  caption: string
}) {
  const primary = useRef<HTMLCanvasElement | null>(null)
  const enlarged = useRef<HTMLCanvasElement | null>(null)
  const longestSide = Math.max(width, height)
  const scale = Math.min(1, 96 / longestSide)
  const zoom = Math.floor(96 / longestSide)
  useEffect(() => {
    drawSpritePreview(primary.current, rgba, width, height)
    drawSpritePreview(enlarged.current, rgba, width, height)
  }, [rgba, width, height])
  return (
    <figure className="min-w-0 max-w-full text-center">
      <div className="flex flex-wrap items-end justify-center gap-1.5">
        <canvas
          ref={primary}
          className="h-auto max-w-full rounded border border-zinc-800"
          style={{ imageRendering: 'pixelated', width: width * scale }}
          aria-label={`${caption} preview`}
        />
        {zoom > 1 && (
          <canvas
            ref={enlarged}
            className="h-auto max-w-full rounded border border-zinc-700"
            style={{ imageRendering: 'pixelated', width: width * zoom }}
            aria-label={`${caption} at ${zoom}× zoom`}
          />
        )}
      </div>
      <figcaption className="mt-0.5 text-[10px] text-zinc-500">
        {caption} · {width}×{height}{zoom > 1 && ` · ${zoom}× zoom`}
      </figcaption>
    </figure>
  )
}

export function ReferenceCreator() {
  const projectKey = useEditor((s) => `${s.loadEpoch}-${s.project.width}x${s.project.height}`)
  return <ReferencePanel key={projectKey} />
}

type Sketch = ReferenceCandidate['original']
type ReviewedCandidate = ReferenceCandidate & { sketch: Sketch | null }

function ReferencePanel() {
  const isActiveTab = useEditor((s) => s.rightTab === 'reference')
  const project = useEditor((s) => s.project)
  const setStyleProfile = useEditor((s) => s.setStyleProfile)
  const importCandidateAsLayer = useEditor((s) => s.importCandidateAsLayer)
  const referenceDraft = useEditor((s) => s.referenceDraft)
  const setReferenceDraft = useEditor((s) => s.setReferenceDraft)
  const { toast } = useToast()

  const profile: StyleProfile = project.settings.styleProfile ?? defaultStyleProfile()
  const resolvedRef = useResolvedReference(profile, project, isActiveTab)

  const [brief, setBrief] = useState('')
  const [candidates, setCandidates] = useState<ReviewedCandidate[]>([])
  const [sketch, setSketch] = useState<Sketch | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importedName, setImportedName] = useState<string | null>(null)

  const briefRef = useRef<HTMLTextAreaElement | null>(null)
  const candidateFileRef = useRef<HTMLInputElement | null>(null)
  const referenceFileRef = useRef<HTMLInputElement | null>(null)

  const [adoptedRefDraft, setAdoptedRefDraft] = useState<string | null>(null)
  const [shouldGuideNoRef, setShouldGuideNoRef] = useState(false)
  if (referenceDraft && adoptedRefDraft !== referenceDraft) {
    setAdoptedRefDraft(referenceDraft)
    setBrief(referenceDraft)
    setShouldGuideNoRef(true)
  } else if (!referenceDraft && adoptedRefDraft !== null) {
    setAdoptedRefDraft(null)
  }

  useEffect(() => {
    if (referenceDraft && adoptedRefDraft === referenceDraft) {
      setReferenceDraft(null)
    }
  }, [referenceDraft, adoptedRefDraft, setReferenceDraft])

  const guidedNoRefRef = useRef(false)
  useEffect(() => {
    if (shouldGuideNoRef && !profile.references[0] && !guidedNoRefRef.current) {
      guidedNoRefRef.current = true
      toast({
        title: 'No approved reference yet',
        description: 'Import a reference image (PNG, JPG, WebP, GIF) or pick a clip frame in section 2 — the label stays prefilled.',
      })
    }
  }, [shouldGuideNoRef, profile.references, toast])

  const patchProfile = (patch: Partial<StyleProfile>) => {
    setStyleProfile({ ...cloneStyleProfile(profile), ...patch })
  }

  // --- reference import (embedded with the project; supports PNG/JPG/WebP/GIF/BMP) ---
  const importReference = async (file: File) => {
    try {
      const decoded = await decodeImageFileToPng(file)
      let storeWidth = decoded.width
      let storeHeight = decoded.height
      let storeBytes = decoded.bytes
      let autoFitted = false

      if (decoded.width !== decoded.height || (decoded.width !== 16 && decoded.width !== 32)) {
        const refTarget = project.width === 16 && project.height === 16 ? 16 : 32
        const normalized = normalizeV2(decoded.rgba, decoded.width, decoded.height, {
          targetW: refTarget,
          targetH: refTarget,
          removeBg: profile.transparentBackground !== false,
          bgTolerance: 48,
          paletteMode: profile.paletteMode === 'enforce' ? 'project' : 'auto',
          palette: [...project.palette],
          maxColors: Math.max(2, Math.min(64, project.palette.length)),
          outlineCleanup: profile.outline !== 'none',
          fit: 'contain',
          paddingPct: 0.04,
          alphaThreshold: 128,
          strayCleanup: 'normal',
        })
        storeBytes = await encodePng(normalized.width, normalized.height, normalized.buffer)
        storeWidth = normalized.width
        storeHeight = normalized.height
        autoFitted = true
      }

      const b64 = bytesToBase64(storeBytes)
      if (b64.length > STYLE_REFERENCE_MAX_PNG_BASE64) {
        toast({
          title: 'Reference image too large to embed',
          description: 'Try a simpler or smaller sprite image so it fits inside the saved project file.',
          variant: 'destructive',
        })
        return
      }

      patchProfile({
        references: [{ clipId: '', frameId: '', label: file.name.slice(0, 80), pngBase64: b64, width: storeWidth, height: storeHeight }],
      })
      toast({
        title: 'Reference saved',
        description: autoFitted
          ? `"${file.name}" auto-fitted from ${decoded.width}×${decoded.height} to ${storeWidth}×${storeHeight} and stored with the project.`
          : `"${file.name}" (${storeWidth}×${storeHeight}) is stored with the project style.`,
      })
    } catch (err) {
      toast({
        title: 'Could not read that image',
        description: err instanceof Error ? err.message : 'Import failed — try a PNG, JPG, WebP, or GIF image.',
        variant: 'destructive',
      })
    }
  }

  const pickReferenceFromClips = (clipId: string) => {
    const clip = project.clips.find((c) => c.id === clipId)
    const frame = clip?.frames[0]
    if (!clip || !frame) return
    patchProfile({ references: [{ clipId: clip.id, frameId: frame.id, label: clip.name }] })
    toast({ title: 'Reference set', description: `"${clip.name}" frame 1 is now the approved reference.` })
  }

  const clearReference = () => {
    patchProfile({ references: [] })
    toast({ title: 'Reference cleared' })
  }

  // --- offline image import & cleanup (PNG, JPG, WebP, GIF, BMP, AVIF) -------
  const exportSketch = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const editor = useEditor.getState()
      const clip = getActiveClip(editor)
      const frame = getActiveFrame(editor)
      const buffer = composeFrameRgba(editor.project, clip, frame)
      const zip = await buildSketchPack({
        buffer,
        targetSize: Math.max(editor.project.width, editor.project.height),
        width: editor.project.width,
        height: editor.project.height,
        brief,
        profile,
        palette: project.palette,
        referencePng: resolvedRef?.png,
      })
      downloadData(new Blob([new Uint8Array(zip)], { type: 'application/zip' }), `${slugify(brief || clip.name) || 'sprite'}-sketch.zip`)
      setSketch({ buffer, width: editor.project.width, height: editor.project.height })
      toast({ title: 'Sketch pack ready', description: 'Unzip it and give the PNG files and prompt to your image tool.' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export the active frame.')
    } finally {
      setBusy(false)
    }
  }

  const pushCandidate = (candidate: ReviewedCandidate) => {
    setCandidates((list) => [candidate, ...list].slice(0, MAX_CANDIDATES))
    setSelectedIdx(0)
    setError(null)
  }

  const runImportCandidate = async (file: File) => {
    setBusy(true)
    setError(null)
    try {
      const decoded = await decodeImageFileToPng(file)
      const cleanBrief = (brief.trim() || file.name.replace(IMAGE_EXT_RE, '')).slice(0, 400)
      let candidate: ReferenceCandidate

      if (project.width === project.height && (project.width === 16 || project.width === 32)) {
        candidate = await buildReferenceCandidate({
          brief: cleanBrief,
          providerId: 'import',
          model: 'local-image',
          providerPng: decoded.bytes,
          reference: resolvedRef
            ? { buffer: resolvedRef.buffer, width: resolvedRef.width, height: resolvedRef.height }
            : { buffer: new Uint8ClampedArray(project.width * project.height * 4), width: project.width, height: project.height },
          palette: [...project.palette],
          profile,
          targetSize: project.width,
        })
      } else {
        const cleaned = normalizeV2(decoded.rgba, decoded.width, decoded.height, {
          targetW: project.width,
          targetH: project.height,
          removeBg: profile.transparentBackground !== false,
          bgTolerance: 48,
          paletteMode: profile.paletteMode === 'enforce' ? 'project' : 'auto',
          palette: [...project.palette],
          maxColors: Math.max(2, Math.min(64, project.palette.length)),
          outlineCleanup: profile.outline !== 'none',
          fit: 'contain',
          paddingPct: 0.04,
          alphaThreshold: 128,
          strayCleanup: 'normal',
        })
        const checks = validateStyleCandidate({
          buffer: cleaned.buffer,
          width: cleaned.width,
          height: cleaned.height,
          targetWidth: project.width,
          targetHeight: project.height,
          palette: project.palette,
          profile,
          grid: cleaned.stats.grid,
        })
        candidate = {
          brief: cleanBrief,
          prompt: buildReferencePrompt(cleanBrief, profile, Math.max(project.width, project.height)),
          providerId: 'import',
          model: 'local-image',
          original: { buffer: decoded.rgba, width: decoded.width, height: decoded.height },
          cleaned: { buffer: cleaned.buffer, width: cleaned.width, height: cleaned.height },
          stats: cleaned.stats,
          checks,
        }
      }

      pushCandidate({ ...candidate, sketch })
      toast({ title: 'Sprite cleaned', description: `Grid-snapped, palette-mapped, and fitted to ${project.width}×${project.height} — review it below.` })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  // --- commit -----------------------------------------------------------------
  const selected = candidates[selectedIdx] ?? null

  const addToCanvas = () => {
    if (!selected) return
    const name = slugify(selected.brief || 'imported-asset')
    const result = importCandidateAsLayer(selected.cleaned.buffer, name)
    if (result) {
      toast({ title: 'Added to canvas', description: `"${name}" is a new editable layer in the current clip (one undo step).` })
    }
  }

  const importAnother = () => {
    setBrief('')
    setSelectedIdx(0)
    briefRef.current?.focus()
    toast({ title: 'Ready for next image', description: 'The reference and project style rules stay applied.' })
  }

  return (
    <div className="pixelforge-scroll mx-auto h-full min-h-0 w-full max-w-[520px] space-y-3 overflow-y-auto p-3" data-testid="reference-creator">
      {/* ---------------------------- style ---------------------------- */}
      <section aria-label="Project style" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-500/15 text-[10px] font-semibold text-teal-300">1</span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Project style</span>
          </span>
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Switch
              checked={profile.enabled}
              onCheckedChange={(v) => patchProfile({ enabled: v })}
              aria-label="Style Lock enabled"
              className="scale-90"
            />
            {profile.enabled ? 'ON' : 'off'}
          </label>
        </header>
        <div className="grid min-w-0 grid-cols-1 gap-2 @min-[340px]:grid-cols-2">
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Camera angle</Label>
            <Select
              value={profile.cameraAngle ?? 'side view'}
              onValueChange={(v) => patchProfile({ cameraAngle: v as StyleCameraAngle })}
            >
              <SelectTrigger className="h-7 w-full text-xs" aria-label="Camera angle"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STYLE_CAMERA_ANGLES.map((a) => (
                  <SelectItem key={a} value={a} className="text-xs">{a}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Lighting</Label>
            <Select value={profile.lighting} onValueChange={(v) => patchProfile({ lighting: v as StyleProfile['lighting'] })}>
              <SelectTrigger className="h-7 w-full text-xs" aria-label="Lighting"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['top-left', 'top', 'front', 'flat'].map((l) => (
                  <SelectItem key={l} value={l} className="text-xs">{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Outline</Label>
            <Select value={profile.outline} onValueChange={(v) => patchProfile({ outline: v as StyleProfile['outline'] })}>
              <SelectTrigger className="h-7 w-full text-xs" aria-label="Outline"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['dark-1px', 'light-1px', 'none'].map((o) => (
                  <SelectItem key={o} value={o} className="text-xs">{o}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0">
            <Label className="text-[11px] font-medium text-zinc-400">Palette policy</Label>
            <Select value={profile.paletteMode} onValueChange={(v) => patchProfile({ paletteMode: v as StyleProfile['paletteMode'] })}>
              <SelectTrigger className="h-7 w-full text-xs" aria-label="Palette policy"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['enforce', 'prefer', 'none'].map((m) => (
                  <SelectItem key={m} value={m} className="text-xs">{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="mt-1.5 text-[10px] leading-snug text-zinc-500">
          Saved with the project · {project.width}×{project.height} canvas · {project.palette.length} palette colors
        </p>
      </section>

      {/* ---------------------------- reference ---------------------------- */}
      <section aria-label="Approved reference" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-500/15 text-[10px] font-semibold text-teal-300">2</span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Approved reference</span>
        </header>
        {resolvedRef ? (
          <div className="mb-2 flex flex-wrap items-start gap-3">
            <SpritePair rgba={resolvedRef.buffer} width={resolvedRef.width} height={resolvedRef.height} caption="reference" />
            <div className="min-w-[160px] flex-1">
              <p className="truncate text-xs font-medium text-zinc-200">{resolvedRef.label}</p>
              <p className="text-[10px] text-zinc-500">
                {resolvedRef.width}×{resolvedRef.height} · stored with the project
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" className="h-6 gap-1 px-2 text-[10px]" onClick={() => referenceFileRef.current?.click()}>
                  <Upload className="h-3 w-3" /> Replace image…
                </Button>
                <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px] text-zinc-400" onClick={clearReference}>
                  Clear
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mb-2 space-y-2">
            <p className="text-[11px] leading-snug text-zinc-500">
              Optionally import an approved reference image (PNG, JPG, WebP, or GIF — auto-fitted cleanly) or pick a frame
              from your project to compare cleaned imports side-by-side.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" className="h-7 gap-1 rounded-md bg-teal-600 px-2.5 text-xs font-medium hover:bg-teal-500" onClick={() => referenceFileRef.current?.click()}>
                <ImagePlus className="h-3.5 w-3.5" /> Import reference image…
              </Button>
              {project.clips.length > 0 && (
                <Select onValueChange={pickReferenceFromClips}>
                  <SelectTrigger className="h-7 w-[170px] text-xs" aria-label="Pick a project frame as reference">
                    <SelectValue placeholder="…or pick a clip frame" />
                  </SelectTrigger>
                  <SelectContent className="max-h-48">
                    {project.clips.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-xs">
                        {c.name} ({c.frames.length}f)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>
        )}
        <input
          ref={referenceFileRef}
          type="file"
          accept={IMAGE_ACCEPT}
          className="hidden"
          aria-label="Import reference image file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importReference(file)
            e.target.value = ''
          }}
        />
      </section>

      {/* ---------------------------- offline image import ---------------------------- */}
      <section aria-label="Import and clean image" className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-3">
        <header className="mb-2.5 flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-500/15 text-[10px] font-semibold text-teal-300">3</span>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Import &amp; clean image</span>
        </header>
        <textarea
          ref={briefRef}
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          placeholder='Layer name or brief (optional) — e.g. "forest-mage"'
          aria-label="Asset label"
          className="min-h-[48px] w-full resize-none rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600"
          spellCheck={false}
        />
        <div className="mt-2 space-y-2">
          <Button size="sm" variant="outline" className="w-full text-xs"
            disabled={busy}
            onClick={() => void exportSketch()}>
            Export active frame as sketch pack ({project.width}×{project.height})
          </Button>
          <p className="text-[10px] leading-snug text-zinc-500">
            Give your image tool the sketch, silhouette and shading study, and prompt from the ZIP. Import the result below.
          </p>
          {sketch && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SpritePair width={sketch.width} height={sketch.height} rgba={sketch.buffer} caption="Sketch for next import" />
              <Button size="sm" variant="ghost" onClick={() => setSketch(null)}>Clear sketch</Button>
            </div>
          )}
          <Button
            className="h-8 w-full gap-1.5 rounded-md bg-teal-600 text-xs font-medium text-white hover:bg-teal-500"
            onClick={() => candidateFileRef.current?.click()}
            disabled={busy}
            aria-label="Import image to clean"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" /> Import Image (PNG, JPG, WebP, GIF)
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] leading-snug text-zinc-500">
          Fully offline: pick any PNG, JPG, WebP, GIF, or BMP — PixelForge detects its pixel grid, removes the
          background, maps to your project palette, and fits it cleanly to {project.width}×{project.height}.
          PNG is best for lossless transparency, while JPG/WebP are auto-converted locally.
        </p>
        <input
          ref={candidateFileRef}
          type="file"
          accept={IMAGE_ACCEPT}
          className="hidden"
          aria-label="Import candidate image file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) {
              setImportedName(file.name)
              void runImportCandidate(file)
            }
            e.target.value = ''
          }}
        />
        {error && (
          <p role="alert" className="mt-2 rounded-md bg-red-950/40 px-2 py-1.5 text-[11px] leading-snug text-red-300">
            {error}
          </p>
        )}
        {importedName && (
          <p className="mt-1.5 truncate text-[10px] text-zinc-500">Last imported: {importedName}</p>
        )}
      </section>

      {/* ---------------------------- candidates ---------------------------- */}
      {candidates.length > 0 && (
        <section aria-label="Candidates" className="rounded-xl border border-teal-800/50 bg-teal-950/10 p-3">
          <header className="mb-2.5 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-500/15 text-[10px] font-semibold text-teal-300">4</span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">Cleaned imports</span>
            </span>
            <span className="font-mono text-[10px] text-zinc-500">
              {candidates.length} kept · offline
            </span>
          </header>
          <div className="mb-2.5 flex flex-wrap gap-1">
            {candidates.map((c, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === selectedIdx}
                onClick={() => setSelectedIdx(i)}
                className={`max-w-[150px] truncate rounded-md border px-2 py-1 text-[10px] ${
                  i === selectedIdx ? 'border-teal-500/60 bg-teal-950/40 text-teal-200' : 'border-zinc-800 bg-zinc-950/60 text-zinc-400'
                }`}
                title={c.brief}
              >
                {c.brief || 'import'} · {c.cleaned.width}×{c.cleaned.height}
              </button>
            ))}
          </div>
          {selected && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-start gap-3 rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2.5">
                {selected.sketch && <SpritePair width={selected.sketch.width} height={selected.sketch.height} rgba={selected.sketch.buffer} caption="sketch" />}
                {resolvedRef && <SpritePair rgba={resolvedRef.buffer} width={resolvedRef.width} height={resolvedRef.height} caption="reference" />}
                <SpritePair rgba={selected.original.buffer} width={selected.original.width} height={selected.original.height} caption="original" />
                <SpritePair rgba={selected.cleaned.buffer} width={selected.cleaned.width} height={selected.cleaned.height} caption="cleaned" />
                <p className="w-full self-center text-[11px] leading-snug text-zinc-500">
                  Original vs cleaned — catch lost detail before approving. Cleaned is palette-mapped
                  ({selected.stats.colorsOut} colors), background removed ({selected.stats.bgRemoved} px), fitted to{' '}
                  {selected.cleaned.width}×{selected.cleaned.height}.
                </p>
              </div>
              <ul className="space-y-1" aria-label="Technical checks">
                {selected.checks.map((c) => (
                  <CheckRow key={c.id} check={c} />
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  className="h-8 min-w-0 flex-1 whitespace-normal rounded-md bg-teal-600 text-xs font-medium text-white hover:bg-teal-500"
                  onClick={addToCanvas}
                  aria-label="Add candidate to canvas"
                >
                  <ImagePlus className="h-3.5 w-3.5 shrink-0" /> Add &ldquo;{(selected.brief || 'import').slice(0, 24)}&rdquo; to Canvas
                </Button>
                <Button
                  variant="outline"
                  className="h-8 min-w-0 flex-1 whitespace-normal gap-1.5 rounded-md border-zinc-700 text-xs"
                  onClick={importAnother}
                  aria-label="Import another image"
                >
                  <Wand2 className="h-3.5 w-3.5 shrink-0" /> Import Another
                </Button>
              </div>
              <p className="text-center text-[10px] leading-snug text-zinc-500">
                One undoable layer · source artwork untouched · checks are technical — approval is yours
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
