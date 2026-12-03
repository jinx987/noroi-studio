/**
 * YouTube SEO, computed locally from the project itself. Everything here is
 * rule-based text assembly and scoring. It never invents links, credits,
 * developer facts or search-volume numbers, and it never claims to model
 * YouTube's ranking algorithm.
 */
import type { Marker, Project } from './model'
import { sequenceDuration } from './model'
import { formatChapterStamp, parseChapterStamp, TIMESCALE } from './time'

export interface SeoInput {
  gameName: string
  genre: string
  developer: string
  format: string
  route: string
  ending: string
  episode: string
  durationSec: number
  notes: string
  primaryKeyword: string
}

export interface TitleSuggestion {
  id: string
  style: string
  text: string
  rationale: string
}

export const TITLE_STYLES = [
  'Search-focused',
  'Curiosity',
  'Story',
  'Horror',
  'Gameplay',
  'Descriptive',
] as const

const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

function trimmed(s: string): string {
  return s.trim().replace(/\s+/g, ' ')
}

export function titleSuggestions(input: SeoInput): TitleSuggestion[] {
  const game = trimmed(input.gameName) || 'The Game'
  const genre = trimmed(input.genre)
  const format = trimmed(input.format) || 'Gameplay'
  const route = trimmed(input.route)
  const ending = trimmed(input.ending)
  const ep = trimmed(input.episode)
  const epText = ep ? ` - Episode ${ep}` : ''
  const routeText = route ? ` - ${cap(route)} Route` : ''
  const endingText = ending ? ` - ${cap(ending)} Ending` : ''
  const out: TitleSuggestion[] = []

  const push = (style: string, text: string, rationale: string) => {
    const clean = trimmed(text)
    if (clean.length > 100) return
    if (out.some((t) => t.text.toLowerCase() === clean.toLowerCase())) return
    out.push({ id: `${style}-${out.length}`, style, text: clean, rationale })
  }

  push(
    'Search-focused',
    `${game} ${format}${epText}${routeText} - Full Walkthrough`,
    'Leads with the game name, the most likely search term.',
  )
  push(
    'Search-focused',
    `${game}${endingText} [${format}${episodeSuffix(ep)}]`,
    'Puts the ending in brackets where searchers look for it.',
  )
  push(
    'Descriptive',
    `${game}: ${format}${routeText}${epText}`,
    'Reads as a plain description; no promise the video does not keep.',
  )
  push(
    'Gameplay',
    `${format}${epText} - ${game}${routeText}`,
    'Front-loads the format for viewers already browsing gameplay.',
  )
  push(
    'Story',
    `What Happens In ${game}${endingText}${epText}`,
    'Frames the video as a story rather than a session.',
  )
  push(
    'Horror',
    `${game} - First Time Through${routeText}${epText}`,
    'Horror viewers respond to a first reaction; only use it if it is true.',
  )
  push(
    'Horror',
    `${game}${endingText} - I Was Not Ready${epText}`,
    'A personal reaction; keep it only if the footage supports it.',
  )
  push(
    'Curiosity',
    `${game}: ${route ? cap(route) + ' Route' : 'The Part Nobody Talks About'}${epText}`,
    'Names a specific route instead of an empty tease.',
  )
  push(
    'Story',
    `${format}${routeText} - ${game} ${genre ? genre + ' ' : ''}Full Playthrough${episodeSuffix(ep)}`,
    'Genre word helps category-level discovery.',
  )
  if (input.primaryKeyword) {
    push(
      'Search-focused',
      `${cap(input.primaryKeyword)} - ${game}${epText}`,
      'Uses your own primary keyword explicitly.',
    )
  }
  return out
}

function episodeSuffix(ep: string): string {
  return ep ? ` E${ep}` : ''
}

export interface DescriptionSection {
  id: string
  heading: string
  body: string
  locked: boolean
}

