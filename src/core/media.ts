/**
 * Import pipeline: validate, hash, persist, probe, thumbnail, waveform.
 * The original bytes are copied into the blob store untouched and are never
 * written to again — all edits reference them read-only.
 */
import { hashBytes } from './ids'
import { newId } from './ids'
import type { AssetKind, MediaAsset } from './model'
import { secToTicks } from './time'
import { getBlob, putBlob } from './storage'

export const ACCEPTED: Record<string, AssetKind> = {
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  ogv: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  ogg: 'audio',
  flac: 'audio',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  svg: 'image',
  gif: 'image',
  bmp: 'image',
}

export interface ImportOutcome {
  asset: MediaAsset | null
  duplicateOf?: string
  error?: string
}

export function sanitizeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'asset'
  return base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'asset'
}

export function extensionOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/)
  return m ? m[1] : ''
}

export function kindForFile(file: File): AssetKind | null {
  const byExt = ACCEPTED[extensionOf(file.name)]
  if (byExt) return byExt
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  if (file.type.startsWith('image/')) return 'image'
  return null
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(fallback)
      }
    }, ms)
    promise.then(
      (v) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(v)
        }
      },
      () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(fallback)
        }
      },
    )
  })
}

function once(el: EventTarget, event: string, ms = 8000): Promise<boolean> {
  return withTimeout(
    new Promise<boolean>((resolve) => {
      const handler = () => {
        el.removeEventListener(event, handler)
        resolve(true)
      }
      el.addEventListener(event, handler, { once: true })
    }),
    ms,
    false,
  )
}

interface VideoProbe {
  duration: number
  width: number
  height: number
  fps: number
  playable: boolean
  thumbnail: Blob | null
  warning: string | null
}

const COMMON_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120]

function nearestFps(measured: number): number {
  let best = COMMON_FPS[0]
  let bestDelta = Infinity
  for (const fps of COMMON_FPS) {
    const delta = Math.abs(fps - measured)
    if (delta < bestDelta) {
      bestDelta = delta
      best = fps
    }
  }
  return bestDelta <= 1.5 ? best : Math.round(measured * 100) / 100
}

type FrameCallback = (now: number, meta: { mediaTime: number }) => void

function frameCallbackOf(video: HTMLVideoElement): ((cb: FrameCallback) => number) | null {
  const candidate = video as unknown as { requestVideoFrameCallback?: (cb: FrameCallback) => number }
  return typeof candidate.requestVideoFrameCallback === 'function'
    ? candidate.requestVideoFrameCallback.bind(video)
    : null
}

async function estimateFps(video: HTMLVideoElement): Promise<number> {
  const rvfc = frameCallbackOf(video)
  if (!rvfc) return 0
  const times: number[] = []
  await new Promise<void>((resolve) => {
    const sample: FrameCallback = (_now, meta) => {
      times.push(meta.mediaTime)
      if (times.length >= 9) {
        resolve()
        return
      }
      rvfc(sample)
    }
    rvfc(sample)
    setTimeout(resolve, 1200)
  })
  if (times.length < 4) return 0
  const deltas: number[] = []
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1]
    if (d > 0.001) deltas.push(d)
  }
  if (!deltas.length) return 0
  deltas.sort((a, b) => a - b)
  const median = deltas[Math.floor(deltas.length / 2)]
  return median > 0 ? nearestFps(1 / median) : 0
}

async function canvasThumb(
  source: CanvasImageSource,
  sw: number,
  sh: number,
  maxWidth = 480,
): Promise<Blob | null> {
  if (!sw || !sh) return null
  const scale = Math.min(1, maxWidth / sw)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(sw * scale))
  canvas.height = Math.max(2, Math.round(sh * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82))
}

