import { useState } from 'react'
import { ChevronDown, ChevronRight, Diamond, Plus, Trash2 } from 'lucide-react'
import { useStudio } from '../../store/studio'
import type { Clip, EffectInstance, KeyframeProp, TextStyle, TransitionType, WatermarkStyle } from '../../core/model'
import { assetById, clipById, defaultText, defaultWatermark } from '../../core/model'
import { EFFECTS, effectByType, makeEffect, upsertKey, valueAt } from '../../core/effects'
import * as ops from '../../core/ops'
import { Button, Field, Select, Slider, NumberInput } from '../ui'
import { formatTimecode, clamp, secToTicks, ticksToSec } from '../../core/time'

const SEC_TO_TICKS = 90_000
const fadeSeconds = (ticks: number): number => Math.round(ticksToSec(ticks) * 100) / 100

const TRANSITIONS: { value: TransitionType; label: string }[] = [
  { value: 'crossfade', label: 'Crossfade' },
  { value: 'fade-black', label: 'Fade from black' },
  { value: 'wipe', label: 'Wipe' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'glitch', label: 'Glitch' },
]

const KEY_PROPS: { prop: KeyframeProp; label: string }[] = [
  { prop: 'opacity', label: 'Opacity' },
  { prop: 'scale', label: 'Scale' },
  { prop: 'x', label: 'Position X' },
  { prop: 'y', label: 'Position Y' },
  { prop: 'rotation', label: 'Rotation' },
]

