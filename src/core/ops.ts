/**
 * Every timeline mutation lives here as a plain function over a project draft.
 * These functions never touch React, the DOM, or the audio/video elements, which
 * is what makes them unit-testable and what lets undo/redo be exact.
 */
import { newId } from './ids'
import {
  assetById,
  clipById,
  createClip,
  defaultText,
  defaultWatermark,
  type Clip,
  type MediaAsset,
  type Marker,
  type MarkerKind,
  type Project,
  type Track,
  type TrackKind,
  type WatermarkStyle,
} from './model'
import { clamp, frameToTicks, snapTicksToFrame } from './time'

const MIN_FRAMES = 1

export function minDuration(project: Project): number {
  return frameToTicks(MIN_FRAMES, project.sequence.fps)
}

export function sourceDuration(project: Project, clip: Clip): number {
  if (clip.kind === 'image' || clip.kind === 'text' || clip.kind === 'watermark') {
    return Number.POSITIVE_INFINITY
  }
  const asset = assetById(project, clip.assetId)
  return asset && asset.duration > 0 ? asset.duration : Number.POSITIVE_INFINITY
}

/** Source time (ticks into the asset) at a timeline position. */
export function sourceTimeAt(clip: Clip, timeTicks: number): number {
  if (clip.frozen) return clip.inPoint
  const local = Math.max(0, timeTicks - clip.start)
  const scaled = local * clip.speed
  const src = assetDurationSafe(clip, scaled)
  return clip.reversed ? src : clip.inPoint + scaled
}

function assetDurationSafe(clip: Clip, scaled: number): number {
  return clip.inPoint + scaled
}

export function clipsOf(project: Project, trackId: string): Clip[] {
  const track = project.sequence.tracks.find((t) => t.id === trackId)
  return track ? track.clips : []
}

export function findTrack(project: Project, trackId: string): Track | undefined {
  return project.sequence.tracks.find((t) => t.id === trackId)
}

export function ensureTrack(project: Project, kind: TrackKind): Track {
  const existing = project.sequence.tracks.find((t) => t.kind === kind)
  if (existing) return existing
  const track: Track = {
    id: newId('trk'),
    kind,
    name: kind === 'audio' ? 'Audio' : kind === 'text' ? 'Titles' : kind === 'overlay' ? 'Overlay' : 'Video',
    locked: false,
    muted: false,
    hidden: false,
    solo: false,
    volume: 1,
    height: kind === 'audio' ? 62 : 74,
    clips: [],
  }
  if (kind === 'audio') project.sequence.tracks.push(track)
  else if (kind === 'video') project.sequence.tracks.splice(Math.min(2, project.sequence.tracks.length), 0, track)
  else project.sequence.tracks.unshift(track)
  return track
}

export function trackKindForAsset(asset: MediaAsset): TrackKind {
  if (asset.kind === 'audio') return 'audio'
  if (asset.kind === 'image') return 'overlay'
  return 'video'
}

/** Append a clip for an asset at a timeline position, onto the right kind of track. */
export function addAssetClip(
  project: Project,
  asset: MediaAsset,
  trackId: string,
  startTicks: number,
  opts: { duration?: number; inPoint?: number } = {},
): Clip | null {
  const track = findTrack(project, trackId)
  if (!track || track.locked) return null
  const kinds: TrackKind[] = track.kind === 'text' ? [] : [track.kind]
  if (kinds.length === 0) return null
  if (asset.kind === 'audio' && track.kind !== 'audio') return null
  if (asset.kind !== 'audio' && track.kind === 'audio') return null
  if (asset.status !== 'ready') return null

  const defaultDuration =
    asset.kind === 'image' ? frameToTicks(project.sequence.fps * 5, project.sequence.fps) : asset.duration
  const duration = Math.max(minDuration(project), opts.duration ?? defaultDuration)
  const clip = createClip({
    trackId,
    kind: asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'image' : 'video',
    assetId: asset.id,
    label: asset.name,
    start: Math.max(0, snapTicksToFrame(startTicks, project.sequence.fps)),
    duration,
    inPoint: opts.inPoint ?? 0,
    volume: 1,
  })
  track.clips.push(clip)
  sortClips(track)
  return clip
}

export function addTextClip(project: Project, startTicks: number, content = 'New title'): Clip | null {
  const track = ensureTrack(project, 'text')
  if (track.locked) return null
  const clip = createClip({
    trackId: track.id,
    kind: 'text',
    label: content.slice(0, 24) || 'Title',
    start: Math.max(0, startTicks),
    duration: frameToTicks(project.sequence.fps * 4, project.sequence.fps),
    text: defaultText(content),
  })
  track.clips.push(clip)
  sortClips(track)
  return clip
}

