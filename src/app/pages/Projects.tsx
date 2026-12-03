import { useMemo, useRef, useState } from 'react'
import { Copy, Download, FolderPlus, Plus, Search, Trash2, Upload } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Modal, Select, useBlobUrl } from '../ui'
import { formatDuration } from '../../core/time'
import { parseProjectJson } from '../../core/serialize'
import type { Workspace } from '../App'
import type { ProjectSummary } from '../../core/model'

interface Template {
  id: string
  name: string
  description: string
  width: number
  height: number
  fps: number
  folder: string
}

const TEMPLATES: Template[] = [
  { id: 'longform', name: 'Long-form gameplay', description: '1080p30, four tracks, chapter markers', width: 1920, height: 1080, fps: 30, folder: 'Long-form' },
  { id: 'horror', name: 'Horror no-commentary', description: '1080p24 with a 24 fps cadence for dark footage', width: 1920, height: 1080, fps: 24, folder: 'Horror' },
  { id: 'vn', name: 'Visual novel', description: '1080p30, dialogue-friendly subtitle track', width: 1920, height: 1080, fps: 30, folder: 'Visual novels' },
  { id: 'short', name: 'YouTube Short', description: 'Vertical 1080×1920, 30 fps', width: 1080, height: 1920, fps: 30, folder: 'Shorts' },
  { id: '4k', name: '4K master', description: '3840×2160, 30 fps (encoding speed depends on the device)', width: 3840, height: 2160, fps: 30, folder: 'Masters' },
]

export default function Projects({ go }: { go: (w: Workspace) => void }) {
  const projects = useStudio((s) => s.projects)
  const createNewProject = useStudio((s) => s.createNewProject)
  const openProject = useStudio((s) => s.openProject)
  const removeProject = useStudio((s) => s.removeProject)
  const duplicateProject = useStudio((s) => s.duplicateProject)
  const addProject = useStudio((s) => s.addProject)
  const settings = useStudio((s) => s.settings)
  const updateSettings = useStudio((s) => s.updateSettings)
  const notice = useStudio((s) => s.notice)

  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<string>('all')
  const [sort, setSort] = useState<'updated' | 'created' | 'name' | 'duration'>('updated')
  const [confirmDelete, setConfirmDelete] = useState<ProjectSummary | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const folders = useMemo(() => Array.from(new Set([...(settings.folders ?? []), ...projects.map((p) => p.folder ?? '')].filter(Boolean))), [projects, settings.folders])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    const list = projects.filter((p) => {
      if (folder !== 'all' && (p.folder ?? '') !== folder) return false
      if (!term) return true
      return p.name.toLowerCase().includes(term)
    })
    return list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'created') return b.createdAt - a.createdAt
      if (sort === 'duration') return b.duration - a.duration
      return b.updatedAt - a.updatedAt
    })
  }, [folder, projects, query, sort])

  const importProject = async (file: File) => {
    const text = await file.text()
    const project = parseProjectJson(text)
    if (!project) {
      notice('error', 'That file is not a NOROI project this version can read.')
      return
    }
    await addProject(project)
    notice('success', `Imported “${project.name}”.`)
    go('editor')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Projects</h2>
          <p>Each project is a versioned document in IndexedDB. Export it to move it to another device or keep a backup.</p>
        </div>
        <div className="spacer" />
        <Button onClick={() => fileRef.current?.click()}>
          <Upload size={14} /> Import project
        </Button>
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Plus size={14} /> New project
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importProject(file)
            e.target.value = ''
          }}
        />
      </div>

      <div className="row wrap" style={{ marginBottom: 14 }}>
        <div className="row" style={{ position: 'relative', width: 240 }}>
          <Search size={13} style={{ position: 'absolute', left: 8, opacity: 0.5 }} />
          <input className="input" style={{ paddingLeft: 26 }} placeholder="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="select" style={{ width: 160 }} value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value="all">All folders</option>
          {folders.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="updated">Last edited</option>
          <option value="created">Newest</option>
          <option value="name">Name</option>
          <option value="duration">Longest</option>
        </select>
        <div className="spacer" />
        <Button
          size="sm"
          onClick={() => {
            const name = window.prompt('Folder name')
            if (!name) return
            updateSettings({ folders: Array.from(new Set([...(settings.folders ?? []), name])) })
          }}
        >
          <FolderPlus size={12} /> New folder
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={14} /> New project
            </Button>
          }
        >
          {projects.length === 0 ? 'No projects yet.' : 'No project matches this filter.'}
        </EmptyState>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
          {filtered.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              onOpen={() => void openProject(p.id).then(() => go('editor'))}
              onDuplicate={() => void duplicateProject(p.id)}
              onDelete={() => setConfirmDelete(p)}
              onExport={() => {
                const state = useStudio.getState()
                const run = async () => {
                  await openProject(p.id)
                  const proj = useStudio.getState().project
                  if (!proj) return
                  const blob = new Blob([JSON.stringify(proj, null, 2)], { type: 'application/json' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `${proj.name.replace(/[^\w-]+/g, '_')}.noroi.json`
                  a.click()
                  setTimeout(() => URL.revokeObjectURL(url), 20_000)
                }
                void run()
                void state
              }}
            />
          ))}
        </div>
      )}

      {creating ? (
        <CreateProject
          templates={TEMPLATES}
          onClose={() => setCreating(false)}
          onCreate={async (opts) => {
            await createNewProject(opts)
            setCreating(false)
            go('media')
          }}
        />
      ) : null}

      {confirmDelete ? (
        <Modal
          title="Delete project"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await removeProject(confirmDelete.id)
                  setConfirmDelete(null)
                }}
              >
                Delete project
              </Button>
            </>
          }
        >
          <p className="small">
            Delete <strong>{confirmDelete.name}</strong> from this browser? Its media stays in the local media store and can be
            reused; the project document is removed.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}

