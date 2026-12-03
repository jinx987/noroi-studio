import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Film, Image as ImageIcon, Link2, Music, Play, Search, Trash2, Upload } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Modal, useBlobUrl } from '../ui'
import { formatDuration } from '../../core/time'
import type { MediaAsset } from '../../core/model'
import type { Workspace } from '../App'

const ACCEPT = 'video/*,audio/*,image/*,.mkv,.mov,.m4v,.wav,.aac,.flac,.ogg,.webp,.svg'

export default function Media({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const importFiles = useStudio((s) => s.importFiles)
  const importBusy = useStudio((s) => s.importBusy)
  const addAssetToTimeline = useStudio((s) => s.addAssetToTimeline)
  const relink = useStudio((s) => s.relink)
  const apply = useStudio((s) => s.apply)
  const missing = useStudio((s) => s.missingAssetIds)
  const notice = useStudio((s) => s.notice)
  const verifyMedia = useStudio((s) => s.verifyMedia)

  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | 'video' | 'audio' | 'image'>('all')
  const [preview, setPreview] = useState<MediaAsset | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const relinkRef = useRef<HTMLInputElement | null>(null)
  const relinkTarget = useRef<string | null>(null)

  const assets = project?.assets ?? []
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return assets
      .filter((a) => (kind === 'all' ? true : a.kind === kind))
      .filter((a) => (term ? a.name.toLowerCase().includes(term) : true))
      .sort((a, b) => b.importedAt - a.importedAt)
  }, [assets, kind, query])

  const handleFiles = async (files: File[]) => {
    if (!files.length) return
    await importFiles(files)
  }

  const removeAsset = (asset: MediaAsset) => {
    if (!project) return
    const used = project.sequence.tracks.some((t) => t.clips.some((c) => c.assetId === asset.id))
    if (used) {
      notice('warning', `“${asset.name}” is used on the timeline.`, 'Delete or replace those clips first; the file was kept.')
      return
    }
    if (!window.confirm(`Remove “${asset.name}” from this project's library? The stored file is unlinked from the project.`)) return
    apply('Remove media', (draft) => {
      draft.assets = draft.assets.filter((a) => a.id !== asset.id)
    })
  }

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Go to projects</Button>}>
          Open a project first — media is imported into a project's library.
        </EmptyState>
      </div>
    )
  }

  return (
    <div
      className="page"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        void handleFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="page-head">
        <div>
          <h2>Media Library</h2>
          <p>
            Files are copied into this browser's local store and never modified. Unsupported codecs are reported instead of
            silently failing.
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={() => void verifyMedia()}>Check for missing files</Button>
        <Button variant="primary" onClick={() => inputRef.current?.click()} disabled={importBusy}>
          <Upload size={14} /> {importBusy ? 'Importing…' : 'Import media'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            void handleFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <input
          ref={relinkRef}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            const id = relinkTarget.current
            if (file && id) void relink(id, file)
            e.target.value = ''
          }}
        />
      </div>

      {missing.length > 0 ? (
        <div className="card" style={{ borderColor: '#5c4b26', marginBottom: 14, background: '#1c1811' }}>
          <div className="row">
            <AlertTriangle size={15} color="#c9a227" />
            <span className="small">
              {missing.length} asset{missing.length === 1 ? '' : 's'} cannot be found in local storage. Their timeline references
              are kept; re-link each file below or from the asset card.
            </span>
          </div>
        </div>
      ) : null}

      <div className="row wrap" style={{ marginBottom: 14 }}>
        <div className="row" style={{ position: 'relative', width: 240 }}>
          <Search size={13} style={{ position: 'absolute', left: 8, opacity: 0.5 }} />
          <input className="input" style={{ paddingLeft: 26 }} placeholder="Search media" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="seg">
          {(['all', 'video', 'audio', 'image'] as const).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {k}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <span className="tiny muted">{filtered.length} items · {formatBytes(assets.reduce((n, a) => n + a.size, 0))}</span>
      </div>

      {filtered.length === 0 ? (
        <div
          className="empty"
          style={dragOver ? { borderColor: 'var(--red)', background: 'rgba(90,28,40,0.15)' } : undefined}
          onClick={() => inputRef.current?.click()}
        >
          <div>
            <strong>Drop files here or click to import</strong>
            <div className="tiny" style={{ marginTop: 6 }}>
              MP4, MOV, WebM, MKV (where the browser decodes it), MP3, WAV, AAC, PNG, JPEG, WebP, SVG
            </div>
          </div>
        </div>
      ) : (
        <div className="media-grid">
          {filtered.map((asset) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              missing={missing.includes(asset.id)}
              onPreview={() => setPreview(asset)}
              onAdd={() => addAssetToTimeline(asset.id)}
              onRelink={() => {
                relinkTarget.current = asset.id
                relinkRef.current?.click()
              }}
              onDelete={() => removeAsset(asset)}
            />
          ))}
        </div>
      )}

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="panel-head">
          <h3>Import notes</h3>
        </div>
        <div className="panel-body stack-8 small">
          <p style={{ margin: 0 }}>
            Duplicate files are detected by size plus a hash of the first 2 MB and are not imported twice. Frame rate is
            estimated from decoded frame callbacks where the browser exposes them; otherwise the sequence rate is used and a
            warning is stored on the asset.
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Planned, not built: proxy generation and background transcoding. Both need an encoder worker (FFmpeg.wasm or
            WebCodecs-based transcoding) and are deliberately not faked here. Editing uses the original file, and playback
            runs at preview resolution instead.
          </p>
        </div>
      </div>

      {preview ? <AssetPreview asset={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  )
}

