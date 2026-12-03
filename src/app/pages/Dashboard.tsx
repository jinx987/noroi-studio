import { useEffect, useState } from 'react'
import { ArrowRight, FolderOpen, Plus } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { useBlobUrl } from '../ui'
import { Badge, Button, EmptyState, Progress, Stat } from '../ui'
import { detectCapabilities, type Capabilities } from '../../core/export'
import { formatDuration } from '../../core/time'
import { listRecoveries, type RecoverySnap } from '../../core/storage'
import type { Workspace } from '../App'
import type { ProjectSummary } from '../../core/model'

export default function Dashboard({ go }: { go: (w: Workspace) => void }) {
  const projects = useStudio((s) => s.projects)
  const project = useStudio((s) => s.project)
  const storage = useStudio((s) => s.storage)
  const refreshStorage = useStudio((s) => s.refreshStorage)
  const openProject = useStudio((s) => s.openProject)
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [recoveries, setRecoveries] = useState<RecoverySnap[]>([])

  useEffect(() => {
    void detectCapabilities().then(setCaps)
    void refreshStorage()
    void listRecoveries().then((list) => setRecoveries(list.sort((a, b) => b.at - a.at).slice(0, 4)))
  }, [refreshStorage])

  const totalDuration = projects.reduce((n, p) => n + p.duration, 0)
  const usage = storage?.usage ?? 0
  const quota = storage?.quota ?? 0
  const recent = projects.slice(0, 6)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Studio</h2>
          <p>
            Local-first editing and YouTube production. Media, projects and exports live in this browser; nothing is
            uploaded anywhere.
          </p>
        </div>
        <div className="spacer" />
        <Button variant="primary" onClick={() => go('projects')}>
          <Plus size={14} /> New project
        </Button>
      </div>

      <div className="grid four" style={{ marginBottom: 18 }}>
        <div className="card">
          <Stat label="Projects" value={projects.length} sub={`${projects.filter((p) => p.shortOf).length} shorts`} />
        </div>
        <div className="card">
          <Stat label="Timeline length" value={formatDuration(totalDuration)} sub="across all projects" />
        </div>
        <div className="card">
          <Stat
            label="Local storage used"
            value={usage ? `${(usage / 1024 / 1024).toFixed(0)} MB` : '—'}
            sub={quota ? `of ${(quota / 1024 / 1024 / 1024).toFixed(1)} GB available` : 'quota unknown'}
          />
          <div style={{ marginTop: 8 }}>
            <Progress value={quota ? usage / quota : 0} />
          </div>
        </div>
        <div className="card">
          <Stat
            label="Encoder"
            value={caps ? (caps.h264Encode ? 'H.264' : caps.mediaRecorder ? 'WebM' : 'None') : '…'}
            sub={caps ? (caps.aacEncode ? 'WebCodecs + AAC' : 'no AAC encoder') : ''}
          />
        </div>
      </div>

      <div className="split-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Recent projects</h3>
            <div className="spacer" />
            <Button size="sm" variant="ghost" onClick={() => go('projects')}>
              All projects <ArrowRight size={12} />
            </Button>
          </div>
          {recent.length === 0 ? (
            <div className="panel-body">
              <EmptyState
                action={
                  <Button variant="primary" onClick={() => go('projects')}>
                    <Plus size={14} /> Create your first project
                  </Button>
                }
              >
                No projects yet. A project holds one sequence, its media references, markers, SEO metadata and thumbnail.
              </EmptyState>
            </div>
          ) : (
            <div>
              {recent.map((p) => (
                <ProjectRow key={p.id} project={p} onOpen={() => void openProject(p.id).then(() => go('editor'))} />
              ))}
            </div>
          )}
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Device capabilities</h3>
            </div>
            <div className="panel-body stack-8">
              <CapRow label="WebCodecs video encode" ok={Boolean(caps?.h264Encode)} detail={caps?.h264Encode ? 'H.264 available' : 'Falls back to MediaRecorder'} />
              <CapRow label="AAC audio encode" ok={Boolean(caps?.aacEncode)} detail={caps?.aacEncode ? 'MP4 with sound' : 'MP4 without sound'} />
              <CapRow label="HEVC encode" ok={Boolean(caps?.hevcEncode)} optional detail={caps?.hevcEncode ? 'Available' : 'Not exposed'} />
              <CapRow label="WebGPU" ok={Boolean(caps?.webgpu)} optional detail={caps?.webgpu ? 'Available' : 'Not exposed'} />
              <CapRow label="OPFS media store" ok={Boolean(caps?.opfs)} detail={caps?.opfs ? 'Private origin storage' : 'IndexedDB fallback'} />
              <CapRow label="Service worker offline shell" ok={'serviceWorker' in navigator} detail={'serviceWorker' in navigator ? 'Registered in production builds' : 'Unavailable'} />
              {storage && !storage.persisted ? (
                <p className="tiny muted" style={{ margin: 0 }}>
                  Storage is not marked persistent. Browsers may evict it under pressure; <button className="btn sm" onClick={() => void go('settings')}>request persistence</button> in Settings.
                </p>
              ) : null}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Recovery</h3>
            </div>
            <div className="panel-body stack-8">
              {recoveries.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No autosave snapshots yet. Autosave writes a recovery copy alongside the project on every change.
                </p>
              ) : (
                recoveries.map((r) => (
                  <div key={r.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <div>
                      <div className="small">{r.project.name}</div>
                      <div className="tiny muted">{new Date(r.at).toLocaleString()}</div>
                    </div>
                    <Button size="sm" onClick={() => void openProject(r.id).then(() => go('editor'))}>
                      Restore
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>

          {project ? (
            <div className="panel">
              <div className="panel-head">
                <h3>Open now</h3>
              </div>
              <div className="panel-body stack-8">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">{project.name}</span>
                  <Badge>{project.sequence.width}×{project.sequence.height}</Badge>
                </div>
                <div className="tiny muted">
                  {project.sequence.fps} fps · {project.sequence.sampleRate / 1000} kHz · {project.assets.length} assets
                </div>
                <div className="row">
                  <Button size="sm" variant="primary" onClick={() => go('editor')}>
                    Open editor
                  </Button>
                  <Button size="sm" onClick={() => go('seo')}>
                    SEO
                  </Button>
                  <Button size="sm" onClick={() => go('export')}>
                    Export
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function ProjectRow({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const url = useBlobUrl(project.thumbnailKey)
  return (
    <div className="list-row" style={{ cursor: 'pointer' }} onClick={onOpen}>
      <div className="thumb" style={{ width: 74, height: 42, flex: 'none' }}>
        {url ? <img src={url} alt="" /> : <FolderOpen size={14} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="small truncate">{project.name}</div>
        <div className="tiny muted">
          {project.width}×{project.height} · {formatDuration(project.duration)} · {new Date(project.updatedAt).toLocaleDateString()}
        </div>
      </div>
      {project.shortOf ? <Badge tone="info">short</Badge> : null}
      <ArrowRight size={13} style={{ opacity: 0.5 }} />
    </div>
  )
}

function CapRow({ label, ok, optional, detail }: { label: string; ok: boolean; optional?: boolean; detail: string }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
      <span className="small">{label}</span>
      <span className="row" style={{ gap: 6 }}>
        <span className="tiny muted">{detail}</span>
        <Badge tone={ok ? 'ok' : optional ? 'default' : 'warn'}>{ok ? 'yes' : optional ? 'n/a' : 'no'}</Badge>
      </span>
    </div>
  )
}
