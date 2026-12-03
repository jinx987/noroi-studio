import { useEffect, useState } from 'react'
import {
  Film,
  Folder,
  Home,
  Image,
  Layers,
  Mic,
  Play,
  Search,
  Settings,
  Sparkles,
  Upload,
  Zap,
} from 'lucide-react'
import { useStudio } from '../store/studio'
import Dashboard from './pages/Dashboard'
import Projects from './pages/Projects'
import Media from './pages/Media'
import Editor from './pages/Editor'
import Shorts from './pages/Shorts'
import AudioStudio from './pages/AudioStudio'
import Effects from './pages/Effects'
import AiAssistant from './pages/AiAssistant'
import Branding from './pages/Branding'
import SeoStudio from './pages/SeoStudio'
import ThumbnailStudio from './pages/ThumbnailStudio'
import ExportCenter from './pages/ExportCenter'
import SettingsPage from './pages/SettingsPage'

export type Workspace =
  | 'dashboard'
  | 'projects'
  | 'media'
  | 'editor'
  | 'shorts'
  | 'audio'
  | 'effects'
  | 'ai'
  | 'branding'
  | 'seo'
  | 'thumbs'
  | 'export'
  | 'settings'

const NAV: { group: string; items: { id: Workspace; label: string; icon: typeof Home; soon?: boolean }[] }[] = [
  {
    group: 'Production',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: Home },
      { id: 'projects', label: 'Projects', icon: Folder },
      { id: 'media', label: 'Media Library', icon: Image },
    ],
  },
  {
    group: 'Edit',
    items: [
      { id: 'editor', label: 'Video Editor', icon: Film },
      { id: 'shorts', label: 'Shorts Studio', icon: Play },
      { id: 'audio', label: 'Audio Studio', icon: Mic },
      { id: 'effects', label: 'Effects & Colour', icon: Zap },
    ],
  },
  {
    group: 'Produce',
    items: [
      { id: 'ai', label: 'AI Assistant', icon: Sparkles },
      { id: 'branding', label: 'Watermark & Branding', icon: Layers },
      { id: 'thumbs', label: 'Thumbnail Studio', icon: Image },
      { id: 'seo', label: 'YouTube SEO', icon: Search },
      { id: 'export', label: 'Export Center', icon: Upload },
    ],
  },
  {
    group: 'System',
    items: [{ id: 'settings', label: 'Settings', icon: Settings }],
  },
]

const VALID: Workspace[] = NAV.flatMap((g) => g.items.map((i) => i.id))

function readHash(): Workspace {
  const raw = window.location.hash.replace(/^#\/?/, '')
  return (VALID as string[]).includes(raw) ? (raw as Workspace) : 'dashboard'
}

export default function App() {
  const init = useStudio((s) => s.init)
  const ready = useStudio((s) => s.ready)
  const notices = useStudio((s) => s.notices)
  const dismiss = useStudio((s) => s.dismissNotice)
  const saveState = useStudio((s) => s.saveState)
  const lastSaved = useStudio((s) => s.lastSaved)
  const project = useStudio((s) => s.project)
  const saveNow = useStudio((s) => s.saveNow)
  const [workspace, setWorkspace] = useState<Workspace>(readHash)

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    const onHash = () => setWorkspace(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveNow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saveNow])

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (useStudio.getState().saveState === 'dirty') {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])

  const go = (id: Workspace) => {
    setWorkspace(id)
    window.location.hash = `#/${id}`
  }

  const saveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'dirty'
        ? 'Unsaved changes'
        : saveState === 'error'
          ? 'Save failed'
          : saveState === 'saved'
            ? 'Saved'
            : 'Idle'

  return (
    <div className="app">
      <aside className="rail">
        <div className="rail-head">
          <div className="brand">
            <span className="brand-mark">N</span>
            <span>
              NOROI
              <small>Studio</small>
            </span>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((group) => (
            <div key={group.group}>
              <div className="nav-group-label">{group.group}</div>
              {group.items.map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    className={`nav-item ${workspace === item.id ? 'active' : ''}`}
                    onClick={() => go(item.id)}
                    title={item.label}
                  >
                    <Icon size={15} />
                    <span>{item.label}</span>
                    {item.soon ? <span className="soon">beta</span> : null}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>{project ? project.name : 'No project open'}</span>
            <span className="dot" style={{ background: saveState === 'error' ? 'var(--danger)' : saveState === 'dirty' ? 'var(--gold)' : 'var(--green)' }} />
          </div>
          <span className="tiny">{saveLabel}{lastSaved ? ` · ${new Date(lastSaved).toLocaleTimeString()}` : ''}</span>
          <span className="tiny">Everything stays on this device.</span>
        </div>
      </aside>

      <div className="main">
        {!ready ? (
          <div className="page">
            <p className="muted">Opening local storage…</p>
          </div>
        ) : (
          <>
            {workspace === 'dashboard' && <Dashboard go={go} />}
            {workspace === 'projects' && <Projects go={go} />}
            {workspace === 'media' && <Media go={go} />}
            {workspace === 'editor' && <Editor go={go} />}
            {workspace === 'shorts' && <Shorts go={go} />}
            {workspace === 'audio' && <AudioStudio go={go} />}
            {workspace === 'effects' && <Effects go={go} />}
            {workspace === 'ai' && <AiAssistant go={go} />}
            {workspace === 'branding' && <Branding go={go} />}
            {workspace === 'thumbs' && <ThumbnailStudio go={go} />}
            {workspace === 'seo' && <SeoStudio go={go} />}
            {workspace === 'export' && <ExportCenter go={go} />}
            {workspace === 'settings' && <SettingsPage go={go} />}
          </>
        )}
      </div>

      <div className="toasts">
        {notices.map((n) => (
          <div key={n.id} className={`toast ${n.kind}`} onClick={() => dismiss(n.id)} role="status">
            <div>{n.text}</div>
            {n.detail ? <div className="detail">{n.detail}</div> : null}
          </div>
        ))}
      </div>
    </div>
  )
}
