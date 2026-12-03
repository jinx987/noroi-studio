import { useEffect, useState } from 'react'
import { Diamond, FolderOpen, Save, Type, Upload } from 'lucide-react'
import { useStudio } from '../../store/studio'
import Preview from '../components/Preview'
import Inspector from '../components/Inspector'
import Timeline from '../components/Timeline'
import { Badge, Button, EmptyState, Modal, Select } from '../ui'
import { defaultWatermark, sequenceDuration, type Anchor } from '../../core/model'
import * as ops from '../../core/ops'
import { formatTimecode, ticksToSec } from '../../core/time'
import type { Workspace } from '../App'

export default function Editor({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const playhead = useStudio((s) => s.playhead)
  const apply = useStudio((s) => s.apply)
  const saveNow = useStudio((s) => s.saveNow)
  const saveState = useStudio((s) => s.saveState)
  const addMarkerAt = useStudio((s) => s.addMarkerAt)
  const [watermarkOpen, setWatermarkOpen] = useState(false)

  useEffect(() => {
    if (!project) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      const state = useStudio.getState()
      const p = state.project
      if (!p) return
      const fps = p.sequence.fps
      const frame = Math.round(90_000 / fps)
      const mod = e.ctrlKey || e.metaKey

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) state.redo()
        else state.undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        state.redo()
        return
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        state.duplicateSelection()
        return
      }
      switch (e.key) {
        case ' ':
          e.preventDefault()
          state.setPlaying(!state.playing)
          break
        case 'ArrowLeft':
          e.preventDefault()
          state.setPlaying(false)
          state.setPlayhead(Math.max(0, state.playhead - (e.shiftKey ? 90_000 : frame)))
          break
        case 'ArrowRight':
          e.preventDefault()
          state.setPlaying(false)
          state.setPlayhead(state.playhead + (e.shiftKey ? 90_000 : frame))
          break
        case 'Home':
          e.preventDefault()
          state.setPlayhead(0)
          break
        case 'End':
          e.preventDefault()
          state.setPlayhead(sequenceDuration(p.sequence))
          break
        case 'Delete':
        case 'Backspace':
          e.preventDefault()
          state.deleteSelection(e.shiftKey)
          break
        case 's':
        case 'S':
          state.splitAtPlayhead()
          break
        case 'm':
        case 'M':
          state.addMarkerAt('chapter', `Marker ${p.markers.length + 1}`)
          break
        case '+':
        case '=':
          state.setZoom(state.zoom * 1.25)
          break
        case '-':
          state.setZoom(state.zoom / 1.25)
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [project])

  if (!project) {
    return (
      <div className="page">
        <EmptyState
          action={
            <Button variant="primary" onClick={() => go('projects')}>
              <FolderOpen size={14} /> Open a project
            </Button>
          }
        >
          No project is open. Choose one from Projects, or create a new sequence.
        </EmptyState>
      </div>
    )
  }

  const imageAssets = project.assets.filter((a) => a.kind === 'image' && a.status === 'ready')

  return (
    <div className="editor" style={{ flex: 1, minHeight: 0 }}>
      <div className="row" style={{ padding: '6px 12px', borderBottom: '1px solid var(--line)', background: '#171317', gap: 8 }}>
        <span className="small truncate" style={{ maxWidth: 280, fontWeight: 600 }}>{project.name}</span>
        <Badge>{project.sequence.width}×{project.sequence.height}</Badge>
        <Badge>{project.sequence.fps} fps</Badge>
        <span className="tiny muted mono">{formatTimecode(playhead, project.sequence.fps)}</span>
        <div className="spacer" />
        <Button
          size="sm"
          onClick={() => {
            const at = useStudio.getState().playhead
            apply('Add title', (draft) => {
              ops.addTextClip(draft, at, 'New title')
            })
          }}
        >
          <Type size={12} /> Title
        </Button>
        <Button size="sm" onClick={() => setWatermarkOpen(true)}>
          <Diamond size={12} /> Watermark
        </Button>
        <Button size="sm" onClick={() => addMarkerAt('chapter', `Chapter ${project.markers.length + 1}`)}>
          + Chapter
        </Button>
        <Button size="sm" onClick={() => void saveNow()} variant={saveState === 'dirty' ? 'primary' : 'default'}>
          <Save size={12} /> Save
        </Button>
        <Button size="sm" onClick={() => go('export')}>
          <Upload size={12} /> Export
        </Button>
      </div>
      <div className="editor-top">
        <Preview />
        <Inspector />
      </div>
      <Timeline />
      {watermarkOpen ? <WatermarkDialog onClose={() => setWatermarkOpen(false)} imageAssets={imageAssets} onApply={(style, assetId) => {
        apply('Add watermark', (draft) => {
          ops.addWatermarkClip(draft, style, { assetId })
        })
        setWatermarkOpen(false)
      }} /> : null}
    </div>
  )
}

function WatermarkDialog({
  onClose,
  imageAssets,
  onApply,
}: {
  onClose: () => void
  imageAssets: { id: string; name: string }[]
  onApply: (style: ReturnType<typeof defaultWatermark>, assetId?: string) => void
}) {
  const [style] = useState(defaultWatermark())
  const [assetId, setAssetId] = useState<string>('')
  const [text, setText] = useState('NOROI')
  const [position, setPosition] = useState<Anchor>(style.anchor)
  const [opacity, setOpacity] = useState(style.opacity)
  const [width, setWidth] = useState(style.width)
  const [fade, setFade] = useState(true)

  return (
    <Modal
      title="Add watermark"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() =>
              onApply(
                {
                  ...style,
                  source: assetId ? 'image' : 'text',
                  text,
                  anchor: position,
                  opacity,
                  width,
                  fadeIn: fade ? 600 * 90 : 0,
                  fadeOut: fade ? 600 * 90 : 0,
                },
                assetId || undefined,
              )
            }
          >
            Add to timeline
          </Button>
        </>
      }
    >
      <div className="stack-12">
        <div className="grid two">
          <div className="field">
            <label>Source</label>
            <Select
              value={assetId ? 'image' : 'text'}
              options={[
                { value: 'text', label: 'Text mark' },
                ...(imageAssets.length ? [{ value: 'image', label: 'Image / logo' }] : []),
              ]}
              onChange={(v) => setAssetId(v === 'image' ? imageAssets[0]?.id ?? '' : '')}
            />
          </div>
          {assetId ? (
            <div className="field">
              <label>Logo asset</label>
              <Select value={assetId} options={imageAssets.map((a) => ({ value: a.id, label: a.name }))} onChange={setAssetId} />
            </div>
          ) : (
            <div className="field">
              <label>Text</label>
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} />
            </div>
          )}
        </div>
        <div className="grid two">
          <div className="field">
            <label>Position</label>
            <Select
              value={position}
              options={[
                { value: 'tl', label: 'Top left' },
                { value: 'tr', label: 'Top right' },
                { value: 'bl', label: 'Bottom left' },
                { value: 'br', label: 'Bottom right' },
                { value: 'mc', label: 'Centre' },
              ]}
              onChange={(v) => setPosition(v as Anchor)}
            />
          </div>
          <div className="field">
            <label>Fade in / out</label>
            <Button variant={fade ? 'primary' : 'default'} onClick={() => setFade((v) => !v)}>
              {fade ? '0.6 s fades on' : 'No fades'}
            </Button>
          </div>
        </div>
        <div className="field">
          <label>Width {Math.round(width * 100)}%</label>
          <input type="range" min={0.04} max={0.5} step={0.01} value={width} onChange={(e) => setWidth(Number(e.target.value))} />
        </div>
        <div className="field">
          <label>Opacity {Math.round(opacity * 100)}%</label>
          <input type="range" min={0.05} max={1} step={0.01} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>
          The watermark is a clip on the overlay track: it can be trimmed, keyframed and moved like any other clip. Text marks
          keep transparency; image marks need a PNG/WebP/SVG with an alpha channel.
        </p>
      </div>
    </Modal>
  )
}

export function EditorBadge() {
  const project = useStudio((s) => s.project)
  if (!project) return null
  return <Badge>{Math.round(ticksToSec(sequenceDuration(project.sequence)))} s</Badge>
}