export function descriptionSections(input: SeoInput, chapters: string): DescriptionSection[] {
  const game = trimmed(input.gameName)
  const genre = trimmed(input.genre)
  const dev = trimmed(input.developer)
  const format = trimmed(input.format) || 'gameplay'
  const route = trimmed(input.route)
  const ending = trimmed(input.ending)
  const opening = game
    ? `${cap(format)} of ${game}${route ? ` on the ${route} route` : ''}${ending ? `, reaching the ${ending} ending` : ''}.`
    : "Full gameplay, edited with chapter markers so you can jump to the part you need."
  const synopsis = game && (genre || dev)
    ? [game, genre ? `a ${genre} game` : '', dev ? `by ${dev}` : ''].filter(Boolean).join(', ') + '.'
    : ''
  const details = [
    game ? `Game: ${game}` : '',
    genre ? `Genre: ${genre}` : '',
    route ? `Route: ${cap(route)}` : '',
    ending ? `Ending: ${cap(ending)}` : '',
    input.durationSec > 0 ? `Runtime: ${formatRuntime(input.durationSec)}` : '',
  ].filter(Boolean).join('\n')
  return [
    { id: 'opening', heading: 'Opening', body: opening, locked: true },
    { id: 'synopsis', heading: 'Game synopsis', body: synopsis || 'Add the game and genre in the SEO panel to fill this in.', locked: false },
    { id: 'details', heading: 'Gameplay details', body: details, locked: true },
    { id: 'links', heading: 'Official links', body: '', locked: false },
    { id: 'chapters', heading: 'Chapters', body: chapters, locked: true },
    { id: 'playlist', heading: 'Playlist', body: '', locked: false },
    { id: 'channel', heading: 'Channel', body: input.notes, locked: false },
    { id: 'credits', heading: 'Credits & disclaimers', body: '', locked: false },
  ]
}

