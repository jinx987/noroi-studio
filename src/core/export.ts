/**
 * Export. Primary path: WebCodecs encode + mp4-muxer, frame by frame from the
 * same compositor the preview uses. Fallback path: MediaRecorder over a canvas
 * capture stream, which records in real time and produces WebM.
 *
 * The result is only reported as completed after the muxer has finalised the
 * file AND the produced blob has been re-opened as media and reported a
 * duration. No success is claimed without that check.
 */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import type { Project } from './model'
import { renderProjectFrame, type FrameSources } from './compositor'
import { MediaPool, seekElementAsync, syncMedia } from './playback'
import { mixProjectAudio } from './audio'
import { frameToTicks, ticksToSec } from './time'
import { putBlob } from './storage'

export interface ExportPreset {
  id: string
  name: string
  width: number
  height: number
  fps: number
  videoBitrate: number
  audioBitrate: number
  container: 'mp4' | 'webm'
  note: string
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'yt1080', name: 'YouTube 1080p', width: 1920, height: 1080, fps: 30, videoBitrate: 12_000_000, audioBitrate: 192_000, container: 'mp4', note: 'H.264 High, AAC 192 kb/s' },
  { id: 'yt1440', name: 'YouTube 1440p', width: 2560, height: 1440, fps: 30, videoBitrate: 24_000_000, audioBitrate: 192_000, container: 'mp4', note: 'H.264 High, AAC 192 kb/s' },
  { id: 'yt4k', name: 'YouTube 4K', width: 3840, height: 2160, fps: 30, videoBitrate: 45_000_000, audioBitrate: 256_000, container: 'mp4', note: 'Large; encoding speed depends on the device' },
  { id: 'shorts', name: 'YouTube Shorts 1080×1920', width: 1080, height: 1920, fps: 30, videoBitrate: 10_000_000, audioBitrate: 192_000, container: 'mp4', note: 'Vertical 9:16' },
  { id: 'master1080p60', name: 'Master 1080p60', width: 1920, height: 1080, fps: 60, videoBitrate: 18_000_000, audioBitrate: 256_000, container: 'mp4', note: 'For footage shot at 60 fps' },
  { id: 'webm1080', name: 'WebM VP9 1080p', width: 1920, height: 1080, fps: 30, videoBitrate: 9_000_000, audioBitrate: 160_000, container: 'webm', note: 'Broad browser support, recorded in real time' },
]

export interface Capabilities {
  webCodecs: boolean
  h264Encode: boolean
  hevcEncode: boolean
  aacEncode: boolean
  opusEncode: boolean
  mediaRecorder: boolean
  opfs: boolean
  webgpu: boolean
  notes: string[]
}

let capabilityCache: Capabilities | null = null

export async function detectCapabilities(): Promise<Capabilities> {
  if (capabilityCache) return capabilityCache
  const notes: string[] = []
  const hasWebCodecs = typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window
  const caps: Capabilities = {
    webCodecs: hasWebCodecs,
    h264Encode: false,
    hevcEncode: false,
    aacEncode: false,
    opusEncode: false,
    mediaRecorder: typeof window !== 'undefined' && 'MediaRecorder' in window,
    opfs: typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory),
    webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator,
    notes,
  }
  if (hasWebCodecs) {
    try {
      const h264 = await VideoEncoder.isConfigSupported({
        codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30,
      })
      caps.h264Encode = h264.supported === true
    } catch {
      caps.h264Encode = false
    }
    try {
      const hevc = await VideoEncoder.isConfigSupported({
        codec: 'hvc1.1.6.L93.B0', width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30,
      })
      caps.hevcEncode = hevc.supported === true
    } catch {
      caps.hevcEncode = false
    }
  }
  if (typeof window !== 'undefined' && 'AudioEncoder' in window) {
    try {
      const aac = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2', sampleRate: 48_000, numberOfChannels: 2, bitrate: 192_000,
      })
      caps.aacEncode = aac.supported === true
    } catch {
      caps.aacEncode = false
    }
    try {
      const opus = await AudioEncoder.isConfigSupported({
        codec: 'opus', sampleRate: 48_000, numberOfChannels: 2, bitrate: 160_000,
      })
      caps.opusEncode = opus.supported === true
    } catch {
      caps.opusEncode = false
    }
  }
  if (!caps.h264Encode) {
    notes.push('No H.264 encoder in this browser: MP4 export falls back to WebM via MediaRecorder.')
  }
  if (!caps.aacEncode && caps.h264Encode) {
    notes.push('No AAC encoder: MP4 exports will be video-only.')
  }
  if (!caps.opfs) {
    notes.push('OPFS is unavailable; media is stored in IndexedDB (lower size limits).')
  }
  capabilityCache = caps
  return caps
}

