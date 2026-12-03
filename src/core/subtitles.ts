/**
 * Subtitles. SRT is parsed into cues and written back out from text clips, so a
 * subtitle track in the project IS the caption data — there is no second copy to
 * fall out of sync.
 */
import type { Clip, Project, TextStyle } from './model'
import { createClip, defaultText } from './model'
import { secToTicks, ticksToSec } from './time'
import { ensureTrack, sortClips } from './ops'

export interface Cue {
  index: number
  start: number
  end: number
  text: string
}

export interface ParseResult {
  cues: Cue[]
  errors: string[]
}

function parseStamp(raw: string): number | null {
  const m = raw.trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/)
  if (!m) return null
  const [, h, mm, ss, ms] = m
  return secToTicks(Number(h) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms.padEnd(3, '0')) / 1000)
}

export function parseSrt(input: string): ParseResult {
  const errors: string[] = []
  const cues: Cue[] = []
  const blocks = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '')
    if (lines.length < 2) continue
    let cursor = 0
    let index = cues.length + 1
    if (/^\d+$/.test(lines[0].trim())) {
      index = Number(lines[0].trim())
      cursor = 1
    }
    const timeLine = lines[cursor]
    const match = timeLine?.match(/^(.+?)\s*-->\s*(.+)$/)
    if (!match) {
      if (timeLine) errors.push(`Could not read the timing line “${timeLine.slice(0, 40)}”.`)
      continue
    }
    const start = parseStamp(match[1])
    const end = parseStamp(match[2].split(/\s+/)[0])
    if (start === null || end === null) {
      errors.push(`Could not read timestamps near cue ${index}.`)
      continue
    }
    if (end <= start) {
      errors.push(`Cue ${index} ends before it starts; skipped.`)
      continue
    }
    const text = lines.slice(cursor + 1).join('\n').trim()
    if (!text) {
      errors.push(`Cue ${index} has no text; skipped.`)
      continue
    }
    cues.push({ index, start, end, text })
  }
  cues.sort((a, b) => a.start - b.start)
  return { cues, errors }
}

export function srtStamp(ticks: number): string {
  const ms = Math.max(0, Math.round((ticks / 90_000) * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const rest = ms % 1000
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(h)}:${p(m)}:${p(s)},${p(rest, 3)}`
}

export function buildSrt(cues: { start: number; end: number; text: string }[]): string {
  return cues
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((cue, i) => `${i + 1}\n${srtStamp(cue.start)} --> ${srtStamp(cue.end)}\n${cue.text.trim()}\n`)
    .join('\n')
}

export const SUBTITLE_PRESETS: { id: string; name: string; style: Partial<TextStyle> }[] = [
  {
    id: 'youtube',
    name: 'YouTube caption',
    style: { fontFamily: 'Helvetica, Arial, sans-serif', fontSize: 0.055, weight: 700, color: '#ffffff', outline: 0.07, outlineColor: '#000000', shadow: 0, animation: 'none', background: 'transparent' },
  },
  {
    id: 'shorts-bold',
    name: 'Shorts bold',
    style: { fontFamily: 'Helvetica, Arial, sans-serif', fontSize: 0.075, weight: 800, color: '#ffffff', outline: 0.09, outlineColor: '#0d0b0e', animation: 'pop', uppercase: true, background: 'transparent' },
  },
  {
    id: 'horror',
    name: 'Horror serif',
    style: { fontFamily: 'Georgia, serif', fontSize: 0.06, weight: 600, color: '#efe6d8', outline: 0.03, outlineColor: '#120a0c', animation: 'fade', shadow: 0.2, background: 'transparent' },
  },
  {
    id: 'persian',
    name: 'Persian / Arabic (RTL)',
    style: { fontFamily: 'Tahoma, "Segoe UI", sans-serif', fontSize: 0.06, weight: 600, color: '#ffffff', outline: 0.05, outlineColor: '#000000', animation: 'none', rtl: true, background: 'transparent' },
  },
]

export function findSubtitleTrack(project: Project) {
  return project.sequence.tracks.find((t) => t.kind === 'text' && t.name.toLowerCase().includes('subtitle'))
}

export function importCuesToProject(
  project: Project,
  cues: Cue[],
  presetId: string,
  offsetTicks = 0,
): number {
  const preset = SUBTITLE_PRESETS.find((p) => p.id === presetId) ?? SUBTITLE_PRESETS[0]
  let track = findSubtitleTrack(project)
  if (!track) {
    track = ensureTrack(project, 'text')
    track.name = 'Subtitles'
  }
  let added = 0
  for (const cue of cues) {
    const clip = createClip({
      trackId: track.id,
      kind: 'text',
      label: cue.text.slice(0, 30),
      start: Math.max(0, cue.start + offsetTicks),
      duration: Math.max(secToTicks(0.2), cue.end - cue.start),
      text: { ...defaultText(cue.text), ...preset.style },
    })
    track.clips.push(clip)
    added++
  }
  sortClips(track)
  return added
}

export function cuesFromProject(project: Project): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = []
  for (const track of project.sequence.tracks) {
    if (track.kind !== 'text') continue
    for (const clip of track.clips) {
      if (clip.kind !== 'text' || !clip.text) continue
      out.push({ start: clip.start, end: clip.start + clip.duration, text: clip.text.content })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

export function subtitleClipText(clip: Clip): string {
  return clip.text?.content ?? ''
}

export function shiftCues(cues: { start: number; end: number; text: string }[], deltaTicks: number) {
  return cues.map((c) => ({ ...c, start: Math.max(0, c.start + deltaTicks), end: Math.max(0, c.end + deltaTicks) }))
}

export function cueDuration(cue: { start: number; end: number }): number {
  return ticksToSec(cue.end - cue.start)
}
