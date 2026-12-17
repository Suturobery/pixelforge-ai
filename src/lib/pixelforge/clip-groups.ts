// PixelForge AI — shared Clip Group / Folder helpers.
// Supports explicit `clip.group` metadata AND automatic prefix grouping
// when a clip is named "Group/ClipName" (e.g. "Hero/Idle", "Props/Barrel").

export interface ClipGroupable {
  name: string
  group?: string
}

export interface ClipGroupBucket<T extends ClipGroupable> {
  /** Empty string '' represents Ungrouped clips. */
  group: string
  /** Display label ("Ungrouped" when group is ''). */
  label: string
  clips: T[]
}

/** Resolve a clip's effective group name ('' when ungrouped). */
export function resolveClipGroup(clip: ClipGroupable): string {
  const explicit = clip.group?.trim()
  if (explicit) return explicit
  const slash = clip.name.indexOf('/')
  if (slash > 0 && slash < clip.name.length - 1) {
    const prefix = clip.name.slice(0, slash).trim()
    if (prefix) return prefix
  }
  return ''
}

/** Unique sorted list of non-empty group names across all clips. */
export function listClipGroups(clips: readonly ClipGroupable[]): string[] {
  const set = new Set<string>()
  for (const c of clips) {
    const g = resolveClipGroup(c)
    if (g) set.add(g)
  }
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
}

/** Group clips into sorted named buckets followed by Ungrouped (if any). */
export function groupClips<T extends ClipGroupable>(clips: readonly T[]): ClipGroupBucket<T>[] {
  const byGroup = new Map<string, T[]>()
  for (const c of clips) {
    const g = resolveClipGroup(c)
    const list = byGroup.get(g)
    if (list) list.push(c)
    else byGroup.set(g, [c])
  }
  const namedKeys = [...byGroup.keys()]
    .filter((k) => k !== '')
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

  const out: ClipGroupBucket<T>[] = namedKeys.map((g) => ({
    group: g,
    label: g,
    clips: byGroup.get(g)!,
  }))
  const ungrouped = byGroup.get('')
  if (ungrouped && ungrouped.length > 0) {
    out.push({ group: '', label: 'Ungrouped', clips: ungrouped })
  }
  return out
}