export function resetCapabilityCache(): void {
  capabilityCache = null
}

export interface ExportOptions {
  width: number
  height: number
  fps: number
  container: 'mp4' | 'webm'
  videoBitrate: number
  audioBitrate: number
  startTicks: number
  endTicks: number
  preset: string
  signal?: AbortSignal
  onProgress?: (info: { phase: 'audio' | 'video' | 'mux' | 'validate'; fraction: number; message: string }) => void
}

export interface ExportResult {
  blob: Blob
  mime: string
  size: number
  duration: number
  container: 'mp4' | 'webm'
  warnings: string[]
  frames: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
}

export async function exportProject(project: Project, options: ExportOptions): Promise<ExportResult> {
  const caps = await detectCapabilities()
  const useWebCodecs = caps.h264Encode && options.container === 'mp4'
  if (useWebCodecs) return exportWithWebCodecs(project, options, caps)
  return exportWithMediaRecorder(project, options)
}

async function exportWithWebCodecs(
  project: Project,
  options: ExportOptions,
  caps: Capabilities,
): Promise<ExportResult> {
  const { width, height, fps } = options
  const warnings: string[] = []
  const totalFrames = Math.max(
    1,
    Math.round(((options.endTicks - options.startTicks) / 90_000) * fps),
  )

  options.onProgress?.({ phase: 'audio', fraction: 0, message: 'Mixing audio' })
  const mix = await mixProjectAudio(project, {
    signal: options.signal,
    onProgress: (f, label) => options.onProgress?.({ phase: 'audio', fraction: f, message: label }),
  })
  warnings.push(...mix.warnings)
  throwIfAborted(options.signal)

  const includeAudio = Boolean(mix.buffer) && caps.aacEncode
  if (mix.buffer && !caps.aacEncode) {
    warnings.push('This browser has no AAC encoder, so the MP4 has no audio track.')
  }

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    audio: includeAudio && mix.buffer
      ? { codec: 'aac', sampleRate: mix.buffer.sampleRate, numberOfChannels: 2 }
      : undefined,
    fastStart: 'in-memory',
  })

  let videoError: Error | null = null
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      videoError = err instanceof Error ? err : new Error(String(err))
    },
  })
  const videoConfig: VideoEncoderConfig = {
    codec: 'avc1.640028',
    width,
    height,
    bitrate: options.videoBitrate,
    framerate: fps,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  }
  const support = await VideoEncoder.isConfigSupported(videoConfig)
  if (!support.supported) {
    throw new Error(`This browser rejected the H.264 configuration for ${width}×${height}.`)
  }
  videoEncoder.configure(videoConfig)

  if (includeAudio && mix.buffer) {
    await encodeAudio(mix.buffer, muxer, options, warnings)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pool = new MediaPool()
  await pool.prepare(project)
  const sources: FrameSources = {
    video: (clip) => pool.video(clip),
    image: (clip) => pool.image(clip),
  }

  const frameTicks = (1 / fps) * 90_000
  try {
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(options.signal)
      if (videoError) throw videoError
      const ticks = options.startTicks + i * frameTicks
      // Make sure every active video clip holds the frame for this instant.
      syncMedia(project, ticks, pool, false)
      for (const track of project.sequence.tracks) {
        for (const clip of track.clips) {
          if (clip.kind !== 'video') continue
          if (ticks < clip.start || ticks >= clip.start + clip.duration) continue
          const el = pool.video(clip)
          if (!el) continue
          const sourceSec = (ticksToSec(ticks - clip.start) * clip.speed + ticksToSec(clip.inPoint))
          await seekElementAsync(el, clip.frozen ? ticksToSec(clip.inPoint) : sourceSec)
        }
      }
      renderProjectFrame(canvas, project, ticks, sources, { effectTime: ticksToSec(ticks) })
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      })
      videoEncoder.encode(frame, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 })
      frame.close()
      if (videoEncoder.encodeQueueSize > 6) await sleep(4)
      options.onProgress?.({
        phase: 'video',
        fraction: (i + 1) / totalFrames,
        message: `Encoding frame ${i + 1} of ${totalFrames}`,
      })
    }
    await videoEncoder.flush()
    if (videoError) throw videoError
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close()
    pool.dispose()
  }

  options.onProgress?.({ phase: 'mux', fraction: 1, message: 'Finalising MP4' })
  muxer.finalize()
  const buffer = target.buffer
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('The muxer produced an empty file. The export did not complete.')
  }
  const blob = new Blob([buffer], { type: 'video/mp4' })
  options.onProgress?.({ phase: 'validate', fraction: 0.2, message: 'Verifying the file' })
  const verified = await verifyPlayable(blob)
  if (!verified.ok) {
    throw new Error(`The exported file could not be verified: ${verified.error ?? 'unknown reason'}`)
  }
  if (verified.duration && Math.abs(verified.duration - (totalFrames / fps)) > 1) {
    warnings.push(
      `Verified duration ${verified.duration.toFixed(2)} s differs from the expected ${(totalFrames / fps).toFixed(2)} s.`,
    )
  }
  return {
    blob,
    mime: 'video/mp4',
    size: blob.size,
    duration: verified.duration ?? totalFrames / fps,
    container: 'mp4',
    warnings,
    frames: totalFrames,
  }
}

