/**
 * Time is stored as integer ticks at TIMESCALE units per second (90 kHz, the
 * MPEG presentation timescale). Nothing in the project model stores seconds as
 * a float: adding frames repeatedly must not drift, and frame <-> tick
 * conversion has to be exact at 23.976, 29.97, 30, 50, 59.94 and 60 fps.
 */
export const TIMESCALE = 90_000

export const ticksToSec = (ticks: number): number => ticks / TIMESCALE
export const secToTicks = (sec: number): number => Math.round(sec * TIMESCALE)

/** Tick length of one frame at a given frame rate (may be fractional; rounded per boundary). */
export const frameTicks = (fps: number): number => TIMESCALE / fps

export const ticksToFrame = (ticks: number, fps: number): number =>
  Math.round((ticks / TIMESCALE) * fps)

export const frameToTicks = (frame: number, fps: number): number =>
  Math.round((frame * TIMESCALE) / fps)

export const snapTicksToFrame = (ticks: number, fps: number): number =>
  frameToTicks(ticksToFrame(ticks, fps), fps)

export const durationFrames = (ticks: number, fps: number): number => ticksToFrame(ticks, fps)

/** HH:MM:SS:FF timecode. */
export function formatTimecode(ticks: number, fps: number, withFrames = true): string {
  const total = Math.max(0, ticks)
  const totalFrames = Math.floor((total / TIMESCALE) * fps + 1e-6)
  const fpsInt = Math.max(1, Math.round(fps))
  const frames = totalFrames % fpsInt
  const totalSeconds = Math.floor(totalFrames / fpsInt)
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return withFrames ? `${pad(h)}:${pad(m)}:${pad(s)}:${pad(frames)}` : `${pad(h)}:${pad(m)}:${pad(s)}`
}

/** mm:ss / h:mm:ss for chips and lists. */
export function formatDuration(ticks: number): string {
  const secs = Math.max(0, Math.round(ticks / TIMESCALE))
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** YouTube chapter timestamps: M:SS or H:MM:SS, floored to the whole second. */
export function formatChapterStamp(ticks: number): string {
  const secs = Math.max(0, Math.floor(ticks / TIMESCALE))
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export function parseChapterStamp(stamp: string): number | null {
  const m = stamp.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const h = m[1] ? Number(m[1]) : 0
  const min = Number(m[2])
  const sec = Number(m[3])
  if (sec > 59) return null
  return secToTicks(h * 3600 + min * 60 + sec)
}

export const clamp = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo

export const clamp01 = (v: number): number => clamp(v, 0, 1)

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Frames in a duration, rounded up, never negative. */
export const frameCount = (ticks: number, fps: number): number =>
  Math.max(0, Math.round((ticks / TIMESCALE) * fps))