export function addWatermarkClip(
  project: Project,
  style: WatermarkStyle,
  opts: { assetId?: string; trackId?: string; start?: number; duration?: number } = {},
): Clip | null {
  const track = opts.trackId ? findTrack(project, opts.trackId) : ensureTrack(project, 'overlay')
  if (!track || track.locked) return null
  const end = Math.max(
    ...project.sequence.tracks.flatMap((t) => (t.kind === 'audio' ? [] : t.clips.map((c) => c.start + c.duration))),
    0,
  )
  const clip = createClip({
    trackId: track.id,
    kind: 'watermark',
    assetId: opts.assetId,
    label: style.source === 'text' ? `Watermark · ${style.text}` : 'Watermark · logo',
    start: opts.start ?? 0,
    duration: opts.duration ?? Math.max(frameToTicks(project.sequence.fps * 5, project.sequence.fps), end),
    watermark: { ...style },
    opacity: style.opacity,
  })
  track.clips.push(clip)
  sortClips(track)
  return clip
}

export function sortClips(track: Track): void {
  track.clips.sort((a, b) => a.start - b.start)
}

/** Split at a timeline tick. Both halves keep their own non-destructive range. */
export function splitClip(project: Project, clipId: string, atTicks: number): [Clip, Clip] | null {
  const found = clipById(project, clipId)
  if (!found) return null
  const { clip, track } = found
  if (track.locked) return null
  const min = minDuration(project)
  const offset = atTicks - clip.start
  if (offset < min || offset > clip.duration - min) return null

  const right: Clip = {
    ...structuredClone(clip),
    id: newId('clp'),
    start: atTicks,
    duration: clip.duration - offset,
    inPoint: clip.frozen ? clip.inPoint : clip.inPoint + offset * clip.speed,
    keyframes: clip.keyframes.map((k) => ({
      property: k.property,
      keys: k.keys
        .map((key) => ({ t: key.t - offset, v: key.v }))
        .filter((key) => key.t >= 0 || clip.keyframes.length > 0),
    })),
    transition: null,
  }
  clip.duration = offset
  clip.keyframes = clip.keyframes.map((k) => ({
    property: k.property,
    keys: k.keys.filter((key) => key.t <= offset),
  }))
  track.clips.push(right)
  sortClips(track)
  return [clip, right]
}

/** Trim one edge to a new timeline tick. Never rewrites source media. */
export function trimClip(
  project: Project,
  clipId: string,
  edge: 'start' | 'end',
  newTicks: number,
): void {
  const found = clipById(project, clipId)
  if (!found) return
  const { clip, track } = found
  if (track.locked) return
  const min = minDuration(project)
  const srcDur = sourceDuration(project, clip)

  if (edge === 'start') {
    const maxStart = clip.start + clip.duration - min
    const limit = clip.frozen ? clip.start : clip.start - clip.inPoint / clip.speed
    const start = clamp(newTicks, Math.max(0, limit), maxStart)
    const delta = start - clip.start
    clip.start = start
    clip.duration -= delta
    if (!clip.frozen) clip.inPoint = Math.max(0, clip.inPoint + delta * clip.speed)
    clip.fadeIn = Math.min(clip.fadeIn, clip.duration)
  } else {
    const minEnd = clip.start + min
    const maxEnd = Number.isFinite(srcDur)
      ? clip.start + Math.max(min, (srcDur - clip.inPoint) / clip.speed)
      : Number.POSITIVE_INFINITY
    const end = clamp(newTicks, minEnd, maxEnd)
    clip.duration = end - clip.start
    clip.fadeOut = Math.min(clip.fadeOut, clip.duration)
  }
  sortClips(track)
}

export function moveClip(project: Project, clipId: string, trackId: string, startTicks: number): void {
  const found = clipById(project, clipId)
  const target = findTrack(project, trackId)
  if (!found || !target || target.locked || found.track.locked) return
  const compatible =
    (found.clip.kind === 'audio' && target.kind === 'audio') ||
    (found.clip.kind !== 'audio' && target.kind !== 'audio' && target.kind !== 'text')
  if (!compatible) return
  if (found.track.id !== target.id) {
    found.track.clips = found.track.clips.filter((c) => c.id !== clipId)
    target.clips.push(found.clip)
    found.clip.trackId = target.id
  }
  found.clip.start = Math.max(0, Math.round(startTicks))
  sortClips(target)
  sortClips(found.track)
}

export function removeClips(project: Project, clipIds: string[], ripple = false): void {
  for (const track of project.sequence.tracks) {
    if (track.locked) continue
    const doomed = track.clips.filter((c) => clipIds.includes(c.id))
    if (doomed.length === 0) continue
    if (ripple) {
      // Shift later clips left, largest removal first so offsets stay correct.
      const sorted = [...doomed].sort((a, b) => b.start - a.start)
      for (const clip of sorted) {
        for (const other of track.clips) {
          if (doomed.includes(other)) continue
          if (other.start >= clip.start + clip.duration) other.start -= clip.duration
          else if (other.start > clip.start) {
            const overlap = clip.start + clip.duration - other.start
            other.start = Math.max(clip.start, other.start - overlap)
          }
        }
      }
    }
    track.clips = track.clips.filter((c) => !clipIds.includes(c.id))
    sortClips(track)
  }
  project.markers = project.markers
}