function formatRuntime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`
}

export interface ChapterCheck {
  ok: boolean
  problems: string[]
  chapters: { ticks: number; label: string; stamp: string }[]
}

export function validateChapters(
  chapters: { ticks: number; label: string }[],
  durationTicks: number,
): ChapterCheck {
  const problems: string[] = []
  const sorted = [...chapters].sort((a, b) => a.ticks - b.ticks)
  const normalised = sorted.map((c) => ({
    ticks: c.ticks,
    label: c.label.trim(),
    stamp: formatChapterStamp(c.ticks),
  }))
  if (normalised.length === 0) problems.push('No chapters yet.')
  if (normalised.length > 0 && normalised[0].ticks > 0) {
    problems.push('YouTube needs the first chapter at 0:00 to list chapters.')
  }
  if (normalised.length > 0 && normalised.length < 3) {
    problems.push('YouTube only shows chapters with at least three entries.')
  }
  for (let i = 0; i < normalised.length; i++) {
    if (!normalised[i].label) problems.push(`Chapter ${i + 1} has no title.`)
    if (normalised[i].label.length < 3) problems.push(`Chapter ${i + 1} title is very short.`)
    if (i === 0) continue
    const gap = normalised[i].ticks - normalised[i - 1].ticks
    if (gap < 10 * TIMESCALE) problems.push(`“${normalised[i].label}” is under 10 seconds after the previous chapter.`)
  }
  if (durationTicks > 0 && normalised.some((c) => c.ticks >= durationTicks)) {
    problems.push('A chapter starts after the end of the video.')
  }
  return { ok: problems.length === 0, problems, chapters: normalised }
}

export function chaptersFromMarkers(markers: Marker[]): { ticks: number; label: string }[] {
  const usable = markers.filter((m) =>
    ['chapter', 'scene', 'route', 'ending', 'event'].includes(m.kind),
  )
  const chapters = usable.map((m) => ({ ticks: m.ticks, label: m.label }))
  if (!chapters.some((c) => c.ticks === 0)) chapters.unshift({ ticks: 0, label: 'Intro' })
  return chapters.sort((a, b) => a.ticks - b.ticks)
}

export function chaptersText(chapters: { ticks: number; label: string }[]): string {
  return [...chapters]
    .sort((a, b) => a.ticks - b.ticks)
    .map((c) => `${formatChapterStamp(c.ticks)} ${c.label.trim()}`)
    .join('\n')
}

export function parseChaptersText(text: string): { ticks: number; label: string }[] {
  const out: { ticks: number; label: string }[] = []
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^(\d+(?::\d{1,2}){1,2})\s+(.+)$/)
    if (!match) continue
    const ticks = parseChapterStamp(match[1])
    if (ticks === null) continue
    out.push({ ticks, label: match[2].trim() })
  }
  return out.sort((a, b) => a.ticks - b.ticks)
}

export interface TagSuggestion {
  tag: string
  reason: string
  length: number
}

export function tagSuggestions(input: SeoInput, limit = 30): TagSuggestion[] {
  const game = trimmed(input.gameName)
  const genre = trimmed(input.genre)
  const format = trimmed(input.format) || 'gameplay'
  const dev = trimmed(input.developer)
  const route = trimmed(input.route)
  const ending = trimmed(input.ending)
  const seen = new Set<string>()
  const out: TagSuggestion[] = []
  const add = (tag: string, reason: string) => {
    const clean = trimmed(tag)
    if (!clean || clean.length > 60) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push({ tag: clean, reason, length: clean.length })
  }
  add(game, 'Game name')
  add(`${game} gameplay`, 'Game + format')
  add(`${game} ${format}`, 'Game + format')
  add(game.toLowerCase(), 'Game name, lower case')
  add(genre, 'Genre')
  add(`${genre} game`, 'Genre phrase')
  add(dev, 'Developer or studio')
  add(`${game} ${route} route`, 'Route')
  add(`${game} ${ending} ending`, 'Ending')
  add(`${game} full playthrough`, 'Long-form intent')
  add(`${game} walkthrough`, 'Search intent')
  add(`${game} no commentary`, 'Format, only if true')
  add(`no commentary ${genre}`, 'Format + genre, only if true')
  add(`${game} ending explained`, 'Discussion intent')
  add(`${game} review`, 'Review intent')
  add(`${game} blind playthrough`, 'First playthrough intent')
  add(input.primaryKeyword, 'Your primary keyword')
  for (const kw of input.notes.split(/[,\n]/).map((s) => s.trim()).filter(Boolean)) {
    add(kw, 'From your notes')
  }
  return out.slice(0, limit)
}

export interface KeywordGroup {
  intent: 'Informational' | 'Navigational' | 'Transactional' | 'Entertainment'
  keywords: string[]
}

export function keywordGroups(input: SeoInput): KeywordGroup[] {
  const game = trimmed(input.gameName) || 'game'
  const genre = trimmed(input.genre)
  const route = trimmed(input.route)
  return [
    {
      intent: 'Navigational',
      keywords: [game, `${game} gameplay`, `${game} walkthrough`, `${game} full game`],
    },
    {
      intent: 'Informational',
      keywords: [
        `${game} endings`,
        `${game} ${route} route`,
        `${game} explained`,
        genre ? `${game} ${genre}` : `${game} guide`,
        `${game} secrets`,
      ],
    },
    {
      intent: 'Entertainment',
      keywords: [
        `${game} first playthrough`,
        `${game} reaction`,
        `${game} moments`,
        `${game} horror moments`,
      ],
    },
    {
      intent: 'Transactional',
      keywords: [`${game} download`, `${game} steam`, `${game} price`],
    },
  ]
}

export interface SeoCheck {
  id: string
  label: string
  weight: number
  score: number
  detail: string
}

export interface SeoReport {
  total: number
  grade: string
  checks: SeoCheck[]
  fixes: string[]
}

export interface ScoreInput {
  title: string
  description: string
  tags: string[]
  chapters: { ticks: number; label: string }[]
  gameName: string
  primaryKeyword: string
  durationTicks: number
  thumbnailText: string
}

export function scoreSeo(input: ScoreInput): SeoReport {
  const checks: SeoCheck[] = []
  const title = input.title.trim()
  const desc = input.description
  const game = input.gameName.trim().toLowerCase()

  checks.push({
    id: 'title-length',
    label: 'Title length',
    weight: 15,
    score: title.length === 0 ? 0 : title.length <= 70 ? (title.length < 25 ? 70 : 100) : 55,
    detail:
      title.length === 0
        ? 'No title yet.'
        : `${title.length} characters. Up to about 70 shows in full on most surfaces.`,
  })
  checks.push({
    id: 'title-game',
    label: 'Game name in title',
    weight: 15,
    score: game && title.toLowerCase().includes(game) ? 100 : game ? 30 : 50,
    detail: game
      ? title.toLowerCase().includes(game)
        ? 'The subject is named in the title.'
        : 'The title does not contain the game name; searches for it will not match well.'
      : 'Set the game name in the SEO panel so this can be checked.',
  })
  const descWords = desc.trim().split(/\s+/).filter(Boolean).length
  checks.push({
    id: 'desc-length',
    label: 'Description completeness',
    weight: 15,
    score: descWords === 0 ? 0 : descWords < 60 ? 45 : descWords < 150 ? 80 : 100,
    detail: descWords === 0 ? 'The description is empty.' : `${descWords} words.`,
  })
  checks.push({
    id: 'desc-first-line',
    label: 'First description line',
    weight: 10,
    score: desc.trim().length > 0 && desc.trim().split('\n')[0].length > 20 ? 100 : desc.trim() ? 55 : 0,
    detail: 'The first line is the part shown above “Show more”.',
  })
  checks.push({
    id: 'tags',
    label: 'Tags',
    weight: 10,
    score: input.tags.length === 0 ? 0 : input.tags.length < 5 ? 50 : input.tags.length <= 30 ? 100 : 75,
    detail: `${input.tags.length} tags. YouTube accepts about 500 characters in total.`,
  })
  const tagChars = input.tags.join(',').length
  checks.push({
    id: 'tag-chars',
    label: 'Tag character budget',
    weight: 5,
    score: tagChars <= 450 ? 100 : tagChars <= 500 ? 60 : 20,
    detail: `${tagChars} of roughly 500 characters used.`,
  })
  const chapterCheck = validateChapters(input.chapters, input.durationTicks)
  checks.push({
    id: 'chapters',
    label: 'Chapter formatting',
    weight: 15,
    score: input.chapters.length === 0 ? 0 : chapterCheck.ok ? 100 : 45,
    detail: chapterCheck.ok
      ? `${input.chapters.length} chapters, first at 0:00.`
      : chapterCheck.problems.slice(0, 2).join(' '),
  })
  checks.push({
    id: 'keyword',
    label: 'Primary keyword presence',
    weight: 10,
    score: !input.primaryKeyword
      ? 40
      : title.toLowerCase().includes(input.primaryKeyword.toLowerCase()) ||
        desc.toLowerCase().includes(input.primaryKeyword.toLowerCase())
        ? 100
        : 25,
    detail: input.primaryKeyword
      ? 'Checked in the title and the description.'
      : 'No primary keyword set.',
  })
  checks.push({
    id: 'thumb-text',
    label: 'Thumbnail text',
    weight: 5,
    score:
      input.thumbnailText.trim().length === 0
        ? 40
        : input.thumbnailText.trim().split(/\s+/).length <= 5
          ? 100
          : 55,
    detail: input.thumbnailText
      ? `${input.thumbnailText.trim().split(/\s+/).length} words on the thumbnail.`
      : 'No text layers on the thumbnail.',
  })

  const totalWeight = checks.reduce((n, c) => n + c.weight, 0)
  const total = Math.round(checks.reduce((n, c) => n + (c.score * c.weight) / totalWeight, 0))
  const grade = total >= 85 ? 'Excellent' : total >= 70 ? 'Good' : total >= 50 ? 'Needs work' : 'Incomplete'
  const fixes = checks.filter((c) => c.score < 70).map((c) => c.detail)
  return { total, grade, checks, fixes }
}

export interface UploadPackage {
  title: string
  description: string
  tags: string[]
  chapters: string
  category: string
  language: string
  visibility: string
  thumbnail: string
  video: string
  checklist: { id: string; label: string; done: boolean }[]
  text: string
}

export function buildUploadPackage(
  project: Project,
  extras: { thumbnailName: string | null; exportName: string | null },
): UploadPackage {
  const title = project.seo.title || project.name
  const chapters = chaptersText(
    project.seo.chapters.length ? project.seo.chapters : chaptersFromMarkers(project.markers),
  )
  const description = project.seo.description || ''
  const tags = project.seo.tags
  const checklist = [
    { id: 'title', label: 'Title set', done: Boolean(project.seo.title.trim()) },
    { id: 'desc', label: 'Description written', done: description.trim().length > 60 },
    { id: 'tags', label: 'At least five tags', done: tags.length >= 5 },
    {
      id: 'chapters',
      label: 'Chapters valid',
      done: validateChapters(project.seo.chapters, sequenceDuration(project.sequence)).ok,
    },
    { id: 'thumb', label: 'Thumbnail prepared', done: Boolean(extras.thumbnailName) },
    { id: 'export', label: 'Video exported', done: Boolean(extras.exportName) },
    {
      id: 'rights',
      label: 'Rights confirmed',
      done: project.overrides.rightsConfirmed === 'true',
    },
  ]
  const text = [
    `TITLE`,
    title,
    '',
    `DESCRIPTION`,
    description,
    chapters ? `\n${chapters}` : '',
    '',
    `TAGS`,
    tags.join(', '),
    '',
    `CATEGORY`,
    project.seo.category,
    `LANGUAGE`,
    project.seo.language,
    `VISIBILITY`,
    project.seo.visibility,
    `MADE FOR KIDS`,
    project.seo.madeForKids ? 'Yes' : 'No',
    '',
    `THUMBNAIL`,
    extras.thumbnailName ?? '(not prepared)',
    `VIDEO`,
    extras.exportName ?? '(not exported)',
  ].join('\n')
  return {
    title,
    description,
    tags,
    chapters,
    category: project.seo.category,
    language: project.seo.language,
    visibility: project.seo.visibility,
    thumbnail: extras.thumbnailName ?? '',
    video: extras.exportName ?? '',
    checklist,
    text,
  }
}

export interface SeoTemplate {
  id: string
  name: string
  titlePattern: string
  descriptionSkeleton: string
  tags: string[]
  category: string
  branding: string
}

export const SEO_TEMPLATES: SeoTemplate[] = [
  {
    id: 'horror-gameplay',
    name: 'Horror gameplay',
    titlePattern: '{game} - {route} Route Gameplay E{episode}',
    descriptionSkeleton:
      'A full run through {game}, {route} route, no cuts to the story.\n\nGame: {game}\nGenre: Horror\n\nChapters are in the timeline markers.',
    tags: ['horror gameplay', 'horror game', 'no commentary'],
    category: 'Gaming',
    branding: 'Horror channel',
  },
  {
    id: 'japanese-horror',
    name: 'Japanese horror',
    titlePattern: '{game} - Japanese Horror Full Playthrough',
    descriptionSkeleton: 'Japanese horror playthrough of {game}. Original audio, chaptered for navigation.',
    tags: ['japanese horror', 'j-horror', 'horror game'],
    category: 'Gaming',
    branding: 'Horror channel',
  },
  {
    id: 'visual-novel',
    name: 'Visual novel',
    titlePattern: '{game} - {route} Route (Full)',
    descriptionSkeleton: '{game} on the {route} route, all dialogue preserved.\n\nChapters below.',
    tags: ['visual novel', 'vn gameplay', 'visual novel gameplay'],
    category: 'Gaming',
    branding: 'VN channel',
  },
  {
    id: 'no-commentary',
    name: 'No commentary',
    titlePattern: '{game} - No Commentary Gameplay ({route})',
    descriptionSkeleton: '{game}, no commentary, clean audio.\n\nRuntime is in the description details.',
    tags: ['no commentary', 'no commentary gameplay', 'gameplay'],
    category: 'Gaming',
    branding: 'No commentary',
  },
  {
    id: 'multiple-endings',
    name: 'Multiple endings',
    titlePattern: '{game} - All Endings ({ending})',
    descriptionSkeleton: 'Every ending of {game}, in order, with the route named for each.',
    tags: ['all endings', 'endings explained', 'game endings'],
    category: 'Gaming',
    branding: 'Endings channel',
  },
  {
    id: 'shorts',
    name: 'Shorts',
    titlePattern: '{game} - {ending} #shorts',
    descriptionSkeleton: 'A short clip from {game}. Full video on the channel.',
    tags: ['shorts', 'gaming shorts'],
    category: 'Gaming',
    branding: 'Shorts',
  },
]

export function applyTemplate(template: SeoTemplate, input: SeoInput): { title: string; description: string } {
  const fill = (text: string): string =>
    text
      .replace(/\{game\}/g, input.gameName || '')
      .replace(/\{route\}/g, input.route || '')
      .replace(/\{ending\}/g, input.ending || '')
      .replace(/\{episode\}/g, input.episode || '')
      .replace(/\{genre\}/g, input.genre || '')
      .replace(/\{developer\}/g, input.developer || '')
  return { title: fill(template.titlePattern), description: fill(template.descriptionSkeleton) }
}

export function keywordPrompt(input: SeoInput): string {
  return [
    input.gameName ? `Game: ${input.gameName}` : '',
    input.genre ? `Genre: ${input.genre}` : '',
    input.format ? `Format: ${input.format}` : '',
    input.route ? `Route: ${input.route}` : '',
    input.ending ? `Ending: ${input.ending}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
