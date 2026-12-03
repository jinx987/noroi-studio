/**
 * Playback: one media element per clip, driven from the project clock. The
 * compositor reads whatever frame the element currently holds, so a decode
 * hiccup shows the nearest frame instead of blocking the preview.
 */
import type { Clip, Project } from './model'
import { assetById } from './model'
import { blobUrl } from './storage'
import { sourceTimeAt } from './ops'
import { audibility } from './compositor'
import { TIMESCALE } from './time'

export class MediaPool {
  private videos = new Map<string, HTMLVideoElement>()
  private audios = new Map<string, HTMLAudioElement>()
  private images = new Map<string, HTMLImageElement>()
  private pending = new Set<string>()
  private disposed = false

  /** Create elements for every clip that has a resolvable, ready asset. */
  async prepare(project: Project): Promise<void> {
    if (this.disposed) return
    const jobs: Promise<void>[] = []
    for (const track of project.sequence.tracks) {
      for (const clip of track.clips) {
        if (!clip.assetId) continue
        const asset = assetById(project, clip.assetId)
        if (!asset || asset.status !== 'ready') continue
        if (clip.kind === 'image') {
          if (!this.images.has(clip.assetId) && !this.pending.has(`img:${clip.assetId}`)) {
            jobs.push(this.loadImage(clip.assetId, asset.blobKey))
          }
        } else if (clip.kind === 'video') {
          if (!this.videos.has(clip.id) && !this.pending.has(`vid:${clip.id}`)) {
            jobs.push(this.loadVideo(clip, asset.blobKey))
          }
        } else if (clip.kind === 'audio') {
          if (!this.audios.has(clip.id) && !this.pending.has(`aud:${clip.id}`)) {
            jobs.push(this.loadAudio(clip, asset.blobKey))
          }
        }
      }
    }
    await Promise.all(jobs)
  }

  private async loadImage(assetId: string, blobKey: string): Promise<void> {
    this.pending.add(`img:${assetId}`)
    try {
      const url = await blobUrl(blobKey)
      if (!url) return
      const img = new Image()
      img.src = url
      await img.decode().catch(() => undefined)
      if (this.disposed) return
      this.images.set(assetId, img)
    } finally {
      this.pending.delete(`img:${assetId}`)
    }
  }

  private async loadVideo(clip: Clip, blobKey: string): Promise<void> {
    this.pending.add(`vid:${clip.id}`)
    try {
      const url = await blobUrl(blobKey)
      if (!url) return
      const el = document.createElement('video')
      el.src = url
      el.preload = 'auto'
      el.playsInline = true
      el.muted = true
      el.crossOrigin = 'anonymous'
      el.addEventListener('loadeddata', () => undefined)
      if (this.disposed) return
      this.videos.set(clip.id, el)
    } finally {
      this.pending.delete(`vid:${clip.id}`)
    }
  }

  private async loadAudio(clip: Clip, blobKey: string): Promise<void> {
    this.pending.add(`aud:${clip.id}`)
    try {
      const url = await blobUrl(blobKey)
      if (!url) return
      const el = document.createElement('audio')
      el.src = url
      el.preload = 'auto'
      if (this.disposed) return
      this.audios.set(clip.id, el)
    } finally {
      this.pending.delete(`aud:${clip.id}`)
    }
  }

  video(clip: Clip): HTMLVideoElement | null {
    return this.videos.get(clip.id) ?? null
  }

  audio(clip: Clip): HTMLAudioElement | null {
    return this.audios.get(clip.id) ?? null
  }

  image(clip: Clip): CanvasImageSource | null {
    if (!clip.assetId) return null
    return this.images.get(clip.assetId) ?? null
  }

  hasDeferredWork(): boolean {
    return this.pending.size > 0
  }

  stopAll(): void {
    for (const el of this.videos.values()) el.pause()
    for (const el of this.audios.values()) el.pause()
  }

  dispose(): void {
    this.disposed = true
    for (const el of this.videos.values()) {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    for (const el of this.audios.values()) {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    this.videos.clear()
    this.audios.clear()
    this.images.clear()
  }
}

export function seekElement(el: HTMLMediaElement, seconds: number): void {
  const target = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  if (Math.abs(el.currentTime - target) < 0.001) return
  try {
    el.currentTime = target
  } catch {
    /* element not seekable yet */
  }
}

export function seekElementAsync(el: HTMLMediaElement, seconds: number): Promise<void> {
  return new Promise((resolve) => {
    const target = Math.max(0, seconds)
    if (Math.abs(el.currentTime - target) < 0.0005) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      el.removeEventListener('seeked', finish)
      resolve()
    }
    el.addEventListener('seeked', finish, { once: true })
    try {
      el.currentTime = target
    } catch {
      finish()
      return
    }
    setTimeout(finish, 400)
  })
}

function fadeFactor(clip: Clip, ticks: number): number {
  const local = ticks - clip.start
  let f = 1
  if (clip.fadeIn > 0) f *= Math.min(1, Math.max(0, local / clip.fadeIn))
  if (clip.fadeOut > 0) f *= Math.min(1, Math.max(0, (clip.duration - local) / clip.fadeOut))
  return f
}

/**
 * Push the playhead into the media elements. Called every animation frame; it
 * only seeks when the drift is audible/visible, which keeps scrubbing cheap.
 */
export function syncMedia(project: Project, ticks: number, pool: MediaPool, playing: boolean): void {
  const fps = project.sequence.fps
  const tolerance = playing ? 0.24 : Math.max(0.5 / fps, 0.004)
  for (const track of project.sequence.tracks) {
    const trackGain = audibility(project, track)
    for (const clip of track.clips) {
      const active = ticks >= clip.start && ticks < clip.start + clip.duration
      if (clip.kind === 'video') {
        const el = pool.video(clip)
        if (!el) continue
        if (!active) {
          if (!el.paused) el.pause()
          el.muted = true
          continue
        }
        const wanted = sourceTimeAt(clip, ticks) / TIMESCALE
        const gain = trackGain * clip.volume * fadeFactor(clip, ticks)
        el.volume = Math.max(0, Math.min(1, gain))
        el.muted = gain <= 0.001
        if (playing) {
          if (Math.abs(el.currentTime - wanted) > tolerance) seekElement(el, wanted)
          if (el.paused) void el.play().catch(() => undefined)
        } else {
          if (!el.paused) el.pause()
          if (Math.abs(el.currentTime - wanted) > tolerance) seekElement(el, wanted)
        }
      } else if (clip.kind === 'audio') {
        const el = pool.audio(clip)
        if (!el) continue
        if (!active) {
          if (!el.paused) el.pause()
          continue
        }
        const wanted = sourceTimeAt(clip, ticks) / TIMESCALE
        const gain = trackGain * clip.volume * fadeFactor(clip, ticks)
        el.volume = Math.max(0, Math.min(1, gain))
        if (playing) {
          if (Math.abs(el.currentTime - wanted) > tolerance) seekElement(el, wanted)
          if (el.paused) void el.play().catch(() => undefined)
        } else {
          if (!el.paused) el.pause()
          if (Math.abs(el.currentTime - wanted) > tolerance) seekElement(el, wanted)
        }
      }
    }
  }
}

export function pauseAll(pool: MediaPool): void {
  pool.stopAll()
}

/** Best-effort audio track presence check for the export warning list. */
export function videoClipsWithAudio(project: Project): Clip[] {
  return project.sequence.tracks
    .filter((t) => t.kind === 'video' && !t.muted)
    .flatMap((t) => t.clips)
    .filter((c) => c.kind === 'video' && c.volume > 0.001)
}
