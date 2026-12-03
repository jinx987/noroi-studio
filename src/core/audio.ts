/**
 * Audio: an offline mix built with Web Audio for export, plus the analysis used
 * by the Audio Studio and the AI panel (peaks, silence, loudness). Preview
 * playback uses the media elements directly (see playback.ts); this module is
 * what turns the project into a single deterministic buffer.
 */
import type { Clip, EffectInstance, Project } from './model'
import { assetById } from './model'
import { getBlob } from './storage'
import { audibility } from './compositor'
import { TIMESCALE, secToTicks, ticksToSec } from './time'

let sharedCtx: AudioContext | null = null

export function audioContext(): AudioContext {
  if (!sharedCtx) sharedCtx = new AudioContext()
  return sharedCtx
}

const decodeCache = new Map<string, AudioBuffer>()

export async function decodeAssetAudio(project: Project, assetId: string): Promise<AudioBuffer | null> {
  const cached = decodeCache.get(assetId)
  if (cached) return cached
  const asset = assetById(project, assetId)
  if (!asset) return null
  const blob = await getBlob(asset.blobKey)
  if (!blob) return null
  try {
    const buffer = await blob.arrayBuffer()
    const decoded = await audioContext().decodeAudioData(buffer)
    decodeCache.set(assetId, decoded)
    return decoded
  } catch {
    return null
  }
}

export function clearDecodeCache(): void {
  decodeCache.clear()
}

function effectByType(clip: Clip, type: string): EffectInstance | undefined {
  return clip.effects.find((fx) => fx.enabled && fx.type === type)
}

function buildChain(ctx: BaseAudioContext, clip: Clip, destination: AudioNode): AudioNode {
  let node: AudioNode = destination
  const highpass = effectByType(clip, 'audio-highpass')
  if (highpass) {
    const filter = ctx.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.value = Number(highpass.params.freq ?? 90)
    filter.Q.value = Number(highpass.params.q ?? 0.7)
    filter.connect(node)
    node = filter
  }
  const compressor = effectByType(clip, 'audio-compressor')
  if (compressor) {
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = Number(compressor.params.threshold ?? -20)
    comp.ratio.value = Number(compressor.params.ratio ?? 3)
    comp.attack.value = Number(compressor.params.attack ?? 0.01)
    comp.release.value = Number(compressor.params.release ?? 0.25)
    comp.connect(node)
    node = comp
  }
  const gain = ctx.createGain()
  const gainFx = effectByType(clip, 'audio-gain')
  gain.gain.value = gainFx ? Math.pow(10, Number(gainFx.params.db ?? 0) / 20) : 1
  gain.connect(node)
  return gain
}

/** Threshold gate with hold, applied sample-side so the result is reproducible. */
export function applyNoiseGate(buffer: AudioBuffer, thresholdDb: number, holdMs: number): AudioBuffer {
  const threshold = Math.pow(10, thresholdDb / 20)
  const hold = Math.max(1, Math.round((holdMs / 1000) * buffer.sampleRate))
  const out = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  })
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const input = buffer.getChannelData(ch)
    const target = out.getChannelData(ch)
    let remaining = 0
    let envelope = 1
    for (let i = 0; i < input.length; i++) {
      const level = Math.abs(input[i])
      if (level > threshold) remaining = hold
      else if (remaining > 0) remaining--
      const want = remaining > 0 || level > threshold ? 1 : 0
      // 3 ms ramp avoids clicks at gate edges.
      const step = 1 / (0.003 * buffer.sampleRate)
      envelope += (want - envelope) * Math.min(1, step)
      target[i] = input[i] * envelope
    }
  }
  return out
}

export interface MixOptions {
  signal?: AbortSignal
  onProgress?: (fraction: number, label: string) => void
}

export interface MixResult {
  buffer: AudioBuffer | null
  warnings: string[]
}

