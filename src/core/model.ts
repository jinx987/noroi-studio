import { newId } from './ids'
import { secToTicks } from './time'

export const SCHEMA_VERSION = 3

export type TrackKind = 'video' | 'overlay' | 'audio' | 'text'
export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'watermark'

export type EffectParamType = 'number' | 'boolean' | 'select' | 'color'
export interface EffectInstance {
  id: string
  type: string
  enabled: boolean
  params: Record<string, number | string | boolean>
}

export type KeyframeProp = 'opacity' | 'scale' | 'x' | 'y' | 'rotation'
export interface Key {
  t: number // ticks relative to clip start
  v: number
}
export interface KeyframeTrack {
  property: KeyframeProp
  keys: Key[]
}

export interface Crop {
  x: number
  y: number
  w: number
  h: number
}
export interface Transform {
  /** Offset as a fraction of frame width/height, 0 = centred. */
  x: number
  y: number
  scale: number
  rotation: number
  crop: Crop
}

export type TextAnimation = 'none' | 'fade' | 'slide' | 'pop'
export interface TextStyle {
  content: string
  fontFamily: string
  /** Fraction of frame height. */
  fontSize: number
  weight: number
  color: string
  align: 'left' | 'center' | 'right'
  outline: number
  outlineColor: string
  shadow: number
  background: string
  lineHeight: number
  animation: TextAnimation
  rtl: boolean
  uppercase: boolean
}

export type Anchor =
  | 'tl' | 'tc' | 'tr'
  | 'ml' | 'mc' | 'mr'
  | 'bl' | 'bc' | 'br'

export interface WatermarkStyle {
  source: 'text' | 'image'
  text: string
  fontFamily: string
  /** Fraction of frame width. */
  width: number
  anchor: Anchor
  /** Fraction of the shorter frame edge. */
  margin: number
  opacity: number
  fadeIn: number
  fadeOut: number
  color: string
}

export type TransitionType = 'crossfade' | 'fade-black' | 'wipe' | 'zoom' | 'glitch'
export interface Transition {
  type: TransitionType
  duration: number
  direction: 'left' | 'right' | 'up' | 'down'
}

export interface Clip {
  id: string
  kind: ClipKind
  trackId: string
  assetId?: string
  label: string
  /** Timeline position in ticks. */
  start: number
  duration: number
  /** Offset into the source media, in ticks. */
  inPoint: number
  speed: number
  reversed: boolean
  frozen: boolean
  opacity: number
  /** 0..2 */
  volume: number
  fadeIn: number
  fadeOut: number
  transform: Transform
  effects: EffectInstance[]
  keyframes: KeyframeTrack[]
  transition: Transition | null
  text?: TextStyle
  watermark?: WatermarkStyle
  /** Optional link between video and its detached audio clip. */
  linkedClipId?: string
}

export interface Track {
  id: string
  kind: TrackKind
  name: string
  locked: boolean
  muted: boolean
  hidden: boolean
  solo: boolean
  /** Fraction of a project volume. */
  volume: number
  height: number
  clips: Clip[]
}

export type MarkerKind = 'chapter' | 'scene' | 'route' | 'ending' | 'event' | 'note' | 'silence'

export interface Marker {
  id: string
  ticks: number
  label: string
  kind: MarkerKind
  color: string
}

export interface Sequence {
  id: string
  name: string
  width: number
  height: number
  fps: number
  sampleRate: number
  tracks: Track[]
}

export type AssetKind = 'video' | 'audio' | 'image'
export type AssetStatus = 'ready' | 'unsupported' | 'missing'

export interface MediaAsset {
  id: string
  name: string
  kind: AssetKind
  mime: string
  size: number
  /** Source duration in ticks. Images report 0. */
  duration: number
  width: number
  height: number
  fps: number
  sampleRate: number
  channels: number
  hash: string
  /** Key in the blob store. */
  blobKey: string
  thumbnailKey: string | null
  importedAt: number
  status: AssetStatus
  warning: string | null
  /** Cached peak envelope (audio), 0..1, 1 value per ~1/100 s. */
  peaks?: number[]
}