function ProjectCard({
  project,
  onOpen,
  onDuplicate,
  onDelete,
  onExport,
}: {
  project: ProjectSummary
  onOpen: () => void
  onDuplicate: () => void
  onDelete: () => void
  onExport: () => void
}) {
  const url = useBlobUrl(project.thumbnailKey)
  return (
    <div className="project-card">
      <div onClick={onOpen} style={{ cursor: 'pointer' }}>
        <div className="thumb" style={{ aspectRatio: '16 / 9', borderRadius: 0, border: 0 }}>
          {url ? <img src={url} alt="" /> : <span className="tiny">No preview</span>}
        </div>
        <div className="body">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="small truncate" style={{ maxWidth: 160 }}>{project.name}</span>
            {project.shortOf ? <Badge tone="info">short</Badge> : null}
          </div>
          <span className="tiny muted">
            {project.width}×{project.height} · {project.fps} fps · {formatDuration(project.duration)}
          </span>
          <span className="tiny muted">{new Date(project.updatedAt).toLocaleString()}</span>
        </div>
      </div>
      <div className="row" style={{ padding: '0 10px 10px', gap: 4 }}>
        <Button size="sm" onClick={onOpen}>Open</Button>
        <Button size="sm" variant="ghost" onClick={onDuplicate} title="Duplicate"><Copy size={12} /></Button>
        <Button size="sm" variant="ghost" onClick={onExport} title="Export project file"><Download size={12} /></Button>
        <div className="spacer" />
        <Button size="sm" variant="ghost" onClick={onDelete} title="Delete"><Trash2 size={12} /></Button>
      </div>
    </div>
  )
}

function CreateProject({
  templates,
  onClose,
  onCreate,
}: {
  templates: Template[]
  onClose: () => void
  onCreate: (opts: { name: string; width: number; height: number; fps: number; sampleRate: number; folder: string | null; template: string }) => void
}) {
  const [name, setName] = useState('')
  const [templateId, setTemplateId] = useState(templates[0].id)
  const [custom, setCustom] = useState(false)
  const [width, setWidth] = useState(1920)
  const [height, setHeight] = useState(1080)
  const [fps, setFps] = useState(30)
  const [sampleRate, setSampleRate] = useState(48000)
  const template = templates.find((t) => t.id === templateId) ?? templates[0]

  const submit = () => {
    onCreate({
      name: name || 'Untitled project',
      width: custom ? width : template.width,
      height: custom ? height : template.height,
      fps: custom ? fps : template.fps,
      sampleRate,
      folder: custom ? null : template.folder,
      template: templateId,
    })
  }

  return (
    <Modal
      title="New project"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>Create project</Button>
        </>
      }
    >
      <div className="stack-12">
        <Field label="Project name">
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Episode 1 - The Basement" />
        </Field>
        <Field label="Template">
          <Select
            value={templateId}
            options={[...templates.map((t) => ({ value: t.id, label: `${t.name} — ${t.description}` })), { value: 'custom', label: 'Custom…' }]}
            onChange={(v) => {
              setTemplateId(v)
              setCustom(v === 'custom')
            }}
          />
        </Field>
        {custom ? (
          <>
            <div className="grid two">
              <Field label="Width">
                <input className="input" type="number" value={width} onChange={(e) => setWidth(Math.max(16, Number(e.target.value)))} />
              </Field>
              <Field label="Height">
                <input className="input" type="number" value={height} onChange={(e) => setHeight(Math.max(16, Number(e.target.value)))} />
              </Field>
            </div>
            <div className="grid two">
              <Field label="Frame rate">
                <select className="select" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
                  {[23.976, 24, 25, 29.97, 30, 50, 59.94, 60].map((f) => (
                    <option key={f} value={f}>{f} fps</option>
                  ))}
                </select>
              </Field>
              <Field label="Sample rate">
                <select className="select" value={sampleRate} onChange={(e) => setSampleRate(Number(e.target.value))}>
                  <option value={44100}>44.1 kHz</option>
                  <option value={48000}>48 kHz</option>
                  <option value={96000}>96 kHz</option>
                </select>
              </Field>
            </div>
          </>
        ) : (
          <div className="card" style={{ background: '#161316' }}>
            <div className="small">{template.name}</div>
            <div className="tiny muted">
              {template.width}×{template.height} · {template.fps} fps · {template.folder} · 48 kHz
            </div>
          </div>
        )}
        <p className="tiny muted" style={{ margin: 0 }}>
          Frame rate and resolution are stored per sequence and used by the compositor and exporter. Changing them later is
          possible in Settings; existing clips keep their own in-points.
        </p>
      </div>
    </Modal>
  )
}
