import {
  SCHEMA_VERSION,
  blankSeo,
  createTrack,
  defaultSequence,
  defaultText,
  defaultTransform,
  defaultWatermark,
  type Clip,
  type Project,
  type ProjectSummary,
  type Sequence,
  type Track,
  type TrackKind,
} from './model'
import { sequenceDuration } from './model'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback)

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

const TRACK_KINDS: TrackKind[] = ['video', 'overlay', 'audio', 'text']

/**
 * Reads any project document this app has ever written and upgrades it to the
 * current schema. Unknown fields are dropped, missing fields are defaulted, and
 * a document that cannot be understood at all returns null instead of throwing
 * inside the UI.
 */
export function migrateProject(raw: unknown): Project | null {
  if (!isObj(raw)) return null
  const version = num(raw.schemaVersion, 1)
  if (version > SCHEMA_VERSION) return null
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string') return null

  const seqRaw = isObj(raw.sequence) ? raw.sequence : {}
  const seq: Sequence = {
    id: str(seqRaw.id, 'seq_recovered'),
    name: str(seqRaw.name, 'Sequence 01'),
    width: num(seqRaw.width, 1920),
    height: num(seqRaw.height, 1080),
    fps: num(seqRaw.fps, 30) || 30,
    sampleRate: num(seqRaw.sampleRate, 48_000),
    tracks: Array.isArray(seqRaw.tracks)
      ? seqRaw.tracks.map((t) => migrateTrack(t)).filter((t): t is Track => t !== null)
      : defaultSequence({ width: 1920, height: 1080, fps: 30 }).tracks,
  }
  if (seq.tracks.length === 0) {
    seq.tracks = defaultSequence({ width: seq.width, height: seq.height, fps: seq.fps }).tracks
  }

  const seoRaw = isObj(raw.seo) ? raw.seo : {}
  const seo = {
    ...blankSeo(),
    title: str(seoRaw.title, ''),
    description: str(seoRaw.description, ''),
    tags: Array.isArray(seoRaw.tags) ? seoRaw.tags.filter((t): t is string => typeof t === 'string') : [],
    chapters: Array.isArray(seoRaw.chapters)
      ? seoRaw.chapters
          .filter(isObj)
          .map((c) => ({ id: str(c.id, 'ch'), ticks: num(c.ticks, 0), label: str(c.label, '') }))
      : [],
    savedTitles: Array.isArray(seoRaw.savedTitles)
      ? seoRaw.savedTitles
          .filter(isObj)
          .map((t) => ({ id: str(t.id, 't'), text: str(t.text, ''), style: str(t.style, '') }))
      : [],
    primaryKeyword: str(seoRaw.primaryKeyword, ''),
    keywords: Array.isArray(seoRaw.keywords)
      ? seoRaw.keywords.filter((k): k is string => typeof k === 'string')
      : [],
    templateId: typeof seoRaw.templateId === 'string' ? seoRaw.templateId : null,
    gameName: str(seoRaw.gameName, ''),
    genre: str(seoRaw.genre, ''),
    developer: str(seoRaw.developer, ''),
    links: Array.isArray(seoRaw.links)
      ? seoRaw.links
          .filter(isObj)
          .map((l) => ({ label: str(l.label, ''), url: str(l.url, '') }))
      : [],
    category: str(seoRaw.category, 'Gaming'),
    language: str(seoRaw.language, 'en'),
    playlist: str(seoRaw.playlist, ''),
    visibility: (['public', 'unlisted', 'private'] as const).includes(
      seoRaw.visibility as 'public',
    )
      ? (seoRaw.visibility as 'public' | 'unlisted' | 'private')
      : 'public',
    madeForKids: bool(seoRaw.madeForKids, false),
    notes: str(seoRaw.notes, ''),
  }

  const project: Project = {
    schemaVersion: SCHEMA_VERSION,
    id: raw.id,
    name: raw.name,
    createdAt: num(raw.createdAt, Date.now()),
    updatedAt: num(raw.updatedAt, Date.now()),
    folder: typeof raw.folder === 'string' ? raw.folder : null,
    template: str(raw.template, 'longform'),
    sequence: seq,
    assets: Array.isArray(raw.assets)
      ? raw.assets.filter(isObj).map((a) => ({
          id: str(a.id, ''),
          name: str(a.name, 'asset'),
          kind: (['video', 'audio', 'image'] as const).includes(a.kind as 'video')
            ? (a.kind as 'video' | 'audio' | 'image')
            : 'video',
          mime: str(a.mime, ''),
          size: num(a.size, 0),
          duration: num(a.duration, 0),
          width: num(a.width, 0),
          height: num(a.height, 0),
          fps: num(a.fps, 0),
          sampleRate: num(a.sampleRate, 0),
          channels: num(a.channels, 0),
          hash: str(a.hash, ''),
          blobKey: str(a.blobKey, ''),
          thumbnailKey: typeof a.thumbnailKey === 'string' ? a.thumbnailKey : null,
          importedAt: num(a.importedAt, Date.now()),
          status: (['ready', 'unsupported', 'missing'] as const).includes(a.status as 'ready')
            ? (a.status as 'ready' | 'unsupported' | 'missing')
            : 'missing',
          warning: typeof a.warning === 'string' ? a.warning : null,
          peaks: Array.isArray(a.peaks) ? a.peaks.filter((p): p is number => typeof p === 'number') : undefined,
        }))
      : [],
    markers: Array.isArray(raw.markers)
      ? raw.markers.filter(isObj).map((m) => ({
          id: str(m.id, 'mk'),
          ticks: num(m.ticks, 0),
          label: str(m.label, 'Marker'),
          kind: (['chapter', 'scene', 'route', 'ending', 'event', 'note', 'silence'] as const).includes(
            m.kind as 'chapter',
          )
            ? (m.kind as 'chapter' | 'scene' | 'route' | 'ending' | 'event' | 'note' | 'silence')
            : 'note',
          color: str(m.color, '#c25a68'),
        }))
      : [],
    brandingId: typeof raw.brandingId === 'string' ? raw.brandingId : null,
    watermarkPresets: Array.isArray(raw.watermarkPresets)
      ? raw.watermarkPresets.filter(isObj).map((p) => ({
          id: str(p.id, 'wmp'),
          name: str(p.name, 'Preset'),
          style: { ...defaultWatermark(), ...(isObj(p.style) ? p.style : {}) } as Project['watermarkPresets'][number]['style'],
          assetId: typeof p.assetId === 'string' ? p.assetId : undefined,
          created: num(p.created, Date.now()),
        }))
      : [],
    seo,
    notes: str(raw.notes, ''),
    thumbnail: isObj(raw.thumbnail)
      ? {
          id: str(raw.thumbnail.id, 'thb'),
          name: str(raw.thumbnail.name, 'Thumbnail'),
          width: num(raw.thumbnail.width, 1280),
          height: num(raw.thumbnail.height, 720),
          background: str(raw.thumbnail.background, '#1a1216'),
          layers: Array.isArray(raw.thumbnail.layers)
            ? (raw.thumbnail.layers.filter(isObj) as unknown as Project['thumbnail'] extends null
                ? never
                : NonNullable<Project['thumbnail']>['layers'])
            : [],
          updatedAt: num(raw.thumbnail.updatedAt, Date.now()),
        }
      : null,
    exports: Array.isArray(raw.exports)
      ? raw.exports.filter(isObj).map((e) => ({
          id: str(e.id, 'exp'),
          name: str(e.name, 'Export'),
          at: num(e.at, Date.now()),
          preset: str(e.preset, 'custom'),
          container: e.container === 'webm' ? 'webm' : 'mp4',
          width: num(e.width, seq.width),
          height: num(e.height, seq.height),
          fps: num(e.fps, seq.fps),
          duration: num(e.duration, 0),
          size: num(e.size, 0),
          status: (['running', 'completed', 'failed', 'cancelled'] as const).includes(
            e.status as 'completed',
          )
            ? (e.status as 'running' | 'completed' | 'failed' | 'cancelled')
            : 'failed',
          error: typeof e.error === 'string' ? e.error : null,
          blobKey: typeof e.blobKey === 'string' ? e.blobKey : null,
          notes: Array.isArray(e.notes) ? e.notes.filter((n): n is string => typeof n === 'string') : [],
        }))
      : [],
    shortOf: isObj(raw.shortOf)
      ? {
          projectId: str(raw.shortOf.projectId, ''),
          start: num(raw.shortOf.start, 0),
          duration: num(raw.shortOf.duration, 0),
        }
      : null,
    overrides: isObj(raw.overrides)
      ? Object.fromEntries(
          Object.entries(raw.overrides).filter((e): e is [string, string] => typeof e[1] === 'string'),
        )
      : {},
  }
  return project
}

