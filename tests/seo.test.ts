import { describe, expect, it } from 'vitest'
import {
  chaptersFromMarkers,
  chaptersText,
  parseChaptersText,
  scoreSeo,
  tagSuggestions,
  titleSuggestions,
  validateChapters,
  type SeoInput,
} from '../src/core/seo'
import { secToTicks } from '../src/core/time'

const input: SeoInput = {
  gameName: 'Ao Oni',
  genre: 'Horror',
  developer: '',
  format: 'No commentary',
  route: 'Basement',
  ending: 'True',
  episode: '3',
  durationSec: 3600,
  notes: '',
  primaryKeyword: 'ao oni gameplay',
}

describe('titles', () => {
  it('includes the game name in the search-focused title', () => {
    const titles = titleSuggestions(input)
    expect(titles.length).toBeGreaterThan(3)
    expect(titles[0].text).toContain('Ao Oni')
  })

  it('never produces a title over YouTube length', () => {
    const titles = titleSuggestions({ ...input, gameName: 'A'.repeat(400) })
    for (const t of titles) expect(t.text.length).toBeLessThanOrEqual(100)
  })

  it('deduplicates identical suggestions', () => {
    const texts = titleSuggestions(input).map((t) => t.text.toLowerCase())
    expect(new Set(texts).size).toBe(texts.length)
  })
})

describe('tags', () => {
  it('deduplicates and keeps the game first', () => {
    const tags = tagSuggestions(input)
    const keys = tags.map((t) => t.tag.toLowerCase())
    expect(new Set(keys).size).toBe(keys.length)
    expect(tags[0].tag).toBe('Ao Oni')
  })

  it('does not emit empty tags', () => {
    const tags = tagSuggestions({ ...input, developer: '' })
    expect(tags.every((t) => t.tag.trim().length > 0)).toBe(true)
  })
})

describe('chapters', () => {
  it('flags a missing 0:00 chapter', () => {
    const check = validateChapters(
      [
        { ticks: secToTicks(20), label: 'Intro' },
        { ticks: secToTicks(60), label: 'Second' },
        { ticks: secToTicks(120), label: 'Third' },
      ],
      secToTicks(300),
    )
    expect(check.ok).toBe(false)
    expect(check.problems.some((p) => p.includes('0:00'))).toBe(true)
  })

  it('flags fewer than three chapters', () => {
    const check = validateChapters([{ ticks: 0, label: 'Start' }], secToTicks(300))
    expect(check.ok).toBe(false)
  })

  it('accepts a valid chapter list', () => {
    const check = validateChapters(
      [
        { ticks: 0, label: 'Intro' },
        { ticks: secToTicks(30), label: 'First scene' },
        { ticks: secToTicks(90), label: 'Basement' },
      ],
      secToTicks(300),
    )
    expect(check.ok).toBe(true)
  })

  it('flags chapters under ten seconds apart', () => {
    const check = validateChapters(
      [
        { ticks: 0, label: 'Intro' },
        { ticks: secToTicks(3), label: 'Too soon' },
        { ticks: secToTicks(90), label: 'Later' },
      ],
      secToTicks(300),
    )
    expect(check.problems.some((p) => p.includes('10 seconds'))).toBe(true)
  })

  it('builds chapters from markers with an intro', () => {
    const chapters = chaptersFromMarkers([
      { id: '1', ticks: secToTicks(60), label: 'A', kind: 'chapter', color: '#fff' },
      { id: '2', ticks: secToTicks(120), label: 'B', kind: 'ending', color: '#fff' },
    ])
    expect(chapters[0]).toEqual({ ticks: 0, label: 'Intro' })
    expect(chapters).toHaveLength(3)
  })

  it('formats and parses chapter text', () => {
    const text = chaptersText([
      { ticks: secToTicks(65), label: 'Basement' },
      { ticks: 0, label: 'Intro' },
    ])
    expect(text).toBe('0:00 Intro\n1:05 Basement')
    expect(parseChaptersText(text)).toEqual([
      { ticks: 0, label: 'Intro' },
      { ticks: secToTicks(65), label: 'Basement' },
    ])
  })
})

describe('scoring', () => {
  it('stays inside 0..100', () => {
    const report = scoreSeo({
      title: 'Ao Oni No Commentary',
      description: 'x '.repeat(80),
      tags: ['ao oni', 'horror'],
      chapters: [{ ticks: 0, label: 'Intro' }],
      gameName: 'Ao Oni',
      primaryKeyword: 'ao oni',
      durationTicks: secToTicks(600),
      thumbnailText: 'RUN',
    })
    expect(report.total).toBeGreaterThanOrEqual(0)
    expect(report.total).toBeLessThanOrEqual(100)
    expect(report.checks.length).toBeGreaterThan(5)
  })

  it('scores an empty set lower than a complete one', () => {
    const empty = scoreSeo({
      title: '',
      description: '',
      tags: [],
      chapters: [],
      gameName: '',
      primaryKeyword: '',
      durationTicks: secToTicks(600),
      thumbnailText: '',
    })
    const full = scoreSeo({
      title: 'Ao Oni - Full No Commentary Playthrough',
      description: 'A complete run through Ao Oni with all the quiet parts kept.\n'.repeat(6),
      tags: ['ao oni', 'horror', 'no commentary', 'japanese horror', 'rpg maker'],
      chapters: [
        { ticks: 0, label: 'Intro' },
        { ticks: secToTicks(60), label: 'Mansion' },
        { ticks: secToTicks(180), label: 'Basement' },
      ],
      gameName: 'Ao Oni',
      primaryKeyword: 'ao oni gameplay',
      durationTicks: secToTicks(600),
      thumbnailText: 'AO ONI',
    })
    expect(full.total).toBeGreaterThan(empty.total)
  })
})