async function encodeAudio(
  buffer: AudioBuffer,
  muxer: Muxer<ArrayBufferTarget>,
  options: ExportOptions,
  warnings: string[],
): Promise<void> {
  const sampleRate = buffer.sampleRate
  const channels = Math.min(2, buffer.numberOfChannels)
  let error: Error | null = null
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => {
      error = err instanceof Error ? err : new Error(String(err))
    },
  })
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels: channels,
    bitrate: options.audioBitrate,
  }
  const support = await AudioEncoder.isConfigSupported(config)
  if (!support.supported) {
    warnings.push('AAC encoding was rejected by this browser; the export is video-only.')
    encoder.close()
    return
  }
  encoder.configure(config)

  const chunkFrames = 1024
  const left = buffer.getChannelData(0)
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left
  const total = buffer.length
  for (let offset = 0; offset < total; offset += chunkFrames) {
    throwIfAborted(options.signal)
    const frames = Math.min(chunkFrames, total - offset)
    const planar = new Float32Array(frames * channels)
    planar.set(left.subarray(offset, offset + frames), 0)
    if (channels === 2) planar.set(right.subarray(offset, offset + frames), frames)
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels: channels,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: planar,
    })
    encoder.encode(audioData)
    audioData.close()
    if (encoder.encodeQueueSize > 20) await sleep(2)
  }
  await encoder.flush()
  encoder.close()
  if (error) throw error
}

export interface VerifyResult {
  ok: boolean
  duration?: number
  width?: number
  height?: number
  error?: string
}

