import { describe, expect, it } from 'vitest'
import {
  createClip,
  createProject,
  defaultSequence,
  sequenceDuration,
  type MediaAsset,
  type Project,
} from '../src/core/model'
import {
  addAssetClip,
  addMarker,
  addTextClip,
  addWatermarkClip,
  duplicateClip,
  freezeFrameAt,
  moveClip,
  removeClips,
  splitClip,
  trimClip,
} from '../src/core/ops'
import { defaultWatermark } from '../src/core/model'
import { secToTicks } from '../src/core/time'

function sampleAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: 'ast_1',
    name: 'gameplay.mp4',
    kind: 'video',
    mime: 'video/mp4',
    size: 1000,
    duration: secToTicks(60),
    width: 1920,
    height: 1080,
    fps: 30,
    sampleRate: 48_000,
    channels: 2,
    hash: 'h',
    blobKey: 'media/ast_1/gameplay.mp4',
    thumbnailKey: null,
    importedAt: 0,
    status: 'ready',
    warning: null,
    ...overrides,
  }
}

function projectWithClip(): { project: Project; clipId: string; trackId: string } {
  const project = createProject({ name: 'Test', width: 1920, height: 1080, fps: 30 })
  const asset = sampleAsset()
  project.assets.push(asset)
  const track = project.sequence.tracks.find((t) => t.kind === 'video')!
  const clip = addAssetClip(project, asset, track.id, 0)!
  return { project, clipId: clip.id, trackId: track.id }
}

describe('sequence setup', () => {
  it('creates four tracks and records the sequence format', () => {
    const seq = defaultSequence({ width: 1080, height: 1920, fps: 30 })
    expect(seq.tracks.map((t) => t.kind).sort()).toEqual(['audio', 'overlay', 'text', 'video'])
    expect(seq.width).toBe(1080)
    expect(seq.height).toBe(1920)
  })
})

describe('split', () => {
  it('splits a clip into two whose durations add up', () => {
    const { project, clipId } = projectWithClip()
    const before = project.sequence.tracks.flatMap((t) => t.clips)[0]
    const originalDuration = before.duration
    const originalInPoint = before.inPoint
    const half = before.start + Math.round(originalDuration / 2)
    const result = splitClip(project, clipId, half)
    expect(result).not.toBeNull()
    const clips = project.sequence.tracks.flatMap((t) => t.clips).sort((a, b) => a.start - b.start)
    expect(clips).toHaveLength(2)
    expect(clips[0].duration + clips[1].duration).toBe(originalDuration)
    expect(clips[1].start).toBe(half)
    expect(clips[1].inPoint).toBe(originalInPoint + clips[0].duration)
  })

  it('refuses a split outside the clip', () => {
    const { project, clipId } = projectWithClip()
    expect(splitClip(project, clipId, 0)).toBeNull()
    expect(splitClip(project, clipId, secToTicks(9999))).toBeNull()
  })
})

describe('trim', () => {
  it('trimming the head moves the in point', () => {
    const { project, clipId } = projectWithClip()
    const clip = project.sequence.tracks.flatMap((t) => t.clips)[0]
    const originalDuration = clip.duration
    trimClip(project, clipId, 'start', secToTicks(5))
    expect(clip.start).toBe(secToTicks(5))
    expect(clip.duration).toBe(originalDuration - secToTicks(5))
    expect(clip.inPoint).toBe(secToTicks(5))
  })

  it('extends a trimmed head back to the first frame of the source, never before it', () => {
    const { project, clipId } = projectWithClip()
    const clip = project.sequence.tracks.flatMap((t) => t.clips)[0]
    const originalDuration = clip.duration
    trimClip(project, clipId, 'start', secToTicks(2))
    expect(clip.start).toBe(secToTicks(2))
    expect(clip.inPoint).toBe(secToTicks(2))
    // Dragging the head further left stops at the source's first frame.
    trimClip(project, clipId, 'start', -secToTicks(10))
    expect(clip.start).toBe(0)
    expect(clip.inPoint).toBe(0)
    expect(clip.duration).toBe(originalDuration)
  })

  it('clamps the tail to the remaining source', () => {
    const { project, clipId } = projectWithClip()
    const clip = project.sequence.tracks.flatMap((t) => t.clips)[0]
    trimClip(project, clipId, 'end', secToTicks(500))
    expect(clip.start + clip.duration).toBeLessThanOrEqual(secToTicks(60) + 1)
  })

  it('keeps at least one frame', () => {
    const { project, clipId } = projectWithClip()
    const clip = project.sequence.tracks.flatMap((t) => t.clips)[0]
    trimClip(project, clipId, 'end', clip.start)
    expect(clip.duration).toBeGreaterThan(0)
  })
})