export interface WatermarkPreset {
  id: string
  name: string
  style: WatermarkStyle
  assetId?: string
  created: number
}

export interface BrandingProfile {
  id: string
  name: string
  logoAssetId: string | null
  watermark: WatermarkStyle | null
  colors: [string, string, string]
  font: string
  introAssetId: string | null
  outroAssetId: string | null
  subscribeAssetId: string | null
  socialHandles: string
  textStyle: Pick<TextStyle, 'fontFamily' | 'color' | 'weight'>
  created: number
}

export interface SavedTitle {
  id: string
  text: string
  style: string
}

export interface ChapterDraft {
  id: string
  ticks: number
  label: string
}

export interface SeoData {
  title: string
  description: string
  tags: string[]
  chapters: ChapterDraft[]
  savedTitles: SavedTitle[]
  primaryKeyword: string
  keywords: string[]
  templateId: string | null
  gameName: string
  genre: string
  developer: string
  links: { label: string; url: string }[]
  category: string
  language: string
  playlist: string
  visibility: 'public' | 'unlisted' | 'private'
  madeForKids: boolean
  notes: string
}

export interface ThumbLayer {
  id: string
  type: 'image' | 'text' | 'rect'
  assetId?: string
  text?: string
  fontFamily: string
  fontSize: number
  weight: number
  color: string
  outline: number
  outlineColor: string
  x: number
  y: number
  w: number
  h: number
  opacity: number
  rotation: number
  fill?: string
}

export interface ThumbnailDoc {
  id: string
  name: string
  width: number
  height: number
  background: string
  layers: ThumbLayer[]
  updatedAt: number
}

export type ExportStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface ExportRecord {
  id: string
  name: string
  at: number
  preset: string
  container: 'mp4' | 'webm'
  width: number
  height: number
  fps: number
  duration: number
  size: number
  status: ExportStatus
  error: string | null
  blobKey: string | null
  notes: string[]
}

export interface Project {
  schemaVersion: number
  id: string
  name: string
  createdAt: number
  updatedAt: number
  folder: string | null
  template: string
  sequence: Sequence
  assets: MediaAsset[]
  markers: Marker[]
  brandingId: string | null
  watermarkPresets: WatermarkPreset[]
  seo: SeoData
  notes: string
  thumbnail: ThumbnailDoc | null
  exports: ExportRecord[]
  shortOf: { projectId: string; start: number; duration: number } | null
  /** Free-form per-project template overrides. */
  overrides: Record<string, string>
}

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  createdAt: number
  folder: string | null
  width: number
  height: number
  fps: number
  duration: number
  thumbnailKey: string | null
  shortOf: string | null
}

/* ---------------------------------------------------------------- factories */

export const defaultTransform = (): Transform => ({
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  crop: { x: 0, y: 0, w: 1, h: 1 },
})

export const defaultText = (content = 'New title'): TextStyle => ({
  content,
  fontFamily: 'Georgia, serif',
  fontSize: 0.09,
  weight: 600,
  color: '#efe6d8',
  align: 'center',
  outline: 0.06,
  outlineColor: '#0d0b0e',
  shadow: 0.12,
  background: 'transparent',
  lineHeight: 1.15,
  animation: 'fade',
  rtl: false,
  uppercase: false,
})

export const defaultWatermark = (): WatermarkStyle => ({
  source: 'text',
  text: 'NOROI',
  fontFamily: 'Helvetica, Arial, sans-serif',
  width: 0.16,
  anchor: 'br',
  margin: 0.045,
  opacity: 0.85,
  fadeIn: secToTicks(0.6),
  fadeOut: secToTicks(0.6),
  color: '#efe6d8',
})

export const blankSeo = (): SeoData => ({
  title: '',
  description: '',
  tags: [],
  chapters: [],
  savedTitles: [],
  primaryKeyword: '',
  keywords: [],
  templateId: null,
  gameName: '',
  genre: '',
  developer: '',
  links: [],
  category: 'Gaming',
  language: 'en',
  playlist: '',
  visibility: 'public',
  madeForKids: false,
  notes: '',
})

