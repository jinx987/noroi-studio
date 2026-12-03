import { describe, expect, it } from 'vitest'
import { buildSrt, parseSrt, srtStamp } from '../src/core/subtitles'
import { secToTicks } from '../src/core/time'

const sample = `1
00:00:00,000 --> 00:00:02,500
First line

2
00:00:03,000 --> 00:00:05,250
Second line
with a break
`

describe('SRT import', () => {
  it('reads cues with timing and multi-line text', () => {
    const result = parseSrt(sample)
    expect(result.cues).toHaveLength(2)
    expect(result.cues[0].start).toBe(0)
    expect(result.cues[0].end).toBe(secToTicks(2.5))
    expect(result.cues[1].text).toBe('Second line\nwith a break')
    expect(result.errors).toEqual([])
  })

  it('reports a cue that ends before it starts', () => {
    const result = parseSrt('1\n00:00:05,000 --> 00:00:02,000\nBackwards\n')
    expect(result.cues).toHaveLength(0)
    expect(result.errors.some((e) => e.includes('ends before'))).toBe(true)
  })

  it('survives CRLF and a byte-order mark', () => {
    const crlf = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\nHello\r\n'
    const result = parseSrt(crlf)
    expect(result.cues[0].text).toBe('Hello')
  })

  it('ignores malformed blocks rather than throwing', () => {
    const result = parseSrt('not a subtitle at all\n\n1\n00:00:01,000 --> 00:00:02,000\nOk\n')
    expect(result.cues).toHaveLength(1)
  })
})

describe('SRT export', () => {
  it('round-trips through build and parse', () => {
    const cues = [
      { start: secToTicks(1), end: secToTicks(2.75), text: 'One' },
      { start: secToTicks(4), end: secToTicks(6), text: 'Two\nThree' },
    ]
    const parsed = parseSrt(buildSrt(cues))
    expect(parsed.cues).toHaveLength(2)
    expect(parsed.cues[1].text).toBe('Two\nThree')
    expect(parsed.cues[0].end).toBe(secToTicks(2.75))
  })

  it('formats timestamps with milliseconds', () => {
    expect(srtStamp(0)).toBe('00:00:00,000')
    expect(srtStamp(secToTicks(3725.5))).toBe('01:02:05,500')
  })

  it('numbers cues from one after sorting', () => {
    const text = buildSrt([
      { start: secToTicks(10), end: secToTicks(12), text: 'Second' },
      { start: 0, end: secToTicks(2), text: 'First' },
    ])
    expect(text.startsWith('1\n00:00:00,000 --> 00:00:02,000\nFirst')).toBe(true)
  })
})