/** Render every audible clip into one stereo buffer at the sequence rate. */
export async function mixProjectAudio(project: Project, opts: MixOptions = {}): Promise<MixResult> {
  const warnings: string[] = []
  const durationTicks = Math.max(
    0,
    ...project.sequence.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)),
  )
  if (durationTicks <= 0) return { buffer: null, warnings: ['The timeline is empty.'] }

  const sampleRate = project.sequence.sampleRate || 48_000
  const length = Math.ceil(ticksToSec(durationTicks) * sampleRate) + 1
  const ctx = new OfflineAudioContext(2, Math.max(1, length), sampleRate)

  let scheduled = 0
  let silentVideo = 0
  const audioTracks = project.sequence.tracks.filter((t) => !t.hidden)

  for (const track of audioTracks) {
    const trackGain = audibility(project, track)
    if (trackGain <= 0) continue
    for (const clip of track.clips) {
      if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      if (clip.volume <= 0) continue
      if (!clip.assetId) continue
      let buffer = await decodeAssetAudio(project, clip.assetId)
      if (!buffer) {
        if (clip.kind === 'video') silentVideo++
        else warnings.push(`Could not decode audio for “${clip.label}”.`)
        continue
      }
      const gate = effectByType(clip, 'audio-noise-gate')
      if (gate) buffer = applyNoiseGate(buffer, Number(gate.params.threshold ?? -45), Number(gate.params.hold ?? 120))
      if (clip.reversed) buffer = reverseBuffer(buffer)

      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = Math.max(0.1, Math.min(8, clip.speed))
      const chain = buildChain(ctx, clip, ctx.destination)
      const fadeGain = ctx.createGain()
      fadeGain.connect(chain)
      source.connect(fadeGain)

      const startSec = ticksToSec(clip.start)
      const durSec = ticksToSec(clip.duration)
      const inSec = ticksToSec(clip.inPoint)
      const endSec = startSec + durSec
      const base = trackGain * clip.volume
      fadeGain.gain.setValueAtTime(0, Math.max(0, startSec - 0.001))
      fadeGain.gain.linearRampToValueAtTime(
        base,
        startSec + Math.min(durSec, Math.max(0.001, ticksToSec(clip.fadeIn))),
      )
      fadeGain.gain.setValueAtTime(
        base,
        Math.max(startSec, endSec - Math.max(0.001, ticksToSec(clip.fadeOut))),
      )
      fadeGain.gain.linearRampToValueAtTime(0, endSec)

      try {
        source.start(Math.max(0, startSec), Math.max(0, inSec), Math.max(0.01, durSec))
        scheduled++
      } catch {
        warnings.push(`Could not schedule “${clip.label}”.`)
      }
      opts.onProgress?.(Math.min(1, scheduled / Math.max(1, countAudioClips(project))), 'Mixing audio')
    }
  }

  if (scheduled === 0) {
    return {
      buffer: null,
      warnings: [...warnings, 'No decodable audio on the timeline; the export will be silent.'],
    }
  }
  if (silentVideo > 0) {
    warnings.push(
      `${silentVideo} video clip${silentVideo === 1 ? '' : 's'} have audio this browser will not decode in the mixer; ` +
        'their picture exports normally but their sound is omitted. Detach the audio in Audio Studio or use an audio file.',
    )
  }

  const rendered = await ctx.startRendering()
  if (Math.abs(rendered.duration - ticksToSec(durationTicks)) > 0.05) {
    warnings.push('Mixed audio length differs slightly from the timeline; it was trimmed to fit.')
  }
  return { buffer: rendered, warnings }
}

function countAudioClips(project: Project): number {
  return project.sequence.tracks.reduce((n, t) => n + t.clips.filter((c) => c.assetId && c.volume > 0).length, 0)
}

export function reverseBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = new AudioBuffer({
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  })
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch)
    const dst = out.getChannelData(ch)
    for (let i = 0, j = src.length - 1; i < src.length; i++, j--) dst[i] = src[j]
  }
  return out
}

export interface SilenceRange {
  start: number
  end: number
}

/** Ranges of near-silence, from an audio buffer or a peak envelope. */
export function findSilence(
  peaks: number[],
  threshold = 0.02,
  minDurationSec = 0.6,
): SilenceRange[] {
  const perSecond = 100
  const ranges: SilenceRange[] = []
  let start = -1
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] <= threshold) {
      if (start === -1) start = i
    } else if (start !== -1) {
      const len = (i - start) / perSecond
      if (len >= minDurationSec) ranges.push({ start, end: i })
      start = -1
    }
  }
  if (start !== -1) {
    const len = (peaks.length - start) / perSecond
    if (len >= minDurationSec) ranges.push({ start, end: peaks.length })
  }
  return ranges.map((r) => ({
    start: secToTicks(r.start / perSecond),
    end: secToTicks(r.end / perSecond),
  }))
}

export function bufferPeaks(buffer: AudioBuffer, perSecond = 100): number[] {
  const data = buffer.getChannelData(0)
  const bucket = Math.max(1, Math.floor(buffer.sampleRate / perSecond))
  const out: number[] = []
  for (let i = 0; i < data.length; i += bucket) {
    let max = 0
    for (let j = i; j < Math.min(data.length, i + bucket); j++) {
      const v = Math.abs(data[j])
      if (v > max) max = v
    }
    out.push(max)
  }
  return out
}

export function bufferLoudness(buffer: AudioBuffer): { peakDb: number; rmsDb: number } {
  let peak = 0
  let sum = 0
  let count = 0
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch)
    for (let i = 0; i < data.length; i += 3) {
      const v = data[i]
      const a = Math.abs(v)
      if (a > peak) peak = a
      sum += v * v
      count++
    }
  }
  const rms = count ? Math.sqrt(sum / count) : 0
  return {
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
  }
}

/** Gain that brings the loudest peak to `targetDb` (default −1 dBFS). */
export function normalizationGain(buffer: AudioBuffer, targetDb = -1): number {
  const { peakDb } = bufferLoudness(buffer)
  if (!Number.isFinite(peakDb)) return 1
  return Math.pow(10, (targetDb - peakDb) / 20)
}

/**
 * Detect black stretches by sampling the composited picture. Runs on the shared
 * canvas the preview uses, at a fixed interval, and reports ranges.
 */
export function findBlackRanges(
  samples: { ticks: number; luma: number }[],
  threshold = 6,
  minDuration = 0.5,
): SilenceRange[] {
  const ranges: SilenceRange[] = []
  let start: number | null = null
  for (const s of samples) {
    if (s.luma <= threshold) {
      if (start === null) start = s.ticks
    } else if (start !== null) {
      if (ticksToSec(s.ticks - start) >= minDuration) ranges.push({ start, end: s.ticks })
      start = null
    }
  }
  if (start !== null) ranges.push({ start, end: samples[samples.length - 1].ticks })
  return ranges
}

export function ticksToFrameIndex(ticks: number, fps: number): number {
  return Math.round((ticks / TIMESCALE) * fps)
}
