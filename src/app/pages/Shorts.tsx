import { useMemo, useState } from 'react'
import { Film, Plus, Smartphone } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, useBlobUrl } from '../ui'
import { sequenceDuration } from '../../core/model'
import { createShortFromProject, SHORT_TEMPLATES } from '../../core/shorts'
import { formatDuration, ticksToSec, secToTicks } from '../../core/time'
import type { Workspace } from '../App'

export default function Shorts({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const projects = useStudio((s) => s.projects)
  const playhead = useStudio((s) => s.playhead)
  const addProject = useStudio((s) => s.addProject)
  const openProject = useStudio((s) => s.openProject)
  const notice = useStudio((s) => s.notice)

  const duration = project ? sequenceDuration(project.sequence) : 0
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(0)
  const [fill, setFill] = useState(true)
  const [templates, setTemplates] = useState<string[]>([])
  const [name, setName] = useState('')

  const effectiveEnd = end > 0 ? end : duration
  const clampedStart = Math.min(start, Math.max(0, effectiveEnd - secToTicks(1)))
  const shorts = useMemo(() => projects.filter((p) => p.shortOf), [projects])

  const create = async () => {
    if (!project) return
    if (effectiveEnd - clampedStart < secToTicks(1)) {
      notice('warning', 'Select at least one second of footage.')
      return
    }
    const names = projects.map((p) => p.name)
    const short = createShortFromProject(
      project,
      {
        start: clampedStart,
        end: effectiveEnd,
        fill,
        name: name.trim() || undefined,
      },
      names,
    )
    for (const template of SHORT_TEMPLATES) {
      if (templates.includes(template.id)) template.apply(short)
    }
    await addProject(short)
    notice('success', `Created “${short.name}”.`, 'The original project was not modified.')
    go('editor')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Shorts Studio</h2>
          <p>
            Cut a range out of the open project into an independent 9:16 sequence. The clip data is copied, so the source
            timeline stays exactly as it was.
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={() => go('editor')}>
          <Film size={14} /> Back to editor
        </Button>
      </div>

      {!project ? (
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a long-form project to derive a Short from it.
        </EmptyState>
      ) : (
        <div className="split-2">
          <div className="panel">
            <div className="panel-head">
              <h3>Range from “{project.name}”</h3>
              <div className="spacer" />
              <Badge>{formatDuration(duration)} total</Badge>
            </div>
            <div className="panel-body stack-12">
              <div className="grid two">
                <Field label="Start (seconds)">
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={ticksToSec(duration)}
                    step={0.1}
                    value={ticksToSec(clampedStart)}
                    onChange={(e) => setStart(secToTicks(Math.max(0, Number(e.target.value))))}
                  />
                </Field>
                <Field label="End (seconds)">
                  <input
                    className="input"
                    type="number"
                    min={ticksToSec(clampedStart) + 1}
                    max={ticksToSec(duration)}
                    step={0.1}
                    value={ticksToSec(effectiveEnd)}
                    onChange={(e) => setEnd(secToTicks(Math.max(0, Number(e.target.value))))}
                  />
                </Field>
              </div>

              <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                  <span className="tiny muted">Range</span>
                  <span className="tiny mono">
                    {formatDuration(clampedStart)} → {formatDuration(effectiveEnd)} ({formatDuration(effectiveEnd - clampedStart)})
                  </span>
                </div>
                <div className="track-preview" style={{ height: 34, background: '#161216', borderRadius: 4, position: 'relative', overflow: 'hidden' }}>
                  <div
                    style={{
                      position: 'absolute',
                      left: `${duration ? (clampedStart / duration) * 100 : 0}%`,
                      width: `${duration ? Math.max(0.5, ((effectiveEnd - clampedStart) / duration) * 100) : 100}%`,
                      top: 0,
                      bottom: 0,
                      background: 'rgba(194,90,104,0.28)',
                      borderLeft: '1px solid var(--red)',
                      borderRight: '1px solid var(--red)',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      left: `${duration ? (playhead / duration) * 100 : 0}%`,
                      top: 0,
                      bottom: 0,
                      width: 1,
                      background: '#e0818c',
                    }}
                  />
                </div>
                <div className="row" style={{ marginTop: 8, gap: 6 }}>
                  <Button size="sm" onClick={() => setStart(playhead)}>Set start at playhead</Button>
                  <Button size="sm" onClick={() => setEnd(playhead)}>Set end at playhead</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setStart(Math.max(0, playhead - secToTicks(30)))
                      setEnd(Math.min(duration, playhead + secToTicks(30)))
                    }}
                  >
                    ±30 s around playhead
                  </Button>
                </div>
              </div>

              <Field label="Short name (optional)">
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${project.name} · Short`} />
              </Field>

              <div className="row wrap" style={{ gap: 10 }}>
                <Button variant={fill ? 'primary' : 'default'} onClick={() => setFill((v) => !v)}>
                  {fill ? 'Fill 9:16 (scaled up)' : 'Fit (letterboxed)'}
                </Button>
                {SHORT_TEMPLATES.map((t) => (
                  <Button
                    key={t.id}
                    variant={templates.includes(t.id) ? 'primary' : 'default'}
                    onClick={() => setTemplates((list) => (list.includes(t.id) ? list.filter((x) => x !== t.id) : [...list, t.id]))}
                    title={t.description}
                  >
                    {t.name}
                  </Button>
                ))}
              </div>

              <div className="row">
                <Button variant="primary" onClick={() => void create()}>
                  <Plus size={14} /> Create Short project
                </Button>
                <span className="tiny muted">Exports at 1080×1920 from the Shorts preset in Export Center.</span>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Short projects</h3>
            </div>
            <div>
              {shorts.length === 0 ? (
                <div className="panel-body">
                  <p className="small muted" style={{ margin: 0 }}>No shorts derived yet.</p>
                </div>
              ) : (
                shorts.map((s) => (
                  <ShortRow key={s.id} id={s.id} name={s.name} duration={s.duration} thumbnailKey={s.thumbnailKey} onOpen={() => void openProject(s.id).then(() => go('editor'))} />
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h3>Reframing tools</h3>
        </div>
        <div className="panel-body stack-8 small">
          <p style={{ margin: 0 }}>
            <Smartphone size={13} style={{ verticalAlign: '-2px' }} /> Manual reframing is fully available: open the short and use
            Transform → Position/Scale and Crop on each clip, or keyframe Position X to pan between speakers. The clip transform
            is non-destructive and renders identically in the export.
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Planned, not built: automatic subject tracking and automatic reframing (needs a local detection model), and animated
            caption styles beyond the four subtitle presets in the SEO/timeline subtitle importer. Nothing here pretends to do
            those jobs; the manual controls are the working path.
          </p>
        </div>
      </div>
    </div>
  )
}

function ShortRow({
  id,
  name,
  duration,
  thumbnailKey,
  onOpen,
}: {
  id: string
  name: string
  duration: number
  thumbnailKey: string | null
  onOpen: () => void
}) {
  const url = useBlobUrl(thumbnailKey)
  return (
    <div className="list-row" style={{ cursor: 'pointer' }} onClick={onOpen}>
      <div className="thumb" style={{ width: 34, height: 60, flex: 'none' }}>
        {url ? <img src={url} alt="" /> : <Smartphone size={14} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="small truncate">{name}</div>
        <div className="tiny muted">{formatDuration(duration)} · 9:16</div>
      </div>
      <Badge tone="info">short</Badge>
      <span className="tiny muted mono">{id.slice(-4)}</span>
    </div>
  )
}

