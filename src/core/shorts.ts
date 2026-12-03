/**
 * Shorts Studio: derive an independent 9:16 project from a range of a long-form
 * project. The source project is read only and never modified; the new project
 * owns copies of the clips it needs and records where it came from.
 */
import { newId } from './ids'
import {
  SCHEMA_VERSION,
  assetById,
  blankSeo,
  createClip,
  createTrack,
  type Clip,
  type Marker,
  type Project,
  type Track,
} from './model'
import { secToTicks, ticksToSec } from './time'

export interface ShortOptions {
  start: number
  end: number
  name?: string
  width?: number
  height?: number
  copyMarkers?: boolean
  fill?: boolean
}

export function coverScale(project: Project, clip: Clip, targetW: number, targetH: number): number {
  const asset = assetById(project, clip.assetId)
  if (!asset || !asset.width || !asset.height) return 1
  const fit = Math.min(targetW / asset.width, targetH / asset.height)
  const cover = Math.max(targetW / asset.width, targetH / asset.height)
  if (!fit) return 1
  return Math.round((cover / fit) * 100) / 100
}

export function createShortFromProject(source: Project, opts: ShortOptions, existingNames: string[] = []): Project {
  const width = opts.width ?? 1080
  const height = opts.height ?? 1920
  const start = Math.max(0, Math.min(opts.start, opts.end - 1))
  const end = Math.max(start + 1, opts.end)
  const duration = end - start

  const baseName = opts.name?.trim() || `${source.name} · Short`
  let name = baseName
  let suffix = 2
  while (existingNames.includes(name)) {
    name = `${baseName} ${suffix++}`
  }

  const tracks: Track[] = []
  const markers: Marker[] = []
  const usedAssetIds = new Set<string>()

  for (const track of source.sequence.tracks) {
    const target = createTrack(track.kind, track.kind === 'text' ? 'Subtitles' : track.name)
    target.id = newId('trk')
    target.volume = track.volume
    for (const clip of track.clips) {
      const clipEnd = clip.start + clip.duration
      if (clipEnd <= start || clip.start >= end) continue
      if (clip.kind === 'watermark' && !clip.assetId) {
        // Text watermarks are recreated for the whole short.
      }
      const visibleStart = Math.max(clip.start, start)
      const visibleEnd = Math.min(clipEnd, end)
      const removedHead = visibleStart - clip.start
      const newDuration = visibleEnd - visibleStart
      if (newDuration <= 1000) continue
      const copy: Clip = createClip({
        trackId: target.id,
        kind: clip.kind,
        assetId: clip.assetId,
        label: clip.label,
        start: visibleStart - start,
        duration: newDuration,
        inPoint: clip.frozen ? clip.inPoint : clip.inPoint + removedHead * clip.speed,
        speed: clip.speed,
        reversed: clip.reversed,
        frozen: clip.frozen,
        opacity: clip.opacity,
        volume: clip.volume,
        fadeIn: Math.min(clip.fadeIn, newDuration),
        fadeOut: Math.min(clip.fadeOut, newDuration),
        transform: {
          ...structuredClone(clip.transform),
          scale: opts.fill === false ? clip.transform.scale : coverScale(source, clip, width, height),
        },
        effects: structuredClone(clip.effects),
        keyframes: clip.keyframes.map((k) => ({
          property: k.property,
          keys: k.keys.filter((key) => key.t >= removedHead && key.t <= removedHead + newDuration).map((key) => ({ t: key.t - removedHead, v: key.v })),
        })),
        transition: null,
        text: clip.text ? structuredClone(clip.text) : undefined,
        watermark: clip.watermark ? structuredClone(clip.watermark) : undefined,
      })
      target.clips.push(copy)
      if (clip.assetId) usedAssetIds.add(clip.assetId)
    }
    if (target.clips.length || track.kind === 'video' || track.kind === 'audio') {
      target.clips.sort((a, b) => a.start - b.start)
      tracks.push(target)
    }
  }

  if (opts.copyMarkers !== false) {
    for (const marker of source.markers) {
      if (marker.ticks < start || marker.ticks > end) continue
      markers.push({ ...marker, id: newId('mk'), ticks: marker.ticks - start })
    }
  }

  const project: Project = {
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    folder: 'Shorts',
    template: 'shorts',
    sequence: {
      id: newId('seq'),
      name: 'Shorts 9:16',
      width,
      height,
      fps: source.sequence.fps,
      sampleRate: source.sequence.sampleRate,
      tracks,
    },
    assets: source.assets.filter((a) => usedAssetIds.has(a.id)),
    markers,
    brandingId: source.brandingId,
    watermarkPresets: structuredClone(source.watermarkPresets),
    seo: { ...blankSeo(), gameName: source.seo.gameName, genre: source.seo.genre, developer: source.seo.developer, language: source.seo.language },
    notes: `Derived from “${source.name}” between ${ticksToSec(start).toFixed(1)}s and ${ticksToSec(end).toFixed(1)}s.`,
    thumbnail: null,
    exports: [],
    shortOf: { projectId: source.id, start, duration },
    overrides: {},
  }
  return project
}

export const SHORT_TEMPLATES = [
  {
    id: 'hook',
    name: 'Hook in 3 seconds',
    description: 'Starts on the strongest frame, 0.4 s pop-in title, no fade.',
    apply: (project: Project) => {
      const videoTrack = project.sequence.tracks.find((t) => t.kind === 'video')
      if (videoTrack?.clips.length) videoTrack.clips[0].transition = { type: 'zoom', duration: secToTicks(0.4), direction: 'left' }
    },
  },
  {
    id: 'subtitle',
    name: 'Bold subtitles',
    description: 'Adds a centred subtitle block with the Shorts preset.',
    apply: (project: Project) => {
      const track = project.sequence.tracks.find((t) => t.kind === 'text')
      if (!track) return
      track.clips.push(
        createClip({
          trackId: track.id,
          kind: 'text',
          label: 'Subtitle',
          start: 0,
          duration: secToTicks(2.5),
          text: {
            content: 'YOUR HOOK HERE',
            fontFamily: 'Helvetica, Arial, sans-serif',
            fontSize: 0.055,
            weight: 800,
            color: '#ffffff',
            align: 'center',
            outline: 0.08,
            outlineColor: '#0d0b0e',
            shadow: 0,
            background: 'transparent',
            lineHeight: 1.1,
            animation: 'pop',
            rtl: false,
            uppercase: true,
          },
        }),
      )
    },
  },
]