async function probeVideo(file: File, url: string): Promise<VideoProbe> {
  const video = document.createElement('video')
  video.preload = 'auto'
  video.muted = true
  video.playsInline = true
  video.crossOrigin = 'anonymous'
  video.src = url
  const loaded = await once(video, 'loadedmetadata', 9000)
  if (!loaded || !video.videoWidth) {
    video.src = ''
    return {
      duration: 0,
      width: 0,
      height: 0,
      fps: 0,
      playable: false,
      thumbnail: null,
      warning: 'This browser cannot decode this video container or codec.',
    }
  }
  let duration = video.duration
  if (!Number.isFinite(duration)) {
    video.currentTime = 1e6
    await once(video, 'timeupdate', 2000)
    duration = Number.isFinite(video.duration) ? video.duration : video.currentTime
  }
  video.currentTime = Math.min(Math.max(0.1, duration * 0.08), 5)
  await once(video, 'seeked', 5000)
  const fps = await estimateFps(video)
  const thumbnail = await canvasThumb(video, video.videoWidth, video.videoHeight)
  const playable = Boolean(video.videoWidth && video.videoHeight)
  video.src = ''
  video.load()
  void file
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    width: video.videoWidth,
    height: video.videoHeight,
    fps,
    playable,
    thumbnail,
    warning: fps ? null : 'Frame rate could not be detected; the sequence rate is used for editing.',
  }
}

let probeAudioCtx: AudioContext | null = null

function analysisContext(): AudioContext {
  if (!probeAudioCtx) probeAudioCtx = new AudioContext()
  return probeAudioCtx
}

export interface AudioProbe {
  duration: number
  sampleRate: number
  channels: number
  peaks: number[]
  playable: boolean
  warning: string | null
}

export async function probeAudio(file: File | Blob): Promise<AudioProbe> {
  const empty: AudioProbe = {
    duration: 0,
    sampleRate: 0,
    channels: 0,
    peaks: [],
    playable: false,
    warning: 'This browser cannot decode this audio format.',
  }
  try {
    const buffer = await file.arrayBuffer()
    const ctx = analysisContext()
    const decoded = await ctx.decodeAudioData(buffer.slice(0))
    return {
      duration: decoded.duration,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      peaks: peaksFromBuffer(decoded),
      playable: true,
      warning: null,
    }
  } catch {
    return empty
  }
}

/** 100 peak values per second, the envelope the timeline draws. */
export function peaksFromBuffer(buffer: AudioBuffer, perSecond = 100): number[] {
  const data = buffer.getChannelData(0)
  const bucket = Math.max(1, Math.floor(buffer.sampleRate / perSecond))
  const out: number[] = []
  for (let i = 0; i < data.length; i += bucket) {
    let max = 0
    const end = Math.min(data.length, i + bucket)
    for (let j = i; j < end; j++) {
      const v = Math.abs(data[j])
      if (v > max) max = v
    }
    out.push(Math.round(max * 1000) / 1000)
  }
  return out
}

export async function peaksForFile(file: File): Promise<number[]> {
  const probe = await probeAudio(file)
  return probe.peaks
}

async function probeImage(file: File, url: string): Promise<{
  width: number
  height: number
  thumbnail: Blob | null
  warning: string | null
}> {
  try {
    const img = await loadImageElement(url)
    const thumbnail = await canvasThumb(img, img.naturalWidth, img.naturalHeight)
    return { width: img.naturalWidth, height: img.naturalHeight, thumbnail, warning: null }
  } catch {
    if (file.type === 'image/svg+xml') {
      return { width: 0, height: 0, thumbnail: null, warning: 'SVG could not be rasterised by this browser.' }
    }
    return { width: 0, height: 0, thumbnail: null, warning: 'Image could not be decoded.' }
  }
}

export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image decode failed'))
    img.src = url
  })
}

