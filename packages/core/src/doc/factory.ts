/**
 * Document factories v2 (v3.1 §2.4/§6): new clips default to a single layer
 * "Layer 1"; frames carry cels per layer; linked layers share one cel.
 * Ported from the prototype's factory.ts and re-targeted to the v2 model.
 */

import { uid } from '../id';
import type {
  Cel,
  CellBuffer,
  Clip,
  Frame,
  Layer,
  LoopMode,
  Project,
} from '../types/document';
import { CANVAS_MAX, CANVAS_MIN } from '../types/document';
import { cloneStyleProfile, defaultStyleProfile } from '../style-profile';
import { cloneVectorShapes } from '../pixels/vectors';

/** Default palette — the prototype's Forge-16 set (store.ts initialProject). */
export const DEFAULT_PALETTE: string[] = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070',
  '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7',
  '#f4f4f4', '#94b0c2', '#566c86', '#333c57',
];

export function clampCanvasSize(n: number): number {
  return Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, Math.round(n)));
}

export function createCel(width: number, height: number, linked = false, buffer?: CellBuffer): Cel {
  return {
    buffer: buffer ?? new Uint8ClampedArray(width * height * 4),
    linked,
  };
}

export function createLayer(name: string, linked = false): Layer {
  return {
    id: uid('ly'),
    name,
    visible: true,
    opacity: 1,
    linked,
  };
}

/**
 * A frame with a transparent cel per given layer. When `existingFrames` is
 * supplied, any linked layer reuses the clip's existing shared cel (same
 * buffer + vectors reference) instead of allocating a separate blank cel.
 */
export function createFrame(
  width: number,
  height: number,
  layers: Layer[],
  existingFrames?: Frame[],
): Frame {
  const cels: Record<string, Cel> = {};
  for (const layer of layers) {
    if (layer.linked && existingFrames) {
      const shared = existingFrames.find((f) => f.cels[layer.id])?.cels[layer.id];
      if (shared) {
        cels[layer.id] = shared.linked ? shared : { ...shared, linked: true };
        continue;
      }
    }
    cels[layer.id] = createCel(width, height, layer.linked);
  }
  return { id: uid('fr'), durationMs: 0, cels };
}

/**
 * Duplicate a frame "preserving cels exactly" (v3.1 §2.7):
 *  - normal layers → independent deep-copied buffers;
 *  - linked layers → the SAME shared cel object (that is what linked means).
 * Copy-on-write discipline is preserved either way: buffers are never
 * mutated in place, only replaced wholesale.
 */
export function duplicateFrame(frame: Frame, clipLayers: Layer[]): Frame {
  const cels: Record<string, Cel> = {};
  for (const layer of clipLayers) {
    const src = frame.cels[layer.id];
    if (!src) continue; // missing cel stays missing (transparent)
    if (layer.linked) {
      cels[layer.id] = src;
    } else {
      const vectors = cloneVectorShapes(src.vectors);
      cels[layer.id] = { buffer: new Uint8ClampedArray(src.buffer), linked: false, ...(vectors ? { vectors } : {}) };
    }
  }
  return { id: uid('fr'), durationMs: frame.durationMs, cels };
}

export interface CreateClipOptions {
  name: string;
  width: number;
  height: number;
  fps?: number;
  loop?: boolean;
  loopMode?: LoopMode;
  layerNames?: string[];
  /** Initial frame count (default 1). */
  frameCount?: number;
}

export function createClip(opts: CreateClipOptions): Clip {
  const fps = Math.min(60, Math.max(1, Math.round(opts.fps ?? 8)));
  const layers = (opts.layerNames && opts.layerNames.length > 0
    ? opts.layerNames
    : ['Layer 1']
  ).map((n) => createLayer(n));
  const frameCount = Math.max(1, Math.round(opts.frameCount ?? 1));
  const frames: Frame[] = [];
  for (let i = 0; i < frameCount; i++) frames.push(createFrame(opts.width, opts.height, layers, frames));
  return {
    id: uid('cl'),
    name: opts.name,
    fps,
    loop: opts.loop ?? true,
    loopMode: opts.loopMode ?? 'forward',
    layers,
    parts: [],
    frames,
    tags: [],
  };
}

export interface CreateProjectOptions {
  name?: string;
  width?: number;
  height?: number;
  palette?: string[];
  fps?: number;
  loop?: boolean;
  loopMode?: LoopMode;
  /** Server persistence id (web testbed); null while unsaved. */
  id?: string | null;
}

export function createProject(opts: CreateProjectOptions = {}): Project {
  const width = clampCanvasSize(opts.width ?? 32);
  const height = clampCanvasSize(opts.height ?? 32);
  return {
    id: opts.id ?? null,
    schemaVersion: 2,
    name: opts.name ?? 'untitled',
    width,
    height,
    palette: [...(opts.palette ?? DEFAULT_PALETTE)],
    settings: {
      paletteEnforce: true,
      styleProfile: defaultStyleProfile(),
      onion: { prev: 1, next: 0 },
    },
    clips: [
      createClip({
        name: 'idle',
        width,
        height,
        fps: opts.fps ?? 8,
        loop: opts.loop ?? true,
        loopMode: opts.loopMode ?? 'forward',
      }),
    ],
    trash: [],
  };
}

/** Deep clone including every cel buffer. Used sparingly (load/reset/tests). */
export function cloneProject(p: Project): Project {
  const celClones = new Map<Cel, Cel>();
  const cloneCel = (c: Cel): Cel => {
    const seen = celClones.get(c);
    if (seen) return seen; // linked cels stay shared in the clone
    const vectors = cloneVectorShapes(c.vectors);
    const copy: Cel = { buffer: new Uint8ClampedArray(c.buffer), linked: c.linked, ...(vectors ? { vectors } : {}) };
    celClones.set(c, copy);
    return copy;
  };
  return {
    ...p,
    palette: [...p.palette],
    settings: {
      paletteEnforce: p.settings.paletteEnforce,
      ...(p.settings.styleProfile ? { styleProfile: cloneStyleProfile(p.settings.styleProfile) } : {}),
      onion: { ...p.settings.onion },
    },
    trash: p.trash.map((t) => ({ ...t })),
    clips: p.clips.map((c) => ({
      ...c,
      layers: c.layers.map((l) => ({ ...l })),
      parts: c.parts.map((pt) => ({ ...pt })),
      tags: c.tags.map((t) => ({ ...t })),
      frames: c.frames.map((f) => ({
        ...f,
        cels: Object.fromEntries(
          Object.entries(f.cels).map(([k, cel]) => [k, cloneCel(cel)])
        ),
      })),
    })),
  };
}
