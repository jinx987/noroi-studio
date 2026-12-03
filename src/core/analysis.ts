/**
 * Local analysis on real decoded frames: scene cuts and black stretches. This
 * is arithmetic over pixel data, not a model, so it needs no download and makes
 * no network requests. Results are suggestions — the user decides what to keep.
 */
import type { MediaAsset } from './model'
import { blobUrl } from './storage'
import { secToTicks, ticksToSec } from './time'

export interface Range {
  start: number
  end: number
}

export interface VideoAnalysis {
  scenes: number[]
  blacks: Range[]
  samples: number
  duration: number
  warnings: string[]
}

export interface AnalyseOptions {
  signal?: AbortSignal
  onProgress?: (fraction: number, message: string) => void
  sampleSeconds?: number
  sceneThreshold?: number
  blackLuma?: number
}

function once(el: EventTarget, event: string, ms = 6000): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      el.removeEventListener(event, handler)
      resolve(ok)
    }
    const handler = () => finish(true)
    el.addEventListener(event, handler, { once: true })
    setTimeout(() => finish(false), ms)
  })
}

export async function analyseVideo(asset: MediaAsset, opts: AnalyseOptions = {}): Promise<VideoAnalysis> {
  const sampleSeconds = opts.sampleSeconds ?? 0.5
  const sceneThreshold = opts.sceneThreshold ?? 0.2
  const blackLuma = opts.blackLuma ?? 12
  const url = await blobUrl(asset.blobKey)
  const warnings: string[] = []
  const empty: VideoAnalysis = { scenes: [], blacks: [], samples: 0, duration: ticksToSec(asset.duration), warnings }
  if (!url) {
    warnings.push('The media file could not be found in local storage.')
    return empty
  }
  const video = document.createElement('video')
  video.src = url
  video.muted = true
  video.preload = 'auto'
  video.playsInline = true
  const ready = await once(video, 'loadedmetadata', 9000)
  if (!ready || !video.videoWidth) {
    warnings.push('This browser could not decode the video, so it was not analysed.')
    return empty
  }
  const duration = Number.isFinite(video.duration) ? video.duration : ticksToSec(asset.duration)
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 192 / video.videoWidth)
  canvas.width = Math.max(16, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(16, Math.round(video.videoHeight * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    warnings.push('A 2D canvas context could not be created.')
    return empty
  }

  const total = Math.max(1, Math.ceil(duration / sampleSeconds))
  const scenes: number[] = []
  const blacks: Range[] = []
  let lastLuma: number[] | null = null
  let blackStart: number | null = null
  let previousSample = 0
  let samples = 0

  for (let i = 0; i < total; i++) {
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const t = Math.min(duration - 0.01, i * sampleSeconds)
    video.currentTime = Math.max(0, t)
    await once(video, 'seeked', 3000)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let sum = 0
    let count = 0
    const histogram = new Array<number>(16).fill(0)
    for (let p = 0; p < data.length; p += 4 * 4) {
      const luma = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]
      sum += luma
      count++
      histogram[Math.min(15, Math.floor(luma / 16))]++
    }
    const mean = count ? sum / count : 0
    const normalised = histogram.map((h) => (count ? h / count : 0))
    if (lastLuma) {
      let diff = 0
      for (let b = 0; b < 16; b++) diff += Math.abs(normalised[b] - lastLuma[b])
      if (diff / 2 > sceneThreshold) {
        const ticks = secToTicks(t)
        const previous = scenes[scenes.length - 1]
        if (previous == null || ticks - previous > secToTicks(1)) scenes.push(ticks)
      }
    }
    lastLuma = normalised

    if (mean < blackLuma) {
      if (blackStart === null) blackStart = t
    } else if (blackStart !== null) {
      if (t - blackStart >= 0.5) blacks.push({ start: secToTicks(blackStart), end: secToTicks(t) })
      blackStart = null
    }
    samples++
    previousSample = t
    opts.onProgress?.((i + 1) / total, `Analysed ${Math.round(t)} s of ${Math.round(duration)} s`)
  }
  if (blackStart !== null && previousSample - blackStart >= 0.5) {
    blacks.push({ start: secToTicks(blackStart), end: secToTicks(previousSample) })
  }
  video.removeAttribute('src')
  video.load()
  if (video.duration && samples === 0) warnings.push('No frames could be sampled.')
  return { scenes, blacks, samples, duration, warnings }
}

export interface SilenceSuggestion extends Range {
  assetId: string
  assetName: string
}

/** Silence from the cached peak envelope of each audio asset, clipped to its clips. */
export function silenceFromPeaks(
  assets: { asset: MediaAsset; clips: { start: number; duration: number; inPoint: number }[] }[],
  threshold = 0.02,
  minDurationSec = 0.8,
): SilenceSuggestion[] {
  const out: SilenceSuggestion[] = []
  const perSecond = 100
  for (const { asset, clips } of assets) {
    const peaks = asset.peaks
    if (!peaks || !peaks.length) continue
    for (const clip of clips) {
      const startIdx = Math.floor((clip.inPoint / 90_000) * perSecond)
      const endIdx = Math.min(peaks.length, Math.ceil(((clip.inPoint + clip.duration) / 90_000) * perSecond))
      let runStart = -1
      for (let i = startIdx; i <= endIdx; i++) {
        const value = i < endIdx ? peaks[i] ?? 0 : 1
        if (value <= threshold) {
          if (runStart === -1) runStart = i
        } else if (runStart !== -1) {
          const len = (i - runStart) / perSecond
          if (len >= minDurationSec) {
            const offsetTicks = ((i - startIdx) / perSecond) * 90_000
            const runTicks = ((i - runStart) / perSecond) * 90_000
            out.push({
              assetId: asset.id,
              assetName: asset.name,
              start: secToTicks(clip.start / 90_000) + secToTicks(runStart / perSecond - clip.inPoint / 90_000),
              end: secToTicks(clip.start / 90_000) + secToTicks(runStart / perSecond - clip.inPoint / 90_000) + runTicks,
            })
            void offsetTicks
          }
          runStart = -1
        }
      }
    }
  }
  return out.filter((r) => r.end > r.start)
}
