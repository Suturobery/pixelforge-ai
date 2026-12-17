import { describe, expect, test } from 'bun:test'
import {
  CommandBus,
  createProject,
  projectFromSerialized,
  serializeProjectV2,
  validateSerializedProjectV2OrThrow,
} from '@pixelforge/core'
import { groupClips, listClipGroups, resolveClipGroup } from '@/lib/pixelforge/clip-groups'

describe('Clip Groups / Folders', () => {
  test('resolves explicit group, Group/Name prefix, and ungrouped fallback deterministically', () => {
    const clips = [
      { id: 'c1', name: 'Idle', group: 'Hero' },
      { id: 'c2', name: 'Props/Barrel' },
      { id: 'c3', name: 'Walk', group: 'Hero' },
      { id: 'c4', name: 'Standalone' },
      { id: 'c5', name: 'Enemies/Slime', group: 'Bosses' },
    ]

    expect(resolveClipGroup(clips[0])).toBe('Hero')
    expect(resolveClipGroup(clips[1])).toBe('Props')
    expect(resolveClipGroup(clips[3])).toBe('')
    // Explicit group takes precedence over slash prefix
    expect(resolveClipGroup(clips[4])).toBe('Bosses')

    expect(listClipGroups(clips)).toEqual(['Bosses', 'Hero', 'Props'])

    const buckets = groupClips(clips)
    expect(buckets.map((b) => [b.label, b.clips.length])).toEqual([
      ['Bosses', 1],
      ['Hero', 2],
      ['Props', 1],
      ['Ungrouped', 1],
    ])
  })

  test('clip.setProps sets and clears group with undo/redo and survives .pixelforgeproj v2 round-trip', async () => {
    const project = createProject({ name: 'GroupedAssets', width: 16, height: 16 })
    const bus = new CommandBus(project)
    const clipId = bus.getProject().clips[0].id

    bus.execute('clip.setProps', { clipId, patch: { group: '  Hero  ' } }, 'ui')
    expect(bus.getProject().clips[0].group).toBe('Hero')

    // Round-trip through v2 serialization + schema validation
    const { projectJson, celPngs } = await serializeProjectV2(bus.getProject())
    validateSerializedProjectV2OrThrow(projectJson)
    const restored = await projectFromSerialized(projectJson, (src) => celPngs.get(src))
    expect(restored.clips[0].group).toBe('Hero')

    // Clearing group removes the property cleanly and is undoable
    bus.execute('clip.setProps', { clipId, patch: { group: '' } }, 'ui')
    expect(bus.getProject().clips[0].group).toBeUndefined()
    bus.undo()
    expect(bus.getProject().clips[0].group).toBe('Hero')
  })
})