export async function importMediaFile(file: File, existing: MediaAsset[]): Promise<ImportOutcome> {
  const kind = kindForFile(file)
  if (!kind) {
    return { asset: null, error: `Unsupported file type: ${file.name}` }
  }
  if (file.size === 0) return { asset: null, error: `${sanitizeName(file.name)} is empty.` }

  const head = await file.slice(0, Math.min(file.size, 2_000_000)).arrayBuffer()
  const hash = hashBytes(head) + '-' + file.size.toString(36)
  const duplicate = existing.find((a) => a.hash === hash && a.status === 'ready')
  if (duplicate) {
    return { asset: duplicate, duplicateOf: duplicate.id }
  }

  const id = newId('ast')
  const name = sanitizeName(file.name)
  const blobKey = `media/${id}/${name}`
  await putBlob(blobKey, file)
  const url = URL.createObjectURL(file)

  let asset: MediaAsset = {
    id,
    name,
    kind,
    mime: file.type || 'application/octet-stream',
    size: file.size,
    duration: 0,
    width: 0,
    height: 0,
    fps: 0,
    sampleRate: 0,
    channels: 0,
    hash,
    blobKey,
    thumbnailKey: null,
    importedAt: Date.now(),
    status: 'ready',
    warning: null,
  }

  try {
    if (kind === 'video') {
      const probe = await probeVideo(file, url)
      asset = {
        ...asset,
        duration: secToTicks(probe.duration),
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        status: probe.playable ? 'ready' : 'unsupported',
        warning: probe.warning,
      }
      if (probe.thumbnail) {
        const key = `thumbs/${id}.jpg`
        await putBlob(key, probe.thumbnail)
        asset.thumbnailKey = key
      }
    } else if (kind === 'audio') {
      const probe = await probeAudio(file)
      asset = {
        ...asset,
        duration: secToTicks(probe.duration),
        sampleRate: probe.sampleRate,
        channels: probe.channels,
        peaks: probe.peaks,
        status: probe.playable ? 'ready' : 'unsupported',
        warning: probe.warning,
      }
    } else {
      const probe = await probeImage(file, url)
      asset = {
        ...asset,
        width: probe.width,
        height: probe.height,
        status: probe.width > 0 ? 'ready' : 'unsupported',
        warning: probe.warning,
      }
      if (probe.thumbnail) {
        const key = `thumbs/${id}.jpg`
        await putBlob(key, probe.thumbnail)
        asset.thumbnailKey = key
      }
    }
  } finally {
    URL.revokeObjectURL(url)
  }

  return { asset }
}

/** Re-link a missing asset to a fresh file chosen by the user. */
export async function relinkAsset(asset: MediaAsset, file: File): Promise<MediaAsset> {
  await putBlob(asset.blobKey, file)
  const url = URL.createObjectURL(file)
  try {
    if (asset.kind === 'video') {
      const probe = await probeVideo(file, url)
      return {
        ...asset,
        size: file.size,
        duration: secToTicks(probe.duration),
        width: probe.width,
        height: probe.height,
        fps: probe.fps || asset.fps,
        status: probe.playable ? 'ready' : 'unsupported',
        warning: probe.warning,
      }
    }
    if (asset.kind === 'audio') {
      const probe = await probeAudio(file)
      return {
        ...asset,
        size: file.size,
        duration: secToTicks(probe.duration),
        sampleRate: probe.sampleRate,
        channels: probe.channels,
        peaks: probe.peaks,
        status: probe.playable ? 'ready' : 'unsupported',
        warning: probe.warning,
      }
    }
    const probe = await probeImage(file, url)
    return {
      ...asset,
      size: file.size,
      width: probe.width,
      height: probe.height,
      status: probe.width > 0 ? 'ready' : 'unsupported',
      warning: probe.warning,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function readAssetBlob(asset: MediaAsset): Promise<Blob | null> {
  return getBlob(asset.blobKey)
}

/** Check which referenced assets no longer resolve in the blob store. */
export async function findMissingAssets(assets: MediaAsset[]): Promise<string[]> {
  const missing: string[] = []
  for (const asset of assets) {
    const blob = await getBlob(asset.blobKey)
    if (!blob) missing.push(asset.id)
  }
  return missing
}