export default function Inspector() {
  const project = useStudio((s) => s.project)
  const selectedIds = useStudio((s) => s.selectedClipIds)
  const playhead = useStudio((s) => s.playhead)
  const apply = useStudio((s) => s.apply)
  const [open, setOpen] = useState<Record<string, boolean>>({
    clip: true,
    transform: true,
    audio: false,
    effects: true,
    text: true,
    watermark: true,
    keys: false,
    markers: false,
    sequence: false,
  })

  if (!project) return null
  const found = selectedIds.length ? clipById(project, selectedIds[0]) : null
  const clip = found?.clip ?? null
  const local = clip ? clamp(playhead - clip.start, 0, clip.duration) : 0
  const asset = clip ? assetById(project, clip.assetId) : undefined

  const update = (label: string, fn: (c: Clip) => void) => {
    if (!clip) return
    apply(label, (draft) => {
      const target = clipById(draft, clip.id)
      if (target) fn(target.clip)
    })
  }

  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }))

  const addEffect = (type: string) => {
    const fx = makeEffect(type)
    if (!fx || !clip) return
    update('Add effect', (c) => c.effects.push(fx))
  }

  const setParam = (fxId: string, key: string, value: number | string | boolean) => {
    update('Adjust effect', (c) => {
      const fx = c.effects.find((f) => f.id === fxId)
      if (fx) fx.params[key] = value
    })
  }

  return (
    <div className="inspector">
      <Section id="clip" title={clip ? 'Clip' : 'Nothing selected'} open={open.clip} onToggle={toggle}>
        {clip ? (
          <>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small truncate" style={{ maxWidth: 170 }}>
                {clip.label}
              </span>
              <span className="badge">{clip.kind}</span>
            </div>
            <div className="tiny muted mono">
              {formatTimecode(clip.start, project.sequence.fps)} → {formatTimecode(clip.start + clip.duration, project.sequence.fps)}
            </div>
            <div className="row">
              <Field label="Start">
                <NumberInput
                  value={Math.round(clip.start / SEC_TO_TICKS * 100) / 100}
                  step={0.1}
                  min={0}
                  suffix="s"
                  onChange={(v) => update('Set clip start', (c) => { c.start = Math.max(0, Math.round(v * SEC_TO_TICKS)) })}
                />
              </Field>
              <Field label="Duration">
                <NumberInput
                  value={Math.round((clip.duration / SEC_TO_TICKS) * 100) / 100}
                  step={0.1}
                  min={0.05}
                  suffix="s"
                  onChange={(v) => update('Set clip duration', (c) => { c.duration = Math.max(1000, Math.round(v * SEC_TO_TICKS)) })}
                />
              </Field>
            </div>
            <Slider
              label="Speed"
              value={clip.speed}
              min={0.25}
              max={4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => update('Set speed', (c) => { c.speed = v })}
            />
            <div className="row wrap">
              <Button size="sm" variant={clip.reversed ? 'primary' : 'default'} onClick={() => update('Reverse clip', (c) => { c.reversed = !c.reversed })}>
                Reverse
              </Button>
              <Button size="sm" variant={clip.frozen ? 'primary' : 'default'} onClick={() => update('Freeze frame', (c) => { c.frozen = !c.frozen })}>
                Freeze
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  if (!clip) return
                  const id = clip.id
                  apply('Duplicate clip', (draft) => {
                    ops.duplicateClip(draft, id)
                  })
                }}
                title="Duplicate this clip after itself"
              >
                Duplicate
              </Button>
            </div>
            <div className="row">
              <Field label="Fade in">
                <NumberInput value={fadeSeconds(clip.fadeIn)} min={0} max={30} step={0.1} suffix="s" onChange={(v) => update('Fade in', (c) => { c.fadeIn = secToTicks(v) })} />
              </Field>
              <Field label="Fade out">
                <NumberInput value={fadeSeconds(clip.fadeOut)} min={0} max={30} step={0.1} suffix="s" onChange={(v) => update('Fade out', (c) => { c.fadeOut = secToTicks(v) })} />
              </Field>
            </div>
            <Field label="Transition in">
              <Select
                value={clip.transition?.type ?? 'none'}
                options={[{ value: 'none', label: 'None' }, ...TRANSITIONS]}
                onChange={(v) =>
                  update('Set transition', (c) => {
                    c.transition = v === 'none' ? null : { type: v as TransitionType, duration: Math.round(0.5 * SEC_TO_TICKS), direction: 'left' }
                  })
                }
              />
            </Field>
            {clip.transition ? (
              <Slider
                label="Transition duration"
                value={clip.transition.duration / SEC_TO_TICKS}
                min={0.1}
                max={3}
                step={0.05}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={(v) => update('Transition duration', (c) => { if (c.transition) c.transition.duration = Math.round(v * SEC_TO_TICKS) })}
              />
            ) : null}
            {asset ? (
              <div className="tiny muted">
                {asset.width}×{asset.height}
                {asset.fps ? ` · ${asset.fps} fps` : ''} · {asset.mime || 'unknown type'}
              </div>
            ) : null}
          </>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Select a clip on the timeline to edit its transform, audio and effects. Drag a clip body to move it, drag an edge to trim.
          </p>
        )}
      </Section>

      {clip ? (
        <>
          <Section id="transform" title="Transform & crop" open={open.transform} onToggle={toggle}>
            <Slider label="Opacity" value={valueAt(clip, 'opacity', local, clip.opacity)} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => update('Opacity', (c) => { c.opacity = v })} />
            <Slider label="Scale" value={valueAt(clip, 'scale', local, clip.transform.scale)} min={0.05} max={4} step={0.01} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => update('Scale', (c) => { c.transform.scale = v })} />
            <Slider label="Position X" value={valueAt(clip, 'x', local, clip.transform.x)} min={-1.5} max={1.5} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => update('Position X', (c) => { c.transform.x = v })} />
            <Slider label="Position Y" value={valueAt(clip, 'y', local, clip.transform.y)} min={-1.5} max={1.5} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => update('Position Y', (c) => { c.transform.y = v })} />
            <Slider label="Rotation" value={valueAt(clip, 'rotation', local, clip.transform.rotation)} min={-180} max={180} step={1} unit="°" onChange={(v) => update('Rotation', (c) => { c.transform.rotation = v })} />
            <div className="label">Crop</div>
            <div className="grid two">
              {(['x', 'y', 'w', 'h'] as const).map((k) => (
                <Field key={k} label={k.toUpperCase()}>
                  <NumberInput
                    value={clip.transform.crop[k]}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => update('Crop', (c) => {
                      c.transform.crop[k] = clamp(v, 0, 1)
                      if (k === 'x') c.transform.crop.w = Math.min(c.transform.crop.w, 1 - v)
                      if (k === 'y') c.transform.crop.h = Math.min(c.transform.crop.h, 1 - v)
                      if (k === 'w') c.transform.crop.w = clamp(v, 0.05, 1 - c.transform.crop.x)
                      if (k === 'h') c.transform.crop.h = clamp(v, 0.05, 1 - c.transform.crop.y)
                    })}
                  />
                </Field>
              ))}
            </div>
            <Button size="sm" onClick={() => update('Reset transform', (c) => { c.transform.crop = { x: 0, y: 0, w: 1, h: 1 }; c.transform.scale = 1; c.transform.x = 0; c.transform.y = 0 })}>
              Reset crop & position
            </Button>
          </Section>

          <Section id="audio" title="Audio" open={open.audio} onToggle={toggle}>
            <Slider label="Clip volume" value={clip.volume} min={0} max={2} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => update('Clip volume', (c) => { c.volume = v })} />
            <Field label="Audio effect">
              <Select
                value=""
                options={[{ value: '', label: 'Add…' }, ...EFFECTS.filter((e) => e.category === 'Audio').map((e) => ({ value: e.type, label: e.name }))]}
                onChange={(v) => v && addEffect(v)}
              />
            </Field>
            <p className="tiny muted" style={{ margin: 0 }}>
              Audio effects are applied in the export mixer, not on the preview element. Gate and EQ are sample-exact offline.
            </p>
          </Section>

          <Section id="effects" title={`Effects (${clip.effects.length})`} open={open.effects} onToggle={toggle}>
            <Field label="Add effect">
              <Select
                value=""
                options={[
                  { value: '', label: 'Choose an effect…' },
                  ...EFFECTS.filter((e) => e.category !== 'Audio').map((e) => ({ value: e.type, label: `${e.name} · ${e.category}` })),
                ]}
                onChange={(v) => v && addEffect(v)}
              />
            </Field>
            {clip.effects.filter((fx) => effectByType(fx.type)?.category !== 'Audio').map((fx) => (
              <EffectEditor key={fx.id} fx={fx} onChange={setParam} onToggle={() => update('Toggle effect', (c) => { const f = c.effects.find((e) => e.id === fx.id); if (f) f.enabled = !f.enabled })} onRemove={() => update('Remove effect', (c) => { c.effects = c.effects.filter((e) => e.id !== fx.id) })} />
            ))}
          </Section>

          {clip.kind === 'text' && clip.text ? (
            <Section id="text" title="Text" open={open.text} onToggle={toggle}>
              <TextEditor style={clip.text} onChange={(patch) => update('Edit text', (c) => { if (c.text) Object.assign(c.text, patch) })} />
            </Section>
          ) : null}

          {clip.kind === 'watermark' && clip.watermark ? (
            <Section id="watermark" title="Watermark" open={open.watermark} onToggle={toggle}>
              <WatermarkEditor style={clip.watermark} usesImage={Boolean(clip.assetId)} onChange={(patch) => update('Edit watermark', (c) => { if (c.watermark) Object.assign(c.watermark, patch) })} />
            </Section>
          ) : null}

          <Section id="keys" title={`Keyframes (${clip.keyframes.reduce((n, k) => n + k.keys.length, 0)})`} open={open.keys} onToggle={toggle}>
            <p className="tiny muted" style={{ margin: 0 }}>
              Keys are placed at the playhead ({formatTimecode(playhead, project.sequence.fps)}) and interpolate linearly.
            </p>
            {KEY_PROPS.map(({ prop, label }) => {
              const current = valueAt(clip, prop, local, prop === 'scale' ? clip.transform.scale : prop === 'opacity' ? clip.opacity : prop === 'rotation' ? clip.transform.rotation : clip.transform[prop])
              const track = clip.keyframes.find((k) => k.property === prop)
              return (
                <div key={prop} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">{label}</span>
                  <div className="row" style={{ gap: 4 }}>
                    <span className="tiny muted mono">{track ? `${track.keys.length} keys` : 'none'}</span>
                    <Button size="sm" onClick={() => update(`Key ${label}`, (c) => upsertKey(c, prop, local, current))} title="Add keyframe at playhead">
                      <Diamond size={11} /> Add
                    </Button>
                    {track ? (
                      <Button size="sm" variant="ghost" onClick={() => update(`Clear ${label}`, (c) => { c.keyframes = c.keyframes.filter((k) => k.property !== prop) })} title="Remove all keys for this property">
                        <Trash2 size={11} />
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </Section>
        </>
      ) : null}

      <Section id="markers" title={`Markers (${project.markers.length})`} open={open.markers} onToggle={toggle}>
        {project.markers.length === 0 ? (
          <p className="tiny muted" style={{ margin: 0 }}>
            No markers. Add chapter, route or ending markers from the timeline toolbar; they feed the SEO chapter generator.
          </p>
        ) : (
          project.markers.map((m) => (
            <div key={m.id} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small truncate" style={{ maxWidth: 150 }}>
                <span className="dot" style={{ background: m.color, marginRight: 6 }} />
                {m.label}
              </span>
              <div className="row" style={{ gap: 3 }}>
                <span className="tiny mono muted">{formatTimecode(m.ticks, project.sequence.fps, false)}</span>
                <button className="iconbtn" onClick={() => useStudio.getState().removeMarker(m.id)} title="Remove marker">
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
          ))
        )}
      </Section>

      <Section id="sequence" title="Sequence" open={open.sequence} onToggle={toggle}>
        <div className="tiny muted">
          {project.sequence.width}×{project.sequence.height} · {project.sequence.fps} fps · {project.sequence.sampleRate / 1000} kHz
        </div>
        <div className="tiny muted">
          {project.sequence.tracks.length} tracks · {project.sequence.tracks.reduce((n, t) => n + t.clips.length, 0)} clips · {project.assets.length} assets
        </div>
      </Section>
    </div>
  )
}

function Section({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  open: boolean
  onToggle: (id: string) => void
  children: React.ReactNode
}) {
  return (
    <div className="inspector-section">
      <div className="head" onClick={() => onToggle(id)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <h4>{title}</h4>
      </div>
      {open ? <div className="body">{children}</div> : null}
    </div>
  )
}

function EffectEditor({
  fx,
  onChange,
  onToggle,
  onRemove,
}: {
  fx: EffectInstance
  onChange: (fxId: string, key: string, value: number | string | boolean) => void
  onToggle: () => void
  onRemove: () => void
}) {
  const def = effectByType(fx.type)
  const [expanded, setExpanded] = useState(true)
  if (!def) return null
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 5, padding: 8, display: 'grid', gap: 6 }}>
      <div className="row" style={{ gap: 6 }}>
        <button className="iconbtn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <span className="small" style={{ flex: 1 }}>{def.name}</span>
        <Button size="sm" variant={fx.enabled ? 'primary' : 'default'} onClick={onToggle}>
          {fx.enabled ? 'On' : 'Off'}
        </Button>
        <button className="iconbtn" onClick={onRemove} title="Remove effect">
          <Trash2 size={11} />
        </button>
      </div>
      {expanded
        ? def.params.map((p) => {
            const value = fx.params[p.key] ?? p.default
            if (p.type === 'range') {
              return (
                <Slider
                  key={p.key}
                  label={p.label}
                  value={Number(value)}
                  min={p.min ?? 0}
                  max={p.max ?? 1}
                  step={p.step ?? 0.01}
                  unit={p.unit}
                  format={(v) => `${Math.round(v * 100) / 100}${p.unit ?? ''}`}
                  onChange={(v) => onChange(fx.id, p.key, v)}
                />
              )
            }
            return null
          })
        : null}
      <span className="tiny muted">{def.description}</span>
    </div>
  )
}