function migrateTrack(raw: unknown): Track | null {
  if (!isObj(raw)) return null
  const kind = TRACK_KINDS.includes(raw.kind as TrackKind) ? (raw.kind as TrackKind) : 'video'
  const track = createTrack(kind, str(raw.name, undefined as unknown as string))
  track.id = str(raw.id, track.id)
  track.locked = bool(raw.locked, false)
  track.muted = bool(raw.muted, false)
  track.hidden = bool(raw.hidden, false)
  track.solo = bool(raw.solo, false)
  track.volume = num(raw.volume, 1)
  track.height = num(raw.height, track.height)
  track.clips = Array.isArray(raw.clips)
    ? raw.clips.map((c) => migrateClip(c, track.id)).filter((c): c is Clip => c !== null)
    : []
  return track
}

function migrateClip(raw: unknown, trackId: string): Clip | null {
  if (!isObj(raw)) return null
  const kind = (['video', 'image', 'audio', 'text', 'watermark'] as const).includes(
    raw.kind as 'video',
  )
    ? (raw.kind as Clip['kind'])
    : 'video'
  const dur = num(raw.duration, 0)
  if (dur <= 0) return null
  const transform = isObj(raw.transform) ? raw.transform : {}
  const crop = isObj(transform.crop) ? transform.crop : {}
  return {
    id: str(raw.id, 'clp'),
    kind,
    trackId,
    assetId: typeof raw.assetId === 'string' ? raw.assetId : undefined,
    label: str(raw.label, kind),
    start: Math.max(0, num(raw.start, 0)),
    duration: dur,
    inPoint: Math.max(0, num(raw.inPoint, 0)),
    speed: num(raw.speed, 1) || 1,
    reversed: bool(raw.reversed, false),
    frozen: bool(raw.frozen, false),
    opacity: num(raw.opacity, 1),
    volume: num(raw.volume, 1),
    fadeIn: num(raw.fadeIn, 0),
    fadeOut: num(raw.fadeOut, 0),
    transform: {
      ...defaultTransform(),
      x: num(transform.x, 0),
      y: num(transform.y, 0),
      scale: num(transform.scale, 1),
      rotation: num(transform.rotation, 0),
      crop: {
        x: num(crop.x, 0),
        y: num(crop.y, 0),
        w: num(crop.w, 1),
        h: num(crop.h, 1),
      },
    },
    effects: Array.isArray(raw.effects)
      ? raw.effects.filter(isObj).map((e) => ({
          id: str(e.id, 'fx'),
          type: str(e.type, 'brightness'),
          enabled: bool(e.enabled, true),
          params: isObj(e.params) ? (e.params as Record<string, number | string | boolean>) : {},
        }))
      : [],
    keyframes: Array.isArray(raw.keyframes)
      ? raw.keyframes.filter(isObj).map((k) => ({
          property: (['opacity', 'scale', 'x', 'y', 'rotation'] as const).includes(
            k.property as 'opacity',
          )
            ? (k.property as Clip['keyframes'][number]['property'])
            : 'opacity',
          keys: Array.isArray(k.keys)
            ? k.keys.filter(isObj).map((key) => ({ t: num(key.t, 0), v: num(key.v, 0) }))
            : [],
        }))
      : [],
    transition: isObj(raw.transition)
      ? {
          type: (['crossfade', 'fade-black', 'wipe', 'zoom', 'glitch'] as const).includes(
            raw.transition.type as 'crossfade',
          )
            ? (raw.transition.type as 'crossfade' | 'fade-black' | 'wipe' | 'zoom' | 'glitch')
            : 'crossfade',
          duration: num(raw.transition.duration, 0),
          direction: (['left', 'right', 'up', 'down'] as const).includes(
            raw.transition.direction as 'left',
          )
            ? (raw.transition.direction as 'left' | 'right' | 'up' | 'down')
            : 'left',
        }
      : null,
    text: kind === 'text' ? { ...defaultText(), ...(isObj(raw.text) ? raw.text : {}) } : undefined,
    watermark:
      kind === 'watermark'
        ? { ...defaultWatermark(), ...(isObj(raw.watermark) ? raw.watermark : {}) }
        : undefined,
    linkedClipId: typeof raw.linkedClipId === 'string' ? raw.linkedClipId : undefined,
  }
}

export function summarize(project: Project): ProjectSummary {
  const duration = sequenceDuration(project.sequence)
  const firstVideo = project.sequence.tracks
    .flatMap((t) => t.clips)
    .find((c) => (c.kind === 'video' || c.kind === 'image') && c.assetId)
  const asset = firstVideo?.assetId
    ? project.assets.find((a) => a.id === firstVideo.assetId)
    : undefined
  return {
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    createdAt: project.createdAt,
    folder: project.folder,
    width: project.sequence.width,
    height: project.sequence.height,
    fps: project.sequence.fps,
    duration,
    thumbnailKey: asset?.thumbnailKey ?? null,
    shortOf: project.shortOf?.projectId ?? null,
  }
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project)
}

export function parseProjectJson(text: string): Project | null {
  try {
    return migrateProject(JSON.parse(text))
  } catch {
    return null
  }
}