export function createTrack(kind: TrackKind, name?: string): Track {
  const labels: Record<TrackKind, string> = {
    video: 'Video',
    overlay: 'Overlay',
    audio: 'Audio',
    text: 'Text',
  }
  return {
    id: newId('trk'),
    kind,
    name: name ?? labels[kind],
    locked: false,
    muted: false,
    hidden: false,
    solo: false,
    volume: 1,
    height: kind === 'audio' ? 62 : 74,
    clips: [],
  }
}

export function defaultSequence(opts: {
  width: number
  height: number
  fps: number
  sampleRate?: number
  name?: string
}): Sequence {
  return {
    id: newId('seq'),
    name: opts.name ?? 'Sequence 01',
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    sampleRate: opts.sampleRate ?? 48_000,
    tracks: [
      createTrack('text', 'Titles'),
      createTrack('overlay', 'Overlay 1'),
      createTrack('video', 'Video 1'),
      createTrack('audio', 'Audio 1'),
    ],
  }
}

export function createClip(partial: Partial<Clip> & { trackId: string; kind: ClipKind }): Clip {
  return {
    id: newId('clp'),
    label: partial.label ?? 'Clip',
    assetId: partial.assetId,
    start: partial.start ?? 0,
    duration: partial.duration ?? secToTicks(4),
    inPoint: partial.inPoint ?? 0,
    speed: partial.speed ?? 1,
    reversed: partial.reversed ?? false,
    frozen: partial.frozen ?? false,
    opacity: partial.opacity ?? 1,
    volume: partial.volume ?? 1,
    fadeIn: partial.fadeIn ?? 0,
    fadeOut: partial.fadeOut ?? 0,
    transform: partial.transform ?? defaultTransform(),
    effects: partial.effects ?? [],
    keyframes: partial.keyframes ?? [],
    transition: partial.transition ?? null,
    text: partial.text,
    watermark: partial.watermark,
    linkedClipId: partial.linkedClipId,
    ...{ trackId: partial.trackId, kind: partial.kind },
  }
}

export function createProject(opts: {
  name: string
  width?: number
  height?: number
  fps?: number
  sampleRate?: number
  folder?: string | null
  template?: string
}): Project {
  const now = Date.now()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name: opts.name.trim() || 'Untitled project',
    createdAt: now,
    updatedAt: now,
    folder: opts.folder ?? null,
    template: opts.template ?? 'longform',
    sequence: defaultSequence({
      width: opts.width ?? 1920,
      height: opts.height ?? 1080,
      fps: opts.fps ?? 30,
      sampleRate: opts.sampleRate ?? 48_000,
    }),
    assets: [],
    markers: [],
    brandingId: null,
    watermarkPresets: [],
    seo: blankSeo(),
    notes: '',
    thumbnail: null,
    exports: [],
    shortOf: null,
    overrides: {},
  }
}

export function emptyThumbnail(width = 1280, height = 720): ThumbnailDoc {
  return {
    id: newId('thb'),
    name: 'Thumbnail',
    width,
    height,
    background: '#1a1216',
    layers: [],
    updatedAt: Date.now(),
  }
}

/* ----------------------------------------------------------------- helpers */

export function sequenceDuration(seq: Sequence): number {
  let end = 0
  for (const t of seq.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration)
  return end
}

export function trackById(project: Project, trackId: string): Track | undefined {
  return project.sequence.tracks.find((t) => t.id === trackId)
}

export function clipById(project: Project, clipId: string): { clip: Clip; track: Track } | null {
  for (const track of project.sequence.tracks) {
    const clip = track.clips.find((c) => c.id === clipId)
    if (clip) return { clip, track }
  }
  return null
}

export function assetById(project: Project, assetId: string | undefined): MediaAsset | undefined {
  if (!assetId) return undefined
  return project.assets.find((a) => a.id === assetId)
}

export function clipsAt(seq: Sequence, ticks: number): { clip: Clip; track: Track }[] {
  const out: { clip: Clip; track: Track }[] = []
  for (const track of seq.tracks) {
    if (track.hidden || track.kind === 'audio') continue
    for (const clip of track.clips) {
      if (ticks >= clip.start && ticks < clip.start + clip.duration) out.push({ clip, track })
    }
  }
  return out
}
