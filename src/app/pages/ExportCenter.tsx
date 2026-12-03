import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleStop, Download, Play, Upload } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Progress, Select } from '../ui'
import { sequenceDuration } from '../../core/model'
import {
  EXPORT_PRESETS,
  detectCapabilities,
  downloadBlob,
  estimateBitrateBytes,
  exportProject,
  storeExport,
  type Capabilities,
} from '../../core/export'
import { buildUploadPackage } from '../../core/seo'
import { formatDuration, secToTicks, ticksToSec } from '../../core/time'
import { blobUrl } from '../../core/storage'
import type { Workspace } from '../App'

export default function ExportCenter({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)
  const [presetId, setPresetId] = useState('yt1080')
  const [width, setWidth] = useState(1920)
  const [height, setHeight] = useState(1080)
  const [fps, setFps] = useState(30)
  const [videoBitrate, setVideoBitrate] = useState(12_000_000)
  const [audioBitrate, setAudioBitrate] = useState(192_000)
  const [container, setContainer] = useState<'mp4' | 'webm'>('mp4')
  const [startSec, setStartSec] = useState(0)
  const [endSec, setEndSec] = useState(0)
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [job, setJob] = useState<{ running: boolean; fraction: number; message: string; phase: string }>({
    running: false,
    fraction: 0,
    message: '',
    phase: '',
  })
  const [warnings, setWarnings] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const total = project ? sequenceDuration(project.sequence) : 0

  useEffect(() => {
    void detectCapabilities().then(setCaps)
  }, [])

  useEffect(() => {
    if (!project) return
    setWidth(project.sequence.width)
    setHeight(project.sequence.height)
    setFps(project.sequence.fps)
    setEndSec(Math.round(ticksToSec(sequenceDuration(project.sequence))))
    const preset = EXPORT_PRESETS.find((p) => p.width === project.sequence.width && p.height === project.sequence.height)
    if (preset) {
      setPresetId(preset.id)
      setVideoBitrate(preset.videoBitrate)
      setAudioBitrate(preset.audioBitrate)
      setContainer(preset.container)
    }
  }, [project?.id, project])

  const range = useMemo(() => {
    const start = secToTicks(Math.max(0, startSec))
    const end = secToTicks(Math.max(startSec + 0.5, endSec || ticksToSec(total)))
    return { start, end }
  }, [startSec, endSec, total])

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to export it.
        </EmptyState>
      </div>
    )
  }

  const applyPreset = (id: string) => {
    const preset = EXPORT_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setPresetId(id)
    setWidth(preset.width)
    setHeight(preset.height)
    setFps(preset.fps)
    setVideoBitrate(preset.videoBitrate)
    setAudioBitrate(preset.audioBitrate)
    setContainer(preset.container)
  }

  const estimatedBytes = estimateBitrateBytes(videoBitrate, audioBitrate) * ticksToSec(range.end - range.start)

  const start = async () => {
    if (!project) return
    if (range.end <= range.start) {
      notice('warning', 'The export range is empty.')
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    setWarnings([])
    setJob({ running: true, fraction: 0, message: 'Starting', phase: 'prepare' })
    const recordId = `exp_${Date.now()}`
    try {
      const result = await exportProject(project, {
        width,
        height,
        fps,
        container,
        videoBitrate,
        audioBitrate,
        preset: presetId,
        startTicks: range.start,
        endTicks: range.end,
        signal: controller.signal,
        onProgress: ({ phase, fraction, message }) => setJob({ running: true, fraction, message, phase }),
      })
      setJob({ running: true, fraction: 1, message: 'Storing the file locally', phase: 'store' })
      const blobKey = await storeExport(recordId, result.blob)
      const name = `${project.name.replace(/[^\w-]+/g, '_')}-${presetId}.${result.container}`
      apply('Record export', (draft) => {
        draft.exports.unshift({
          id: recordId,
          name,
          at: Date.now(),
          preset: presetId,
          container: result.container,
          width,
          height,
          fps,
          duration: Math.round(result.duration * 90_000),
          size: result.size,
          status: 'completed',
          error: null,
          blobKey,
          notes: result.warnings,
        })
      })
      downloadBlob(result.blob, name)
      setWarnings(result.warnings)
      setJob({ running: false, fraction: 1, message: 'Completed and verified', phase: 'done' })
      notice('success', `Export finished: ${(result.size / 1024 / 1024).toFixed(1)} MB.`, result.warnings.length ? result.warnings.join(' ') : 'The file reopened as playable media.')
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError'
      const message = aborted ? 'Cancelled' : err instanceof Error ? err.message : String(err)
      apply('Record export', (draft) => {
        draft.exports.unshift({
          id: recordId,
          name: `${project.name}-${presetId}`,
          at: Date.now(),
          preset: presetId,
          container,
          width,
          height,
          fps,
          duration: range.end - range.start,
          size: 0,
          status: aborted ? 'cancelled' : 'failed',
          error: message,
          blobKey: null,
          notes: [],
        })
      })
      setJob({ running: false, fraction: 0, message, phase: aborted ? 'cancelled' : 'failed' })
      if (!aborted) setError(message)
      notice(aborted ? 'info' : 'error', aborted ? 'Export cancelled; no file was written.' : 'Export failed.', message)
    } finally {
      abortRef.current = null
    }
  }

  const pkg = buildUploadPackage(project, {
    thumbnailName: project.thumbnail ? `${project.thumbnail.name}.jpg` : null,
    exportName: project.exports.find((e) => e.status === 'completed')?.name ?? null,
  })

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Export Center</h2>
          <p>
            Frames are composited by the same renderer as the preview, encoded with WebCodecs and muxed to MP4. A finished file
            is only reported after the produced bytes reopen as playable media.
          </p>
        </div>
        <div className="spacer" />
        {caps ? (
          <Badge tone={caps.h264Encode ? 'ok' : 'warn'}>
            {caps.h264Encode ? 'WebCodecs H.264' : caps.mediaRecorder ? 'MediaRecorder fallback' : 'No encoder'}
          </Badge>
        ) : null}
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Preset</h3>
            </div>
            <div className="panel-body stack-8">
              <div className="grid three">
                {EXPORT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className={`card ${presetId === p.id ? 'on' : ''}`}
                    style={{ textAlign: 'left', cursor: 'pointer', borderColor: presetId === p.id ? 'var(--burgundy-2)' : undefined }}
                    onClick={() => applyPreset(p.id)}
                  >
                    <div className="small">{p.name}</div>
                    <div className="tiny muted">{p.width}×{p.height} · {p.fps} fps</div>
                    <div className="tiny muted">{p.note}</div>
                  </button>
                ))}
              </div>
              <div className="grid three">
                <Field label="Width">
                  <input className="input" type="number" value={width} onChange={(e) => setWidth(Math.max(16, Number(e.target.value)))} />
                </Field>
                <Field label="Height">
                  <input className="input" type="number" value={height} onChange={(e) => setHeight(Math.max(16, Number(e.target.value)))} />
                </Field>
                <Field label="Frame rate">
                  <Select
                    value={String(fps)}
                    options={[23.976, 24, 25, 29.97, 30, 50, 59.94, 60].map((f) => ({ value: String(f), label: `${f}` }))}
                    onChange={(v) => setFps(Number(v))}
                  />
                </Field>
                <Field label="Video bitrate (Mb/s)">
                  <input
                    className="input"
                    type="number"
                    step={0.5}
                    min={1}
                    value={Math.round((videoBitrate / 1_000_000) * 10) / 10}
                    onChange={(e) => setVideoBitrate(Math.max(1, Number(e.target.value)) * 1_000_000)}
                  />
                </Field>
                <Field label="Audio bitrate (kb/s)">
                  <input
                    className="input"
                    type="number"
                    step={16}
                    min={64}
                    value={Math.round(audioBitrate / 1000)}
                    onChange={(e) => setAudioBitrate(Math.max(64, Number(e.target.value)) * 1000)}
                  />
                </Field>
                <Field label="Container">
                  <Select
                    value={container}
                    options={[
                      { value: 'mp4', label: 'MP4 (H.264)' },
                      { value: 'webm', label: 'WebM (real-time capture)' },
                    ]}
                    onChange={(v) => setContainer(v as 'mp4' | 'webm')}
                  />
                </Field>
              </div>
              <div className="grid two">
                <Field label="Start (s)">
                  <input className="input" type="number" min={0} step={0.1} value={startSec} onChange={(e) => setStartSec(Math.max(0, Number(e.target.value)))} />
                </Field>
                <Field label="End (s)">
                  <input className="input" type="number" min={0} step={0.1} value={endSec || Math.round(ticksToSec(total))} onChange={(e) => setEndSec(Math.max(0, Number(e.target.value)))} />
                </Field>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="tiny muted">
                  {formatDuration(range.end - range.start)} at {width}×{height}, {fps} fps
                </span>
                <span className="tiny muted">~{(estimatedBytes / 1024 / 1024).toFixed(0)} MB estimated</span>
              </div>
              <div className="row">
                <Button variant="primary" onClick={() => void start()} disabled={job.running}>
                  <Play size={13} /> {job.running ? 'Exporting…' : 'Start export'}
                </Button>
                {job.running ? (
                  <Button onClick={() => abortRef.current?.abort()}>
                    <CircleStop size={13} /> Cancel
                  </Button>
                ) : null}
                <div className="spacer" />
                <Button variant="ghost" onClick={() => go('editor')}>Back to editor</Button>
              </div>
              {job.message || job.running ? (
                <div className="stack-8">
                  <Progress value={job.fraction} />
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="tiny muted">{job.phase}: {job.message}</span>
                    <span className="tiny mono">{Math.round(job.fraction * 100)}%</span>
                  </div>
                </div>
              ) : null}
              {error ? <p className="small" style={{ color: '#eda9a5', margin: 0 }}>{error}</p> : null}
              {warnings.length ? (
                <div className="stack-8">
                  {warnings.map((w, i) => (
                    <p key={i} className="tiny" style={{ color: '#e3c98f', margin: 0 }}>{w}</p>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Export history</h3>
            </div>
            <div>
              {project.exports.length === 0 ? (
                <div className="panel-body">
                  <p className="small muted" style={{ margin: 0 }}>No exports yet.</p>
                </div>
              ) : (
                project.exports.map((e) => (
                  <div key={e.id} className="list-row">
                    <Badge tone={e.status === 'completed' ? 'ok' : e.status === 'failed' ? 'err' : 'warn'}>{e.status}</Badge>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="small truncate">{e.name}</div>
                      <div className="tiny muted">
                        {new Date(e.at).toLocaleString()} · {e.width}×{e.height} · {formatDuration(e.duration)} · {(e.size / 1024 / 1024).toFixed(1)} MB
                      </div>
                      {e.error ? <div className="tiny" style={{ color: '#eda9a5' }}>{e.error}</div> : null}
                    </div>
                    {e.blobKey ? (
                      <Button
                        size="sm"
                        onClick={async () => {
                          const url = await blobUrl(e.blobKey!)
                          if (!url) {
                            notice('error', 'That export file is no longer in local storage.')
                            return
                          }
                          const a = document.createElement('a')
                          a.href = url
                          a.download = e.name
                          a.click()
                        }}
                      >
                        <Download size={11} /> Save
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Device report</h3>
            </div>
            <div className="panel-body stack-8">
              <Row label="WebCodecs" ok={Boolean(caps?.webCodecs)} />
              <Row label="H.264 encode" ok={Boolean(caps?.h264Encode)} />
              <Row label="HEVC encode" ok={Boolean(caps?.hevcEncode)} optional />
              <Row label="AAC encode" ok={Boolean(caps?.aacEncode)} />
              <Row label="Opus encode" ok={Boolean(caps?.opusEncode)} optional />
              <Row label="MediaRecorder" ok={Boolean(caps?.mediaRecorder)} />
              <Row label="OPFS" ok={Boolean(caps?.opfs)} />
              {caps?.notes.map((n, i) => (
                <p key={i} className="tiny" style={{ color: '#e3c98f', margin: 0 }}>{n}</p>
              ))}
              <p className="tiny muted" style={{ margin: 0 }}>
                4K here means 3840×2160 encoding on your device. It is not real-time and may be very slow on integrated graphics;
                the progress bar reports actual frame counts.
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Upload package</h3>
              <div className="spacer" />
              <Button size="sm" onClick={() => go('seo')}><Upload size={11} /> SEO studio</Button>
            </div>
            <div className="panel-body stack-8">
              <div className="tiny muted">Title</div>
              <div className="small">{pkg.title || '(no title yet)'}</div>
              <div className="tiny muted">Thumbnail</div>
              <div className="small">{pkg.thumbnail || 'not prepared'}</div>
              <div className="tiny muted">Video</div>
              <div className="small">{pkg.video || 'not exported'}</div>
              <div className="tiny muted">Checklist</div>
              {pkg.checklist.map((c) => (
                <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="tiny">{c.label}</span>
                  <Badge tone={c.done ? 'ok' : 'warn'}>{c.done ? 'ready' : 'missing'}</Badge>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Known limits</h3>
            </div>
            <div className="panel-body stack-8 tiny muted">
              <p style={{ margin: 0 }}>MP4 export requires WebCodecs H.264. Without it, export falls back to real-time WebM recording.</p>
              <p style={{ margin: 0 }}>Export is frame-accurate but not real-time: each frame seeks its source element.</p>
              <p style={{ margin: 0 }}>Video-file audio is decoded separately for the mix; formats the decoder rejects are reported, not hidden.</p>
              <p style={{ margin: 0 }}>The file is downloaded and stored locally. Nothing is uploaded to YouTube by this build.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Row({ label, ok, optional }: { label: string; ok: boolean; optional?: boolean }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <span className="small">{label}</span>
      <Badge tone={ok ? 'ok' : optional ? 'default' : 'warn'}>{ok ? 'available' : optional ? 'n/a' : 'missing'}</Badge>
    </div>
  )
}