export function duplicateClip(project: Project, clipId: string): Clip | null {
  const found = clipById(project, clipId)
  if (!found || found.track.locked) return null
  const copy: Clip = {
    ...structuredClone(found.clip),
    id: newId('clp'),
    start: found.clip.start + found.clip.duration,
  }
  found.track.clips.push(copy)
  sortClips(found.track)
  return copy
}

/** Freeze the frame under `atTicks` for `holdTicks`, rippling the rest right. */
export function freezeFrameAt(project: Project, clipId: string, atTicks: number, holdTicks: number): Clip | null {
  const found = clipById(project, clipId)
  if (!found) return null
  const { clip, track } = found
  if (atTicks <= clip.start || atTicks >= clip.start + clip.duration) return null
  const cut = splitClip(project, clipId, atTicks)
  if (!cut) return null
  const [, after] = cut
  const hold: Clip = {
    ...structuredClone(after),
    id: newId('clp'),
    start: after.start,
    duration: holdTicks,
    frozen: true,
    inPoint: after.inPoint,
  }
  const shift = holdTicks
  for (const c of track.clips) {
    if (c.start >= after.start && c.id !== hold.id) c.start += shift
  }
  track.clips.push(hold)
  sortClips(track)
  return hold
}

export function setClipSpeed(project: Project, clipId: string, speed: number): void {
  const found = clipById(project, clipId)
  if (!found) return
  const { clip } = found
  const srcDur = sourceDuration(project, clip)
  const next = clamp(speed, 0.1, 8)
  const available = Number.isFinite(srcDur)
    ? Math.max(minDuration(project), (srcDur - clip.inPoint) / next)
    : clip.duration * (clip.speed / next)
  clip.speed = next
  clip.duration = Math.min(available, Math.max(minDuration(project), clip.duration))
}

export function addMarker(
  project: Project,
  marker: { ticks: number; label: string; kind: MarkerKind; color?: string },
): Marker {
  const mk: Marker = {
    id: newId('mk'),
    ticks: Math.max(0, Math.round(marker.ticks)),
    label: marker.label,
    kind: marker.kind,
    color: marker.color ?? '#c25a68',
  }
  project.markers.push(mk)
  project.markers.sort((a, b) => a.ticks - b.ticks)
  return mk
}

export function removeMarker(project: Project, id: string): void {
  project.markers = project.markers.filter((m) => m.id !== id)
}

export function moveMarker(project: Project, id: string, ticks: number): void {
  const m = project.markers.find((x) => x.id === id)
  if (m) m.ticks = Math.max(0, Math.round(ticks))
  project.markers.sort((a, b) => a.ticks - b.ticks)
}

/** Shift every clip that starts at or after `fromTicks` by `delta` on the given tracks. */
export function rippleShift(project: Project, fromTicks: number, delta: number, trackIds?: string[]): void {
  for (const track of project.sequence.tracks) {
    if (track.locked) continue
    if (trackIds && !trackIds.includes(track.id)) continue
    for (const clip of track.clips) {
      if (clip.start >= fromTicks) clip.start = Math.max(0, clip.start + delta)
    }
    sortClips(track)
  }
  for (const marker of project.markers) if (marker.ticks >= fromTicks) marker.ticks += delta
}

/** Close the gaps left by deleted clips on one track, in place. */
export function removeGaps(project: Project, trackId?: string): number {
  let removed = 0
  for (const track of project.sequence.tracks) {
    if (track.kind === 'audio' || (trackId && track.id !== trackId)) continue
    if (track.locked) continue
    const sorted = [...track.clips].sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const clip of sorted) {
      if (clip.kind === 'watermark') continue
      if (clip.start > cursor) {
        removed += clip.start - cursor
        clip.start = cursor
      }
      cursor = clip.start + clip.duration
    }
    sortClips(track)
  }
  return removed
}

export function syncLinkedAudio(project: Project, videoClipId: string): void {
  const found = clipById(project, videoClipId)
  if (!found || !found.clip.linkedClipId) return
  const linked = clipById(project, found.clip.linkedClipId)
  if (!linked) return
  linked.clip.start = found.clip.start
  linked.clip.duration = found.clip.duration
  linked.clip.inPoint = found.clip.inPoint
  linked.clip.speed = found.clip.speed
}

export function watermarkStyleFromPreset(style: WatermarkStyle): WatermarkStyle {
  return { ...defaultWatermark(), ...style }
}

export function trackAccepts(track: Track, clip: Clip): boolean {
  if (track.locked) return false
  if (clip.kind === 'audio') return track.kind === 'audio'
  if (track.kind === 'audio' || track.kind === 'text') return false
  return true
}

export function isAudioOnly(clip: Clip): boolean {
  return clip.kind === 'audio'
}

export { defaultText }