/** Re-open the bytes as media. This is the only proof we accept of a real file. */
export async function verifyPlayable(blob: Blob): Promise<VerifyResult> {
  const url = URL.createObjectURL(blob)
  try {
    const el = document.createElement('video')
    el.preload = 'metadata'
    el.muted = true
    el.src = url
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000)
      el.addEventListener('loadedmetadata', () => {
        clearTimeout(timer)
        resolve(true)
      })
      el.addEventListener('error', () => {
        clearTimeout(timer)
        resolve(false)
      })
    })
    if (!ok) return { ok: false, error: 'the browser could not open the file as video' }
    if (!Number.isFinite(el.duration) && el.videoWidth === 0) {
      return { ok: false, error: 'the file opened but reported no video track' }
    }
    return { ok: true, duration: el.duration, width: el.videoWidth, height: el.videoHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Fallback: real-time recording of the composited canvas. Slower than real time
 * is impossible here, the tab must stay visible, and the output is WebM.
 */
async function exportWithMediaRecorder(project: Project, options: ExportOptions): Promise<ExportResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser supports neither WebCodecs nor MediaRecorder, so video export is unavailable.')
  }
  const warnings = [
    'Fallback renderer: the timeline is recorded in real time and the output is WebM, not MP4.',
  ]
  const canvas = document.createElement('canvas')
  canvas.width = options.width
  canvas.height = options.height
  const pool = new MediaPool()
  await pool.prepare(project)

  const mix = await mixProjectAudio(project, { signal: options.signal })
  warnings.push(...mix.warnings)
  const stream = canvas.captureStream(options.fps)
  let audioCtx: AudioContext | null = null
  if (mix.buffer) {
    audioCtx = new AudioContext({ sampleRate: mix.buffer.sampleRate })
    const dest = audioCtx.createMediaStreamDestination()
    const src = audioCtx.createBufferSource()
    src.buffer = mix.buffer
    src.connect(dest)
    src.start()
    for (const track of dest.stream.getAudioTracks()) stream.addTrack(track)
  }

  const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: options.videoBitrate } : undefined)
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data)
  }
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve()
  })
  recorder.start(250)

  const startSec = performance.now() / 1000
  const durationSec = ticksToSec(options.endTicks - options.startTicks)
  const sources: FrameSources = {
    video: (clip) => pool.video(clip),
    image: (clip) => pool.image(clip),
  }
  try {
    while (true) {
      throwIfAborted(options.signal)
      const elapsed = performance.now() / 1000 - startSec
      if (elapsed >= durationSec) break
      const ticks = options.startTicks + elapsed * 90_000
      syncMedia(project, ticks, pool, true)
      renderProjectFrame(canvas, project, ticks, sources, { effectTime: elapsed })
      options.onProgress?.({
        phase: 'video',
        fraction: Math.min(1, elapsed / durationSec),
        message: `Recording ${elapsed.toFixed(1)} s of ${durationSec.toFixed(1)} s`,
      })
      await new Promise((r) => requestAnimationFrame(r))
    }
  } finally {
    recorder.stop()
    await stopped
    pool.dispose()
    if (audioCtx) await audioCtx.close().catch(() => undefined)
  }
  const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
  if (blob.size === 0) throw new Error('The recorder produced no data; export did not complete.')
  const verified = await verifyPlayable(blob)
  if (!verified.ok) throw new Error(`The recorded file could not be verified: ${verified.error ?? 'unknown'}`)
  return {
    blob,
    mime: blob.type,
    size: blob.size,
    duration: verified.duration ?? durationSec,
    container: 'webm',
    warnings,
    frames: Math.round(durationSec * options.fps),
  }
}

/** Save an exported blob into the blob store and return its key. */
export async function storeExport(id: string, blob: Blob): Promise<string> {
  const key = `exports/${id}.${blob.type.includes('webm') ? 'webm' : 'mp4'}`
  await putBlob(key, blob)
  return key
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function estimatedSize(bytesPerSecond: number, seconds: number): number {
  return Math.max(0, Math.round(bytesPerSecond * seconds))
}

export function estimateBitrateBytes(videoBitrate: number, audioBitrate: number): number {
  return (videoBitrate + audioBitrate) / 8
}

export function frameRange(project: Project): { start: number; end: number } {
  let end = 0
  for (const track of project.sequence.tracks) for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration)
  return { start: 0, end: end || frameToTicks(project.sequence.fps, project.sequence.fps) }
}
