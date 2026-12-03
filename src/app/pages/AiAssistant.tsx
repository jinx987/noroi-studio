import { useMemo, useRef, useState } from 'react'
import { CircleStop, ScanLine, Sparkles } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Progress, Select } from '../ui'
import { assetById } from '../../core/model'
import * as ops from '../../core/ops'
import { analyseVideo, silenceFromPeaks, type VideoAnalysis } from '../../core/analysis'
import { formatDuration, ticksToSec } from '../../core/time'
import type { Workspace } from '../App'

interface JobState {
  running: boolean
  fraction: number
  message: string
}

export default function AiAssistant({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)
  const [assetId, setAssetId] = useState('')
  const [job, setJob] = useState<JobState>({ running: false, fraction: 0, message: '' })
  const [result, setResult] = useState<VideoAnalysis | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const videoAssets = useMemo(() => project?.assets.filter((a) => a.kind === 'video' && a.status === 'ready') ?? [], [project])
  const selectedAsset = assetId || videoAssets[0]?.id || ''

  const silences = useMemo(() => {
    if (!project) return []
    const entries = project.sequence.tracks
      .flatMap((t) => t.clips)
      .filter((c) => Boolean(c.assetId))
      .map((c) => {
        const asset = assetById(project, c.assetId)
        return asset?.peaks?.length
          ? { asset, clips: [{ start: c.start, duration: c.duration, inPoint: c.inPoint }] }
          : null
      })
      .filter((x): x is { asset: NonNullable<ReturnType<typeof assetById>>; clips: { start: number; duration: number; inPoint: number }[] } => x !== null)
    return silenceFromPeaks(entries)
  }, [project])

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to analyse its footage.
        </EmptyState>
      </div>
    )
  }

  const run = async () => {
    const asset = project.assets.find((a) => a.id === selectedAsset)
    if (!asset) {
      notice('warning', 'Import a video first.')
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    setResult(null)
    setJob({ running: true, fraction: 0, message: 'Preparing' })
    try {
      const analysis = await analyseVideo(asset, {
        signal: controller.signal,
        onProgress: (fraction, message) => setJob({ running: true, fraction, message }),
      })
      setResult(analysis)
      setJob({ running: false, fraction: 1, message: 'Finished' })
      if (analysis.warnings.length) notice('warning', 'Analysis finished with warnings.', analysis.warnings.join(' '))
      else notice('success', `Analysed ${analysis.samples} frames.`, `${analysis.scenes.length} scene cuts, ${analysis.blacks.length} black stretches.`)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setJob({ running: false, fraction: 0, message: 'Cancelled' })
        notice('info', 'Analysis cancelled. Nothing was changed.')
      } else {
        setJob({ running: false, fraction: 0, message: 'Failed' })
        notice('error', 'Analysis failed.', error instanceof Error ? error.message : String(error))
      }
    } finally {
      abortRef.current = null
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>AI Assistant</h2>
          <p>
            The analysis here runs on decoded frames and decoded audio in this tab. It is arithmetic, not a language model: it
            makes no network requests and needs no download. Every suggestion is a marker you can delete.
          </p>
        </div>
        <div className="spacer" />
        <Badge tone="info">Runs locally</Badge>
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Scene & black-frame detection</h3>
              <div className="spacer" />
              <ScanLine size={14} opacity={0.6} />
            </div>
            <div className="panel-body stack-8">
              {videoAssets.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>No decodable video in this project yet.</p>
              ) : (
                <>
                  <Field label="Source">
                    <Select
                      value={selectedAsset}
                      options={videoAssets.map((a) => ({ value: a.id, label: `${a.name}${a.duration ? ` · ${formatDuration(a.duration)}` : ''}` }))}
                      onChange={setAssetId}
                    />
                  </Field>
                  <div className="row">
                    <Button variant="primary" onClick={() => void run()} disabled={job.running}>
                      <Sparkles size={13} /> {job.running ? 'Analysing…' : 'Analyse footage'}
                    </Button>
                    {job.running ? (
                      <Button onClick={() => abortRef.current?.abort()}>
                        <CircleStop size={13} /> Cancel
                      </Button>
                    ) : null}
                  </div>
                  {job.message ? (
                    <div className="stack-8">
                      <Progress value={job.fraction} />
                      <span className="tiny muted">{job.message}</span>
                    </div>
                  ) : null}
                  <p className="tiny muted" style={{ margin: 0 }}>
                    Samples one frame every 0.5 s, compares a 16-bin luma histogram against the previous sample for cuts, and
                    flags stretches below 12/255 luma as black. Long recordings take a while; the job is cancellable.
                  </p>
                </>
              )}
            </div>
          </div>

          {result ? (
            <div className="panel">
              <div className="panel-head">
                <h3>Results</h3>
                <div className="spacer" />
                <Badge>{result.samples} frames</Badge>
              </div>
              <div className="panel-body stack-8">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">Scene cuts</span>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="tiny mono">{result.scenes.length}</span>
                    <Button
                      size="sm"
                      disabled={!result.scenes.length}
                      onClick={() => {
                        const scenes = result.scenes
                        apply('Add scene markers', (draft) => {
                          scenes.forEach((ticks, i) => ops.addMarker(draft, { ticks, label: `Scene ${i + 1}`, kind: 'scene' }))
                        })
                        notice('success', `Added ${scenes.length} scene markers.`)
                      }}
                    >
                      Add as markers
                    </Button>
                  </div>
                </div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">Black stretches</span>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="tiny mono">{result.blacks.length}</span>
                    <Button
                      size="sm"
                      disabled={!result.blacks.length}
                      onClick={() => {
                        const blacks = result.blacks
                        apply('Add black markers', (draft) => {
                          blacks.forEach((b) =>
                            ops.addMarker(draft, {
                              ticks: b.start,
                              label: `Black ${ticksToSec(b.end - b.start).toFixed(1)}s`,
                              kind: 'event',
                              color: '#6f8fae',
                            }),
                          )
                        })
                        notice('success', `Added ${blacks.length} markers.`, 'Loading screens and cut-outs are suggestions only; nothing was removed.')
                      }}
                    >
                      Add as markers
                    </Button>
                  </div>
                </div>
                {result.blacks.length ? (
                  <div style={{ maxHeight: 160, overflow: 'auto' }}>
                    {result.blacks.slice(0, 20).map((b, i) => (
                      <div key={i} className="tiny mono muted">
                        {formatDuration(b.start)} – {formatDuration(b.end)} ({ticksToSec(b.end - b.start).toFixed(1)} s)
                      </div>
                    ))}
                  </div>
                ) : null}
                {result.warnings.map((w, i) => (
                  <p key={i} className="tiny" style={{ color: '#c9a227', margin: 0 }}>{w}</p>
                ))}
              </div>
            </div>
          ) : null}

          <div className="panel">
            <div className="panel-head">
              <h3>Silence detection</h3>
            </div>
            <div className="panel-body stack-8">
              {silences.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No gaps found in the cached audio peaks. Audio peaks are generated at import for decodable audio files.
                </p>
              ) : (
                <>
                  <p className="small" style={{ margin: 0 }}>
                    {silences.length} gaps of 0.8 s or more. Removing them is your decision.
                  </p>
                  <div className="row">
                    <Button
                      size="sm"
                      onClick={() => {
                        apply('Add silence markers', (draft) => {
                          for (const s of silences) ops.addMarker(draft, { ticks: s.start, label: `Silence ${ticksToSec(s.end - s.start).toFixed(1)}s`, kind: 'silence' })
                        })
                        notice('success', 'Silence markers added.')
                      }}
                    >
                      Add as markers
                    </Button>
                    <Button size="sm" onClick={() => go('audio')}>
                      Open Audio Studio
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Local models</h3>
            </div>
            <div className="panel-body stack-8">
              <p className="small" style={{ margin: 0 }}>
                No model is bundled or downloaded by this build. Anything that needs a neural model is listed below with its real
                requirement, not wired to a button that does nothing.
              </p>
              <table className="data">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th>Needs</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Speech transcription</td>
                    <td>Whisper tiny/base via Transformers.js, ~40–150 MB</td>
                    <td><Badge tone="warn">planned</Badge></td>
                  </tr>
                  <tr>
                    <td>Auto reframing</td>
                    <td>Subject detector (ONNX), ~10–25 MB</td>
                    <td><Badge tone="warn">planned</Badge></td>
                  </tr>
                  <tr>
                    <td>Rough-cut suggestions</td>
                    <td>Transcript + scene data</td>
                    <td><Badge tone="warn">planned</Badge></td>
                  </tr>
                  <tr>
                    <td>Scene / silence / black detection</td>
                    <td>Nothing — decoded frames and peaks</td>
                    <td><Badge tone="ok">working</Badge></td>
                  </tr>
                  <tr>
                    <td>Title, description, tag drafting</td>
                    <td>Nothing — rules over project data</td>
                    <td><Badge tone="ok">working</Badge></td>
                  </tr>
                </tbody>
              </table>
              <p className="tiny muted" style={{ margin: 0 }}>
                The engine is split so a provider can be added: analysis lives in <span className="mono">src/core/analysis.ts</span>
                {' '}and returns plain data, which the UI turns into markers. A model-backed provider would implement the same
                shape and could run on WebGPU with a WASM fallback.
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Privacy</h3>
            </div>
            <div className="panel-body stack-8 tiny muted">
              <p style={{ margin: 0 }}>No footage, audio, frame or transcript leaves this browser tab in any code path in this build.</p>
              <p style={{ margin: 0 }}>
                The only network requests the app makes are for its own static assets. Project files are local IndexedDB
                documents; media is local OPFS/IndexedDB blobs.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