function TextEditor({ style, onChange }: { style: TextStyle; onChange: (patch: Partial<TextStyle>) => void }) {
  return (
    <>
      <Field label="Content">
        <textarea className="textarea" value={style.content} rows={3} onChange={(e) => onChange({ content: e.target.value })} />
      </Field>
      <div className="grid two">
        <Field label="Font size">
          <NumberInput value={style.fontSize} min={0.01} max={0.5} step={0.005} onChange={(v) => onChange({ fontSize: v })} />
        </Field>
        <Field label="Weight">
          <Select
            value={String(style.weight)}
            options={[
              { value: '300', label: 'Light' },
              { value: '400', label: 'Regular' },
              { value: '600', label: 'Semi bold' },
              { value: '700', label: 'Bold' },
              { value: '800', label: 'Black' },
            ]}
            onChange={(v) => onChange({ weight: Number(v) })}
          />
        </Field>
      </div>
      <Field label="Font family">
        <Select
          value={style.fontFamily}
          options={[
            { value: 'Georgia, serif', label: 'Georgia (serif)' },
            { value: 'Helvetica, Arial, sans-serif', label: 'Helvetica (sans)' },
            { value: 'Tahoma, "Segoe UI", sans-serif', label: 'Tahoma (RTL friendly)' },
            { value: '"Times New Roman", serif', label: 'Times' },
            { value: 'Impact, sans-serif', label: 'Impact' },
          ]}
          onChange={(v) => onChange({ fontFamily: v })}
        />
      </Field>
      <div className="row">
        <Field label="Colour">
          <input type="color" value={style.color} onChange={(e) => onChange({ color: e.target.value })} />
        </Field>
        <Field label="Outline">
          <input type="color" value={style.outlineColor} onChange={(e) => onChange({ outlineColor: e.target.value })} />
        </Field>
        <Field label="Align">
          <Select
            value={style.align}
            options={[
              { value: 'left', label: 'Left' },
              { value: 'center', label: 'Center' },
              { value: 'right', label: 'Right' },
            ]}
            onChange={(v) => onChange({ align: v })}
          />
        </Field>
      </div>
      <Slider label="Outline width" value={style.outline} min={0} max={0.2} step={0.005} format={(v) => v.toFixed(3)} onChange={(v) => onChange({ outline: v })} />
      <Slider label="Shadow" value={style.shadow} min={0} max={0.5} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => onChange({ shadow: v })} />
      <div className="row wrap">
        <Button size="sm" variant={style.rtl ? 'primary' : 'default'} onClick={() => onChange({ rtl: !style.rtl })}>
          RTL
        </Button>
        <Button size="sm" variant={style.uppercase ? 'primary' : 'default'} onClick={() => onChange({ uppercase: !style.uppercase })}>
          UPPERCASE
        </Button>
        <Button size="sm" onClick={() => onChange({ ...defaultText(style.content) })}>
          Reset style
        </Button>
      </div>
    </>
  )
}