describe('move and duplicate', () => {
  it('moves a clip between compatible tracks', () => {
    const { project, clipId, trackId } = projectWithClip()
    const second = addAssetClip(project, project.assets[0], project.sequence.tracks.find((t) => t.id !== trackId && t.kind !== 'audio' && t.kind !== 'text')!.id, 0)!
    moveClip(project, clipId, second.trackId, secToTicks(12))
    const clip = project.sequence.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)!
    expect(clip.trackId).toBe(second.trackId)
    expect(clip.start).toBe(secToTicks(12))
  })

  it('refuses to move audio onto a picture track', () => {
    const { project, clipId, trackId } = projectWithClip()
    const audioTrack = project.sequence.tracks.find((t) => t.kind === 'audio')!
    moveClip(project, clipId, audioTrack.id, 0)
    expect(project.sequence.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)!.trackId).toBe(trackId)
  })

  it('duplicates after the original', () => {
    const { project, clipId } = projectWithClip()
    const original = project.sequence.tracks.flatMap((t) => t.clips)[0]
    const copy = duplicateClip(project, clipId)
    expect(copy).not.toBeNull()
    expect(copy!.start).toBe(original.start + original.duration)
    expect(project.sequence.tracks.flatMap((t) => t.clips)).toHaveLength(2)
  })
})

describe('delete', () => {
  it('ripple delete closes the gap on the same track', () => {
    const { project, clipId } = projectWithClip()
    const track = project.sequence.tracks.find((t) => t.kind === 'video')!
    const second = addAssetClip(project, project.assets[0], track.id, secToTicks(70), { duration: secToTicks(5) })!
    const secondStart = second.start
    const first = track.clips.find((c) => c.id === clipId)!
    removeClips(project, [clipId], true)
    expect(track.clips).toHaveLength(1)
    expect(track.clips[0].start).toBe(secondStart - first.duration)
  })

  it('plain delete leaves a gap', () => {
    const { project, clipId } = projectWithClip()
    const track = project.sequence.tracks.find((t) => t.kind === 'video')!
    const second = addAssetClip(project, project.assets[0], track.id, secToTicks(70), { duration: secToTicks(5) })!
    const secondStart = second.start
    removeClips(project, [clipId], false)
    expect(track.clips[0].start).toBe(secondStart)
  })
})

describe('freeze frame', () => {
  it('inserts a still and pushes later clips right', () => {
    const { project, clipId } = projectWithClip()
    const track = project.sequence.tracks.find((t) => t.kind === 'video')!
    const hold = freezeFrameAt(project, clipId, secToTicks(10), secToTicks(3))
    expect(hold).not.toBeNull()
    expect(hold!.frozen).toBe(true)
    const clips = [...track.clips].sort((a, b) => a.start - b.start)
    expect(clips.length).toBe(3)
    expect(sequenceDuration(project.sequence)).toBe(secToTicks(63))
  })
})

describe('text and watermark clips', () => {
  it('adds a title on the text track', () => {
    const project = createProject({ name: 'T', width: 1920, height: 1080, fps: 30 })
    const clip = addTextClip(project, secToTicks(2), 'Chapter one')
    expect(clip).not.toBeNull()
    expect(clip!.text?.content).toBe('Chapter one')
    expect(project.sequence.tracks.find((t) => t.kind === 'text')!.clips).toHaveLength(1)
  })

  it('spans a watermark across the sequence', () => {
    const { project } = projectWithClip()
    const clip = addWatermarkClip(project, defaultWatermark())
    expect(clip).not.toBeNull()
    expect(clip!.duration).toBeGreaterThanOrEqual(secToTicks(60))
    expect(clip!.watermark?.anchor).toBe('br')
  })
})

describe('markers', () => {
  it('keeps markers sorted', () => {
    const project = createProject({ name: 'M', width: 1920, height: 1080, fps: 30 })
    addMarker(project, { ticks: secToTicks(30), label: 'Late', kind: 'chapter' })
    addMarker(project, { ticks: 0, label: 'Start', kind: 'chapter' })
    expect(project.markers.map((m) => m.label)).toEqual(['Start', 'Late'])
  })
})

describe('clip defaults', () => {
  it('a new clip is untransformed and untrimmed', () => {
    const clip = createClip({ trackId: 'trk_1', kind: 'text' })
    expect(clip.transform.scale).toBe(1)
    expect(clip.opacity).toBe(1)
    expect(clip.speed).toBe(1)
    expect(clip.effects).toEqual([])
  })
})
