import { useMemo, useState } from 'react'
import { Download, FileText, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, CopyButton, EmptyState, Field, Progress, Select } from '../ui'
import { sequenceDuration } from '../../core/model'
import {
  SEO_TEMPLATES,
  applyTemplate,
  buildUploadPackage,
  chaptersFromMarkers,
  chaptersText,
  descriptionSections,
  keywordGroups,
  scoreSeo,
  tagSuggestions,
  titleSuggestions,
  validateChapters,
  type SeoInput,
} from '../../core/seo'
import { formatChapterStamp, formatDuration, parseChapterStamp, ticksToSec } from '../../core/time'
import type { ChapterDraft } from '../../core/model'
import { parseChaptersText } from '../../core/seo'
import type { Workspace } from '../App'

export default function SeoStudio({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)
  const [seed, setSeed] = useState(0)
  const [tagInput, setTagInput] = useState('')
  const [chapterText, setChapterText] = useState('')

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to build its YouTube metadata.
        </EmptyState>
      </div>
    )
  }

  const seo = project.seo
  const duration = sequenceDuration(project.sequence)
  const meta = (key: string) => project.overrides[key] ?? ''
  const setMeta = (key: string, value: string) =>
    apply('Project detail', (draft) => {
      draft.overrides[key] = value
    })
  const setSeo = (patch: Partial<typeof seo>, label = 'SEO metadata') =>
    apply(label, (draft) => {
      Object.assign(draft.seo, patch)
    })

  const input: SeoInput = {
    gameName: seo.gameName,
    genre: seo.genre,
    developer: seo.developer,
    format: meta('format'),
    route: meta('route'),
    ending: meta('ending'),
    episode: meta('episode'),
    durationSec: ticksToSec(duration),
    notes: seo.notes,
    primaryKeyword: seo.primaryKeyword,
  }

  // seed keeps suggestions refreshable without changing the underlying facts
  const titles = useMemo(() => titleSuggestions(input), [seed, input.gameName, input.genre, input.format, input.route, input.ending, input.episode, input.primaryKeyword])
  const tags = useMemo(() => tagSuggestions(input), [seed, input.gameName, input.genre, input.format, input.developer, input.primaryKeyword])
  const groups = useMemo(() => keywordGroups(input), [input.gameName, input.route, input.genre])
  const toDrafts = (list: { ticks: number; label: string }[]): ChapterDraft[] =>
    list.map((c, i) => ({ id: `ch_${i}_${c.ticks}`, ticks: c.ticks, label: c.label }))
  const chapterList = seo.chapters.length ? seo.chapters : toDrafts(chaptersFromMarkers(project.markers))
  const chapterCheck = validateChapters(chapterList, duration)
  const score = scoreSeo({
    title: seo.title,
    description: seo.description,
    tags: seo.tags,
    chapters: chapterList,
    gameName: seo.gameName,
    primaryKeyword: seo.primaryKeyword,
    durationTicks: duration,
    thumbnailText: project.thumbnail?.layers.filter((l) => l.type === 'text').map((l) => l.text ?? '').join(' ') ?? '',
  })
  const uploadPackage = buildUploadPackage(project, {
    thumbnailName: project.thumbnail ? `${project.thumbnail.name}.jpg` : null,
    exportName: project.exports.find((e) => e.status === 'completed')?.name ?? null,
  })
  const sections = descriptionSections(input, chaptersText(chapterList))

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>YouTube SEO</h2>
          <p>
            Titles, descriptions, tags, chapters and scoring are generated from this project's own facts and markers. No search
            volume, ranking or competition figure is invented — those need real research data this build has no source for.
          </p>
        </div>
        <div className="spacer" />
        <Badge tone={score.total >= 70 ? 'ok' : score.total >= 50 ? 'warn' : 'err'}>{score.total}/100 · {score.grade}</Badge>
        <Button onClick={() => go('export')}>Export Center</Button>
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Source facts</h3>
              <div className="spacer" />
              <span className="tiny muted">Nothing here is invented by the app</span>
            </div>
            <div className="panel-body">
              <div className="grid two">
                <Field label="Game name">
                  <input className="input" value={seo.gameName} onChange={(e) => setSeo({ gameName: e.target.value })} placeholder="e.g. Ao Oni" />
                </Field>
                <Field label="Genre">
                  <input className="input" value={seo.genre} onChange={(e) => setSeo({ genre: e.target.value })} placeholder="Horror / RPG / Visual novel" />
                </Field>
                <Field label="Developer or studio">
                  <input className="input" value={seo.developer} onChange={(e) => setSeo({ developer: e.target.value })} />
                </Field>
                <Field label="Format">
                  <input className="input" value={meta('format')} onChange={(e) => setMeta('format', e.target.value)} placeholder="No commentary / Full playthrough" />
                </Field>
                <Field label="Route">
                  <input className="input" value={meta('route')} onChange={(e) => setMeta('route', e.target.value)} placeholder="e.g. Mika route" />
                </Field>
                <Field label="Ending">
                  <input className="input" value={meta('ending')} onChange={(e) => setMeta('ending', e.target.value)} placeholder="e.g. True ending" />
                </Field>
                <Field label="Episode number">
                  <input className="input" value={meta('episode')} onChange={(e) => setMeta('episode', e.target.value)} />
                </Field>
                <Field label="Primary keyword">
                  <input className="input" value={seo.primaryKeyword} onChange={(e) => setSeo({ primaryKeyword: e.target.value })} />
                </Field>
                <Field label="Category">
                  <Select
                    value={seo.category}
                    options={['Gaming', 'Entertainment', 'People & Blogs', 'Education', 'Howto & Style'].map((c) => ({ value: c, label: c }))}
                    onChange={(v) => setSeo({ category: v })}
                  />
                </Field>
                <Field label="Language">
                  <Select
                    value={seo.language}
                    options={[
                      { value: 'en', label: 'English' },
                      { value: 'fa', label: 'Persian' },
                      { value: 'ja', label: 'Japanese' },
                      { value: 'ar', label: 'Arabic' },
                    ]}
                    onChange={(v) => setSeo({ language: v })}
                  />
                </Field>
                <Field label="Playlist">
                  <input className="input" value={seo.playlist} onChange={(e) => setSeo({ playlist: e.target.value })} />
                </Field>
                <Field label="Visibility">
                  <Select
                    value={seo.visibility}
                    options={[
                      { value: 'public', label: 'Public' },
                      { value: 'unlisted', label: 'Unlisted' },
                      { value: 'private', label: 'Private' },
                    ]}
                    onChange={(v) => setSeo({ visibility: v as 'public' | 'unlisted' | 'private' })}
                  />
                </Field>
              </div>
              <div className="grid two" style={{ marginTop: 10 }}>
                <Field label="Channel notes (used as the channel section)">
                  <textarea className="textarea" rows={2} value={seo.notes} onChange={(e) => setSeo({ notes: e.target.value })} />
                </Field>
                <Field label="Official links you supply">
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder="Store page=https://…"
                    value={seo.links.map((l) => `${l.label}=${l.url}`).join('\n')}
                    onChange={(e) =>
                      setSeo({
                        links: e.target.value
                          .split('\n')
                          .map((line) => line.split('='))
                          .filter((parts) => parts.length >= 2 && parts[1].trim())
                          .map((parts) => ({ label: parts[0].trim(), url: parts.slice(1).join('=').trim() })),
                      })
                    }
                  />
                </Field>
              </div>
              <p className="tiny muted" style={{ marginTop: 8 }}>
                Runtime {formatDuration(duration)} · {project.markers.length} markers · {project.sequence.width}×{project.sequence.height}
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Title generator</h3>
              <div className="spacer" />
              <Button size="sm" onClick={() => setSeed((v) => v + 1)}><RefreshCw size={11} /> Regenerate</Button>
            </div>
            <div className="panel-body stack-8">
              <Field label="Title in use ({seo.title.length} chars)">
                <input className="input" value={seo.title} onChange={(e) => setSeo({ title: e.target.value }, 'SEO title')} />
              </Field>
              {titles.map((t) => (
                <div key={t.id} className="row" style={{ alignItems: 'flex-start', justifyContent: 'space-between', borderTop: '1px solid #221d22', paddingTop: 6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="small">{t.text}</div>
                    <div className="tiny muted">{t.style} · {t.rationale} · {t.text.length} chars</div>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <Button size="sm" onClick={() => setSeo({ title: t.text }, 'Use title')}>Use</Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSeo({ savedTitles: [...seo.savedTitles, { id: `t_${Date.now()}`, text: t.text, style: t.style }] }, 'Save title')}
                    >
                      Save
                    </Button>
                    <CopyButton text={t.text} label="" />
                  </div>
                </div>
              ))}
              {seo.savedTitles.length ? (
                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                  <div className="label">Saved titles</div>
                  {seo.savedTitles.map((t) => (
                    <div key={t.id} className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="tiny truncate" style={{ maxWidth: 380 }}>{t.text}</span>
                      <div className="row" style={{ gap: 4 }}>
                        <Button size="sm" variant="ghost" onClick={() => setSeo({ title: t.text }, 'Use saved title')}>Use</Button>
                        <button
                          className="iconbtn"
                          onClick={() => setSeo({ savedTitles: seo.savedTitles.filter((x) => x.id !== t.id) }, 'Remove saved title')}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Description</h3>
              <div className="spacer" />
              <CopyButton text={seo.description} />
            </div>
            <div className="panel-body stack-8">
              <textarea
                className="textarea mono"
                rows={9}
                value={seo.description}
                onChange={(e) => setSeo({ description: e.target.value }, 'SEO description')}
                placeholder="Use the sections below to build this."
              />
              <div className="label">Sections (insert into the description)</div>
              {sections.map((s) => (
                <div key={s.id} className="row" style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
                  <div style={{ flex: 1 }}>
                    <div className="tiny" style={{ color: 'var(--cream-dim)' }}>{s.heading}</div>
                    <div className="tiny muted" style={{ whiteSpace: 'pre-wrap' }}>{s.body || '(empty — supply the source facts)'}</div>
                  </div>
                  <Button
                    size="sm"
                    disabled={!s.body}
                    onClick={() => setSeo({ description: `${seo.description}${seo.description ? '\n\n' : ''}${s.body}` }, 'Insert description section')}
                  >
                    Insert
                  </Button>
                </div>
              ))}
              <div className="row">
                <Button
                  size="sm"
                  onClick={() =>
                    setSeo(
                      {
                        description: [
                          sections[0].body,
                          '',
                          sections[2].body,
                          seo.links.length ? `\nLinks\n${seo.links.map((l) => `${l.label}: ${l.url}`).join('\n')}` : '',
                          '',
                          'Chapters',
                          chaptersText(chapterList),
                          seo.playlist ? `\nPlaylist: ${seo.playlist}` : '',
                          seo.notes ? `\n${seo.notes}` : '',
                        ].join('\n'),
                      },
                      'Build description',
                    )
                  }
                >
                  <FileText size={11} /> Build full description
                </Button>
                <span className="tiny muted">{seo.description.trim().split(/\s+/).filter(Boolean).length} words</span>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Chapters</h3>
              <div className="spacer" />
              <Button size="sm" onClick={() => setSeo({ chapters: toDrafts(chaptersFromMarkers(project.markers)) }, 'Sync chapters')}>
                <RefreshCw size={11} /> From markers
              </Button>
              <CopyButton text={chaptersText(chapterList)} />
            </div>
            <div className="panel-body stack-8">
              {chapterCheck.problems.length ? (
                <div className="stack-8">
                  {chapterCheck.problems.map((p, i) => (
                    <span key={i} className="tiny" style={{ color: '#c9a227' }}>• {p}</span>
                  ))}
                </div>
              ) : (
                <span className="tiny" style={{ color: 'var(--green)' }}>Valid: first chapter at 0:00, three or more entries, all at least 10 s apart.</span>
              )}
              {chapterList.map((c) => (
                <div key={c.id} className="row" style={{ gap: 6 }}>
                  <input
                    className="input mono"
                    style={{ width: 90 }}
                    value={formatChapterStamp(c.ticks)}
                    onChange={(e) => {
                      const ticks = parseChapterStamp(e.target.value)
                      if (ticks === null) return
                      setSeo({ chapters: chapterList.map((x) => (x.id === c.id ? { ...x, ticks } : x)) }, 'Chapter time')
                    }}
                  />
                  <input
                    className="input"
                    value={c.label}
                    onChange={(e) => setSeo({ chapters: chapterList.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)) }, 'Chapter title')}
                  />
                  <button className="iconbtn" onClick={() => setSeo({ chapters: chapterList.filter((x) => x.id !== c.id) }, 'Remove chapter')}>
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
              <div className="row">
                <Button
                  size="sm"
                  onClick={() =>
                    setSeo(
                      {
                        chapters: [...chapterList, { id: `ch_${Date.now()}`, ticks: useStudio.getState().playhead, label: 'New chapter' }].sort(
                          (a, b) => a.ticks - b.ticks,
                        ),
                      },
                      'Add chapter',
                    )
                  }
                >
                  <Plus size={11} /> Add at playhead
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setChapterText(chaptersText(chapterList))}>
                  Edit as text
                </Button>
              </div>
              {chapterText ? (
                <div className="stack-8">
                  <textarea
                    className="textarea mono"
                    rows={6}
                    value={chapterText}
                    onChange={(e) => setChapterText(e.target.value)}
                  />
                  <Button
                    size="sm"
                    onClick={() => {
                      const parsed = parseChaptersText(chapterText)
                      if (!parsed.length) {
                        notice('warning', 'No timestamp lines found.', 'Use lines like 0:00 Intro.')
                        return
                      }
                      setSeo(
                        { chapters: parsed.map((p, i) => ({ id: `ch_${Date.now()}_${i}`, ticks: p.ticks, label: p.label })) },
                        'Paste chapters',
                      )
                      notice('success', `Imported ${parsed.length} chapters.`)
                    }}
                  >
                    Apply text
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>SEO checklist</h3>
              <div className="spacer" />
              <Badge tone={score.total >= 85 ? 'ok' : score.total >= 70 ? 'info' : 'warn'}>{score.grade}</Badge>
            </div>
            <div className="panel-body stack-8">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="small">{score.total}/100</span>
                <span className="tiny muted">weighted rule score</span>
              </div>
              <Progress value={score.total / 100} />
              {score.checks.map((c) => (
                <div key={c.id} className="check-row">
                  <span className={`dot ${c.score >= 85 ? 'ok' : c.score >= 50 ? 'warn' : 'err'}`} />
                  <div>
                    <div className="small">{c.label}</div>
                    <div className="tiny muted">{c.detail}</div>
                  </div>
                  <span className="tiny mono">{Math.round(c.score)}</span>
                </div>
              ))}
              <p className="tiny muted" style={{ margin: 0 }}>
                This is a transparent checklist, not YouTube's algorithm. It cannot predict views or ranking.
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Tags</h3>
              <div className="spacer" />
              <CopyButton text={seo.tags.join(', ')} label="Copy all" />
            </div>
            <div className="panel-body stack-8">
              <div className="row">
                <input
                  className="input"
                  placeholder="Add a tag and press Enter"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    const value = tagInput.trim()
                    if (!value) return
                    if (seo.tags.some((t) => t.toLowerCase() === value.toLowerCase())) {
                      notice('info', 'That tag is already in the list.')
                      return
                    }
                    setSeo({ tags: [...seo.tags, value] }, 'Add tag')
                    setTagInput('')
                  }}
                />
              </div>
              <div className="row wrap">
                {seo.tags.map((t) => (
                  <span key={t} className="badge">
                    {t}
                    <button className="iconbtn" style={{ width: 14, height: 14 }} onClick={() => setSeo({ tags: seo.tags.filter((x) => x !== t) }, 'Remove tag')}>
                      ×
                    </button>
                  </span>
                ))}
                {seo.tags.length === 0 ? <span className="tiny muted">No tags yet.</span> : null}
              </div>
              <span className="tiny muted">
                {seo.tags.join(',').length} of about 500 characters · {seo.tags.length} tags
              </span>
              <div className="label">Suggestions</div>
              {tags.slice(0, 16).map((t) => (
                <div key={t.tag} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="tiny truncate" style={{ maxWidth: 200 }}>{t.tag}</span>
                  <div className="row" style={{ gap: 4 }}>
                    <span className="tiny muted">{t.reason}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (seo.tags.some((x) => x.toLowerCase() === t.tag.toLowerCase())) return
                        setSeo({ tags: [...seo.tags, t.tag] }, 'Add tag')
                      }}
                    >
                      <Plus size={10} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Keyword ideas</h3>
              <div className="spacer" />
              <Badge tone="warn">ideas, not research</Badge>
            </div>
            <div className="panel-body stack-8">
              {groups.map((g) => (
                <div key={g.intent}>
                  <div className="label">{g.intent}</div>
                  <div className="row wrap" style={{ gap: 4 }}>
                    {g.keywords.map((k) => (
                      <button
                        key={k}
                        className="badge"
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSeo({ keywords: Array.from(new Set([...seo.keywords, k])) }, 'Add keyword')}
                      >
                        {k} <Plus size={9} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="tiny muted" style={{ margin: 0 }}>
                These are pattern-generated phrases. Search volume and competition are deliberately absent; use an external
                research tool if you need measured numbers.
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Templates</h3>
            </div>
            <div className="panel-body stack-8">
              {SEO_TEMPLATES.map((t) => (
                <div key={t.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">{t.name}</span>
                  <Button
                    size="sm"
                    onClick={() => {
                      const filled = applyTemplate(t, input)
                      setSeo(
                        {
                          title: filled.title,
                          description: filled.description,
                          tags: Array.from(new Set([...seo.tags, ...t.tags])),
                          templateId: t.id,
                          category: t.category,
                        },
                        `Apply ${t.name} template`,
                      )
                      notice('success', `${t.name} template applied.`, 'Edit anything the template gets wrong.')
                    }}
                  >
                    Apply
                  </Button>
                </div>
              ))}
              {seo.templateId ? <span className="tiny muted">Active template: {seo.templateId}</span> : null}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Upload package</h3>
              <div className="spacer" />
              <CopyButton text={uploadPackage.text} />
              <Button
                size="sm"
                onClick={() => {
                  const blob = new Blob([uploadPackage.text], { type: 'text/plain' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `${project.name.replace(/[^\w-]+/g, '_')}-metadata.txt`
                  a.click()
                  setTimeout(() => URL.revokeObjectURL(url), 10_000)
                }}
              >
                <Download size={11} /> Text
              </Button>
            </div>
            <div className="panel-body stack-8">
              {uploadPackage.checklist.map((c) => (
                <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">{c.label}</span>
                  <Badge tone={c.done ? 'ok' : 'warn'}>{c.done ? 'ready' : 'missing'}</Badge>
                </div>
              ))}
              <div className="row">
                <Button
                  size="sm"
                  variant={project.overrides.rightsConfirmed === 'true' ? 'primary' : 'default'}
                  onClick={() => setMeta('rightsConfirmed', project.overrides.rightsConfirmed === 'true' ? 'false' : 'true')}
                >
                  {project.overrides.rightsConfirmed === 'true' ? 'Rights confirmed' : 'Confirm I have the rights'}
                </Button>
              </div>
              <p className="tiny muted" style={{ margin: 0 }}>
                This prepares metadata locally. Nothing is uploaded to YouTube and no account is required. The YouTube Data API
                upload flow is not implemented.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