function WatermarkEditor({ style, usesImage, onChange }: { style: WatermarkStyle; usesImage: boolean; onChange: (patch: Partial<WatermarkStyle>) => void }) {
  return (
    <>
      <div className="tiny muted">
        {usesImage ? 'Image watermark (asset logo)' : 'Text watermark'}
      </div>
      {!usesImage ? (
        <Field label="Text">
          <input className="input" value={style.text} onChange={(e) => onChange({ text: e.target.value })} />
        </Field>
      ) : null}
      <Slider label="Width" value={style.width} min={0.03} max={0.6} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onChange({ width: v })} />
      <Field label="Anchor">
        <Select
          value={style.anchor}
          options={[
            { value: 'tl', label: 'Top left' },
            { value: 'tc', label: 'Top centre' },
            { value: 'tr', label: 'Top right' },
            { value: 'ml', label: 'Middle left' },
            { value: 'mc', label: 'Centre' },
            { value: 'mr', label: 'Middle right' },
            { value: 'bl', label: 'Bottom left' },
            { value: 'bc', label: 'Bottom centre' },
            { value: 'br', label: 'Bottom right' },
          ]}
          onChange={(v) => onChange({ anchor: v })}
        />
      </Field>
      <Slider label="Margin" value={style.margin} min={0} max={0.2} step={0.005} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onChange({ margin: v })} />
      <Slider label="Opacity" value={style.opacity} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onChange({ opacity: v })} />
      <div className="row">
        <Field label="Fade in">
          <NumberInput value={style.fadeIn / SEC_TO_TICKS} min={0} max={10} step={0.1} suffix="s" onChange={(v) => onChange({ fadeIn: Math.round(v * SEC_TO_TICKS) })} />
        </Field>
        <Field label="Fade out">
          <NumberInput value={style.fadeOut / SEC_TO_TICKS} min={0} max={10} step={0.1} suffix="s" onChange={(v) => onChange({ fadeOut: Math.round(v * SEC_TO_TICKS) })} />
        </Field>
      </div>
      <div className="row">
        <Field label="Colour">
          <input type="color" value={style.color} onChange={(e) => onChange({ color: e.target.value })} />
        </Field>
        <Button size="sm" onClick={() => onChange({ ...defaultWatermark() })}>
          Reset
        </Button>
        <Button size="sm" onClick={() => useStudio.getState().notice('info', 'Use + New in Branding Studio to save a preset.')}>
          <Plus size={11} /> Presets
        </Button>
      </div>
    </>
  )
}
