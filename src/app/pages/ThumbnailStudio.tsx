import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Image as ImageIcon, Layers, Plus, Save, Trash2, Type } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Select } from '../ui'
import { emptyThumbnail, type ThumbLayer, type ThumbnailDoc } from '../../core/model'
import { analyseThumbnail, drawThumbnail, exportThumbnail, thumbImage, type ThumbCheck } from '../../core/thumbnail'
import { blobUrl, putBlob } from '../../core/storage'
import { newId } from '../../core/ids'
import type { Workspace } from '../App'

const PRESETS = [
  { id: 'yt', name: 'YouTube 16:9', width: 1280, height: 720 },
  { id: 'shorts', name: 'Shorts 9:16', width: 1080, height: 1920 },
  { id: 'hd', name: 'HD 1920×1080', width: 1920, height: 1080 },
]

export default function ThumbnailStudio({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)

  const [doc, setDoc] = useState<ThumbnailDoc | null>(project?.thumbnail ?? null)
  const [selectedLayer, setSelectedLayer] = useState<string | null>(null)
  const [checks, setChecks] = useState<ThumbCheck[]>([])
  const [loaded, setLoaded] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const smallRef = useRef<HTMLCanvasElement | null>(null)
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number; scaleX: number; scaleY: number } | null>(null)

  const imageAssets = useMemo(() => project?.assets.filter((a) => a.kind === 'image' && a.status === 'ready') ?? [], [project])

  useEffect(() => {
    if (!project) return
    if (!project.thumbnail && !doc) {
      const preset = PRESETS[project.sequence.height > project.sequence.width ? 1 : 0]
      setDoc(emptyThumbnail(preset.width, preset.height))
    }
    if (project.thumbnail && !doc) setDoc(project.thumbnail)
  }, [project, doc])

  // Decode every image asset once, so a layer renders immediately after import.
  useEffect(() => {
    let alive = true
    const map = imagesRef.current
    void (async () => {
      for (const asset of imageAssets) {
        if (map.has(asset.id)) continue
        const url = await blobUrl(asset.blobKey)
        if (!url) continue
        const img = await thumbImage(asset.id, url)
        if (img && alive) {
          map.set(asset.id, img)
          setLoaded((v) => v + 1)
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [imageAssets])

  const layer: ThumbLayer | null = doc?.layers.find((l) => l.id === selectedLayer) ?? null

  const render = useCallback(async () => {
    const canvas = canvasRef.current
    const small = smallRef.current
    if (!canvas || !doc) return
    const resolver = (assetId: string) => imagesRef.current.get(assetId) ?? null
    await drawThumbnail(canvas, doc, resolver)
    const analysis = analyseThumbnail(canvas, doc)
    setChecks(analysis.checks)
    if (small) {
      small.width = 320
      small.height = Math.round((doc.height / doc.width) * 320)
      const ctx = small.getContext('2d')
      if (ctx) {
        ctx.fillStyle = doc.background
        ctx.fillRect(0, 0, small.width, small.height)
        ctx.drawImage(canvas, 0, 0, small.width, small.height)
      }
    }
  }, [doc])

  useEffect(() => {
    void render()
  }, [render, loaded])

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to prepare its thumbnail.
        </EmptyState>
      </div>
    )
  }

  if (!doc) {
    return (
      <div className="page">
        <Button
          variant="primary"
          onClick={() => setDoc(emptyThumbnail(1280, 720))}
        >
          Start a thumbnail
        </Button>
      </div>
    )
  }

  const update = (patch: Partial<ThumbnailDoc>) => setDoc({ ...doc, ...patch, updatedAt: Date.now() })
  const updateLayer = (id: string, patch: Partial<ThumbLayer>) =>
    update({ layers: doc.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) })

  const addText = () => {
    const w = doc.width * 0.8
    const h = doc.height * 0.22
    const l: ThumbLayer = {
      id: newId('thl'),
      type: 'text',
      text: 'YOUR TITLE',
      fontFamily: 'Helvetica, Arial, sans-serif',
      fontSize: Math.round(doc.height * 0.14),
      weight: 800,
      color: '#efe6d8',
      outline: 0.05,
      outlineColor: '#0d0b0e',
      x: (doc.width - w) / 2,
      y: doc.height * 0.62,
      w,
      h,
      opacity: 1,
      rotation: 0,
    }
    update({ layers: [...doc.layers, l] })
    setSelectedLayer(l.id)
  }

  const addImage = (assetId: string) => {
    const w = doc.width * 0.5
    const h = doc.height * 0.6
    const l: ThumbLayer = {
      id: newId('thl'),
      type: 'image',
      assetId,
      fontFamily: 'sans-serif',
      fontSize: 16,
      weight: 400,
      color: '#ffffff',
      outline: 0,
      outlineColor: '#000',
      x: (doc.width - w) / 2,
      y: (doc.height - h) / 2,
      w,
      h,
      opacity: 1,
      rotation: 0,
    }
    update({ layers: [...doc.layers, l] })
    setSelectedLayer(l.id)
  }

  const save = () => {
    apply('Save thumbnail', (draft) => {
      draft.thumbnail = doc
    })
    notice('success', 'Thumbnail saved into the project.')
  }

  const exportImage = async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      const blob = await exportThumbnail(canvas)
      const key = `thumbs/${doc.id}-${Date.now()}.jpg`
      await putBlob(key, blob)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${project.name.replace(/[^\w-]+/g, '_')}-thumbnail.jpg`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 20_000)
      apply('Save thumbnail', (draft) => {
        draft.thumbnail = doc
        draft.overrides.thumbnailKey = key
      })
      notice('success', `Exported ${(blob.size / 1024).toFixed(0)} KB JPEG.`, 'The source image asset was left untouched.')
    } catch (error) {
      notice('error', 'Thumbnail export failed.', error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Thumbnail Studio</h2>
          <p>
            Layers are drawn to a canvas at export resolution. The checks measure the rendered pixels, including a 320 px mobile
            preview.
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={save}><Save size={13} /> Save to project</Button>
        <Button variant="primary" onClick={() => void exportImage()}><Download size={13} /> Export JPEG</Button>
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="canvas-panel" style={{ position: 'relative' }}>
            <canvas
              ref={canvasRef}
              style={{ maxHeight: '58vh', cursor: layer ? 'move' : 'default', touchAction: 'none' }}
              onPointerDown={(e) => {
                const canvas = canvasRef.current
                if (!canvas || !doc) return
                const rect = canvas.getBoundingClientRect()
                const sx = doc.width / rect.width
                const sy = doc.height / rect.height
                const x = (e.clientX - rect.left) * sx
                const y = (e.clientY - rect.top) * sy
                const hit = [...doc.layers].reverse().find((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h)
                if (!hit) return
                setSelectedLayer(hit.id)
                dragRef.current = { id: hit.id, offsetX: x - hit.x, offsetY: y - hit.y, scaleX: sx, scaleY: sy }
                canvas.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const drag = dragRef.current
                const canvas = canvasRef.current
                if (!drag || !canvas) return
                const rect = canvas.getBoundingClientRect()
                const x = (e.clientX - rect.left) * drag.scaleX - drag.offsetX
                const y = (e.clientY - rect.top) * drag.scaleY - drag.offsetY
                updateLayer(drag.id, { x: Math.round(x), y: Math.round(y) })
              }}
              onPointerUp={() => {
                dragRef.current = null
              }}
            />
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Layers</h3>
              <div className="spacer" />
              <Button size="sm" onClick={addText}><Type size={11} /> Text</Button>
              <Button
                size="sm"
                onClick={() => {
                  const asset = imageAssets[0]
                  if (!asset) {
                    notice('info', 'Import an image into the project first.')
                    return
                  }
                  addImage(asset.id)
                }}
              >
                <ImageIcon size={11} /> Image
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const l: ThumbLayer = {
                    id: newId('thl'),
                    type: 'rect',
                    fontFamily: 'sans-serif',
                    fontSize: 12,
                    weight: 400,
                    color: '#fff',
                    outline: 0,
                    outlineColor: '#000',
                    x: doc.width * 0.1,
                    y: doc.height * 0.1,
                    w: doc.width * 0.4,
                    h: doc.height * 0.08,
                    opacity: 0.6,
                    rotation: 0,
                    fill: '#5a1c28',
                  }
                  update({ layers: [...doc.layers, l] })
                  setSelectedLayer(l.id)
                }}
              >
                <Plus size={11} /> Bar
              </Button>
            </div>
            <div>
              {doc.layers.length === 0 ? (
                <div className="panel-body">
                  <p className="small muted" style={{ margin: 0 }}>No layers. Add the frame image and a short text block.</p>
                </div>
              ) : (
                [...doc.layers].reverse().map((l) => (
                  <div
                    key={l.id}
                    className="list-row"
                    style={{ cursor: 'pointer', background: selectedLayer === l.id ? '#221b21' : undefined }}
                    onClick={() => setSelectedLayer(l.id)}
                  >
                    <Layers size={12} opacity={0.6} />
                    <span className="small truncate" style={{ flex: 1 }}>
                      {l.type === 'text' ? l.text : l.type === 'image' ? imageAssets.find((a) => a.id === l.assetId)?.name ?? 'Image' : 'Bar'}
                    </span>
                    <span className="tiny muted mono">{l.type}</span>
                    <button
                      className="iconbtn"
                      onClick={() => {
                        update({ layers: doc.layers.filter((x) => x.id !== l.id) })
                        if (selectedLayer === l.id) setSelectedLayer(null)
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Mobile preview · 320 px</h3>
            </div>
            <div className="panel-body">
              <canvas ref={smallRef} style={{ width: 200, borderRadius: 4, border: '1px solid var(--line)' }} />
            </div>
          </div>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Document</h3>
            </div>
            <div className="panel-body stack-8">
              <Field label="Size preset">
                <Select
                  value={PRESETS.find((p) => p.width === doc.width && p.height === doc.height)?.id ?? 'custom'}
                  options={[...PRESETS.map((p) => ({ value: p.id, label: p.name })), { value: 'custom', label: 'Custom' }]}
                  onChange={(v) => {
                    const preset = PRESETS.find((p) => p.id === v)
                    if (!preset) return
                    const scaleX = preset.width / doc.width
                    const scaleY = preset.height / doc.height
                    update({
                      width: preset.width,
                      height: preset.height,
                      layers: doc.layers.map((l) => ({
                        ...l,
                        x: Math.round(l.x * scaleX),
                        y: Math.round(l.y * scaleY),
                        w: Math.round(l.w * scaleX),
                        h: Math.round(l.h * scaleY),
                        fontSize: Math.round(l.fontSize * scaleY),
                      })),
                    })
                  }}
                />
              </Field>
              <Field label="Background">
                <input type="color" value={doc.background} onChange={(e) => update({ background: e.target.value })} />
              </Field>
              <span className="tiny muted">{doc.width}×{doc.height} · {doc.layers.length} layers</span>
            </div>
          </div>

          {layer ? (
            <div className="panel">
              <div className="panel-head">
                <h3>Selected layer</h3>
              </div>
              <div className="panel-body stack-8">
                {layer.type === 'text' ? (
                  <>
                    <Field label="Text">
                      <textarea className="textarea" rows={2} value={layer.text ?? ''} onChange={(e) => updateLayer(layer.id, { text: e.target.value })} />
                    </Field>
                    <Field label="Font">
                      <Select
                        value={layer.fontFamily}
                        options={[
                          { value: 'Helvetica, Arial, sans-serif', label: 'Helvetica' },
                          { value: 'Impact, sans-serif', label: 'Impact' },
                          { value: 'Georgia, serif', label: 'Georgia' },
                          { value: 'Tahoma, "Segoe UI", sans-serif', label: 'Tahoma' },
                        ]}
                        onChange={(v) => updateLayer(layer.id, { fontFamily: v })}
                      />
                    </Field>
                    <div className="grid two">
                      <Field label="Size">
                        <input className="input" type="number" value={layer.fontSize} onChange={(e) => updateLayer(layer.id, { fontSize: Math.max(8, Number(e.target.value)) })} />
                      </Field>
                      <Field label="Weight">
                        <Select
                          value={String(layer.weight)}
                          options={['400', '600', '700', '800', '900'].map((w) => ({ value: w, label: w }))}
                          onChange={(v) => updateLayer(layer.id, { weight: Number(v) })}
                        />
                      </Field>
                    </div>
                    <div className="row">
                      <Field label="Colour">
                        <input type="color" value={layer.color} onChange={(e) => updateLayer(layer.id, { color: e.target.value })} />
                      </Field>
                      <Field label="Outline">
                        <input type="color" value={layer.outlineColor} onChange={(e) => updateLayer(layer.id, { outlineColor: e.target.value })} />
                      </Field>
                      <Field label="Outline width">
                        <input className="input" type="number" step={0.01} min={0} max={0.2} value={layer.outline} onChange={(e) => updateLayer(layer.id, { outline: Number(e.target.value) })} />
                      </Field>
                    </div>
                  </>
                ) : layer.type === 'image' ? (
                  <Field label="Image asset">
                    <Select
                      value={layer.assetId ?? ''}
                      options={imageAssets.map((a) => ({ value: a.id, label: a.name }))}
                      onChange={(v) => updateLayer(layer.id, { assetId: v })}
                    />
                  </Field>
                ) : (
                  <Field label="Bar colour">
                    <input type="color" value={layer.fill ?? '#5a1c28'} onChange={(e) => updateLayer(layer.id, { fill: e.target.value })} />
                  </Field>
                )}
                <div className="grid two">
                  <Field label="X"><input className="input" type="number" value={Math.round(layer.x)} onChange={(e) => updateLayer(layer.id, { x: Number(e.target.value) })} /></Field>
                  <Field label="Y"><input className="input" type="number" value={Math.round(layer.y)} onChange={(e) => updateLayer(layer.id, { y: Number(e.target.value) })} /></Field>
                  <Field label="Width"><input className="input" type="number" value={Math.round(layer.w)} onChange={(e) => updateLayer(layer.id, { w: Math.max(10, Number(e.target.value)) })} /></Field>
                  <Field label="Height"><input className="input" type="number" value={Math.round(layer.h)} onChange={(e) => updateLayer(layer.id, { h: Math.max(10, Number(e.target.value)) })} /></Field>
                </div>
                <Field label={`Opacity ${Math.round(layer.opacity * 100)}%`}>
                  <input type="range" min={0.05} max={1} step={0.01} value={layer.opacity} onChange={(e) => updateLayer(layer.id, { opacity: Number(e.target.value) })} />
                </Field>
              </div>
            </div>
          ) : null}

          <div className="panel">
            <div className="panel-head">
              <h3>Readability checks</h3>
              <div className="spacer" />
              <Badge tone={checks.every((c) => c.status === 'pass') ? 'ok' : checks.some((c) => c.status === 'fail') ? 'err' : 'warn'}>
                {checks.filter((c) => c.status === 'pass').length}/{checks.length} pass
              </Badge>
            </div>
            <div className="panel-body stack-8">
              {checks.map((c) => (
                <div key={c.id} className="check-row">
                  <span className={`dot ${c.status === 'pass' ? 'ok' : c.status === 'warn' ? 'warn' : 'err'}`} />
                  <div>
                    <div className="small">{c.label}</div>
                    <div className="tiny muted">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

