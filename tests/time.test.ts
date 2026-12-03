import { describe, expect, it } from 'vitest'
import {
  TIMESCALE,
  formatChapterStamp,
  formatDuration,
  formatTimecode,
  frameToTicks,
  parseChapterStamp,
  secToTicks,
  snapTicksToFrame,
  ticksToFrame,
  ticksToSec,
} from '../src/core/time'

describe('tick <-> frame conversion', () => {
  it('converts seconds to ticks exactly', () => {
    expect(secToTicks(1)).toBe(TIMESCALE)
    expect(secToTicks(0.5)).toBe(45_000)
    expect(ticksToSec(45_000)).toBeCloseTo(0.5)
  })

  it('round-trips whole frames at integer rates', () => {
    for (const fps of [24, 25, 30, 50, 60]) {
      for (const frame of [0, 1, 2, 300, 1799, 108_000]) {
        expect(ticksToFrame(frameToTicks(frame, fps), fps)).toBe(frame)
      }
    }
  })

  it('round-trips whole frames at fractional rates', () => {
    for (const fps of [23.976, 29.97, 59.94]) {
      for (const frame of [0, 1, 2, 29, 30, 1000, 5000]) {
        expect(ticksToFrame(frameToTicks(frame, fps), fps)).toBe(frame)
      }
    }
  })

  it('does not drift when adding many single frames', () => {
    const fps = 29.97
    const step = frameToTicks(1, fps)
    let ticks = 0
    for (let i = 0; i < 10_000; i++) ticks += step
    // 10 000 frames at 29.97 fps is 333.667 s, within a tick of accumulated rounding.
    expect(Math.abs(ticksToSec(ticks) - 10_000 / fps)).toBeLessThan(0.001)
  })

  it('snaps to the nearest frame boundary', () => {
    const fps = 30
    const offGrid = frameToTicks(10, fps) + 1200
    expect(snapTicksToFrame(offGrid, fps)).toBe(frameToTicks(10, fps))
  })
})

describe('timecode formatting', () => {
  it('formats HH:MM:SS:FF', () => {
    expect(formatTimecode(0, 30)).toBe('00:00:00:00')
    expect(formatTimecode(secToTicks(1.5), 30)).toBe('00:00:01:15')
    expect(formatTimecode(secToTicks(3661), 25)).toBe('01:01:01:00')
  })

  it('formats durations without frames', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(secToTicks(65))).toBe('1:05')
    expect(formatDuration(secToTicks(3600 + 120))).toBe('1:02:00')
  })
})

describe('chapter timestamps', () => {
  it('floors to whole seconds the way YouTube reads them', () => {
    expect(formatChapterStamp(secToTicks(65.9))).toBe('1:05')
    expect(formatChapterStamp(secToTicks(3725))).toBe('1:02:05')
  })

  it('parses both M:SS and H:MM:SS', () => {
    expect(parseChapterStamp('1:05')).toBe(secToTicks(65))
    expect(parseChapterStamp('1:02:05')).toBe(secToTicks(3725))
    expect(parseChapterStamp('bad')).toBeNull()
    expect(parseChapterStamp('1:75')).toBeNull()
  })
})