function AssetCard({
  asset,
  missing,
  onPreview,
  onAdd,
  onRelink,
  onDelete,
}: {
  asset: MediaAsset
  missing: boolean
  onPreview: () => void
  onAdd: () => void
  onRelink: () => void
  onDelete: () => void
}) {
  const url = useBlobUrl(asset.thumbnailKey)
  return (
    <div className="media-card" draggable onDragStart={(e) => e.dataTransfer.setData('application/x-noroi-asset', asset.id)}>
      <div className="thumb" onClick={onPreview} style={{ cursor: 'pointer' }}>
        {url ? (
          <img src={url} alt="" />
        ) : (
          <span>{asset.kind === 'audio' ? <Music size={18} /> : asset.kind === 'image' ? <ImageIcon size={18} /> : <Film size={18} />}</span>
        )}
        <span style={{ position: 'absolute', left: 6, bottom: 6 }}>
          <Badge tone={asset.status === 'ready' ? 'default' : 'err'}>{asset.status === 'ready' ? asset.kind : 'unsupported'}</Badge>
        </span>
        {asset.duration > 0 ? (
          <span style={{ position: 'absolute', right: 6, bottom: 6 }} className="badge">{formatDuration(asset.duration)}</span>
        ) : null}
      </div>
      <div className="meta">
        <span className="small truncate" title={asset.name}>{asset.name}</span>
        <span className="tiny muted">
          {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
          {asset.fps ? `${asset.fps} fps · ` : ''}
          {asset.sampleRate ? `${(asset.sampleRate / 1000).toFixed(1)} kHz · ` : ''}
          {formatBytes(asset.size)}
        </span>
        {asset.warning ? <span className="tiny" style={{ color: '#c9a227' }}>{asset.warning}</span> : null}
        <div className="row" style={{ gap: 4, marginTop: 4 }}>
          <Button size="sm" onClick={onAdd} disabled={asset.status !== 'ready'} title="Add to the timeline at the playhead">
            <Play size={11} /> Add
          </Button>
          <Button size="sm" variant="ghost" onClick={onPreview} title="Preview"><Search size={11} /></Button>
          {missing || asset.status === 'missing' ? (
            <Button size="sm" variant="ghost" onClick={onRelink} title="Re-link file"><Link2 size={11} /></Button>
          ) : null}
          <div className="spacer" />
          <Button size="sm" variant="ghost" onClick={onDelete} title="Remove from project"><Trash2 size={11} /></Button>
        </div>
      </div>
    </div>
  )
}

function AssetPreview({ asset, onClose }: { asset: MediaAsset; onClose: () => void }) {
  const url = useBlobUrl(asset.blobKey)
  return (
    <Modal title={asset.name} onClose={onClose} wide>
      <div className="canvas-panel" style={{ background: '#000' }}>
        {!url ? (
          <p className="small muted">The file is not in local storage.</p>
        ) : asset.kind === 'video' ? (
          <video src={url} controls style={{ maxWidth: '100%', maxHeight: '62vh' }} />
        ) : asset.kind === 'audio' ? (
          <div className="col" style={{ width: '100%' }}>
            <audio src={url} controls style={{ width: '100%' }} />
            <Waveform asset={asset} />
          </div>
        ) : (
          <img src={url} alt={asset.name} style={{ maxWidth: '100%', maxHeight: '62vh' }} />
        )}
      </div>
      <div className="grid two" style={{ marginTop: 12 }}>
        <div className="tiny muted">Type: {asset.mime || 'unknown'}</div>
        <div className="tiny muted">Size: {formatBytes(asset.size)}</div>
        <div className="tiny muted">Duration: {asset.duration ? formatDuration(asset.duration) : '—'}</div>
        <div className="tiny muted">Dimensions: {asset.width && asset.height ? `${asset.width}×${asset.height}` : '—'}</div>
        <div className="tiny muted">Frame rate: {asset.fps ? `${asset.fps} fps` : 'not detected'}</div>
        <div className="tiny muted">Audio: {asset.channels ? `${asset.channels}ch @ ${asset.sampleRate} Hz` : 'none'}</div>
      </div>
      {asset.warning ? <p className="small" style={{ color: '#c9a227' }}>{asset.warning}</p> : null}
    </Modal>
  )
}

export function Waveform({ asset, height = 48 }: { asset: MediaAsset; height?: number }) {
  const peaks = asset.peaks ?? []
  if (!peaks.length) return <div className="tiny muted">No waveform (audio not decoded).</div>
  const step = Math.max(1, Math.floor(peaks.length / 600))
  const bars: number[] = []
  for (let i = 0; i < peaks.length; i += step) {
    let max = 0
    for (let j = i; j < Math.min(peaks.length, i + step); j++) max = Math.max(max, peaks[j])
    bars.push(max)
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', height, gap: 1, background: '#100e11', borderRadius: 4, padding: '0 4px' }}>
      {bars.map((v, i) => (
        <span
          key={i}
          style={{
            flex: 1,
            height: `${Math.max(2, v * 100)}%`,
            background: 'rgba(160,220,185,0.6)',
            borderRadius: 1,
            alignSelf: 'center',
          }}
        />
      ))}
    </div>
  )
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
