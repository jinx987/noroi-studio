import { useMemo, useState } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field } from '../ui'
import { clipById, type Project } from '../../core/model'
import { EFFECTS, effectByType, type EffectDef } from '../../core/effects'
import { secToTicks } from '../../core/time'
import type { Workspace } from '../App'

interface Preset {
  id: string
  name: string
  description: string
  effects: { type: string; params?: Record<string, number> }[]
}

const HORROR_PRESETS: Preset[] = [
  {
    id: 'vhs',
    name: 'VHS tape',
    description: 'Tape wobble, chroma bleed and scanlines with a soft contrast lift.',
    effects: [
      { type: 'vhs', params: { amount: 0.6, lines: 3 } },
      { type: 'chromatic', params: { amount: 2.5 } },
      { type: 'grain', params: { amount: 0.16 } },
      { type: 'contrast', params: { amount: 1.08 } },
    ],
  },
  {
    id: 'found-footage',
    name: 'Found footage',
    description: 'Grain, vignette and a slight desaturation, no lines.',
    effects: [
      { type: 'grain', params: { amount: 0.28 } },
      { type: 'vignette', params: { amount: 0.55 } },
      { type: 'desaturate-atmosphere', params: { amount: 0.45 } },
    ],
  },
  {
    id: 'broken-light',
    name: 'Flickering light',
    description: 'Unstable lamp with a glitch tear every few seconds.',
    effects: [
      { type: 'flicker', params: { amount: 0.22, rate: 9 } },
      { type: 'glitch', params: { amount: 0.18, rate: 3 } },
      { type: 'vignette', params: { amount: 0.45 } },
    ],
  },
  {
    id: 'dark-cinema',
    name: 'Dark cinematic',
    description: 'Crushed blacks, warm highlights and a heavy vignette.',
    effects: [{ type: 'dark-cinematic', params: { amount: 0.7 } }, { type: 'grain', params: { amount: 0.1 } }],
  },
  {
    id: 'distorted',
    name: 'Analog distortion',
    description: 'Chromatic edges and horizontal tearing for edited scares.',
    effects: [
      { type: 'chromatic', params: { amount: 6, angle: 90 } },
      { type: 'glitch', params: { amount: 0.4, rate: 5, bands: 14 } },
      { type: 'contrast', params: { amount: 1.16 } },
    ],
  },
]

const TRANSITIONS = [
  { type: 'crossfade', label: 'Crossfade', note: 'Blends the outgoing clip into this one over the transition window.' },
  { type: 'fade-black', label: 'Fade from black', note: 'Rises from black.' },
  { type: 'wipe', label: 'Wipe', note: 'Reveals the clip from one edge.' },
  { type: 'zoom', label: 'Zoom', note: 'Scales in while fading.' },
  { type: 'glitch', label: 'Glitch', note: 'RGB tear plus a fast cut.' },
]

export default function Effects({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const selectedIds = useStudio((s) => s.selectedClipIds)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)
  const [category, setCategory] = useState<'All' | 'Color' | 'Visual'>('All')
  const [transitionDuration, setTransitionDuration] = useState(0.5)

  const selected = project && selectedIds.length ? clipById(project, selectedIds[0]) : null
  const list = useMemo(() => EFFECTS.filter((e) => e.category !== 'Audio' && (category === 'All' || e.category === category)), [category])

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to grade and add effects.
        </EmptyState>
      </div>
    )
  }

  const addEffect = (def: EffectDef, overrides?: Record<string, number>) => {
    if (!selected) {
      notice('warning', 'Select a clip first.', 'Effects are attached to clips, so the timeline needs a selection.')
      return
    }
    const clipId = selected.clip.id
    apply(`Add ${def.name}`, (draft) => {
      const target = clipById(draft, clipId)
      if (!target) return
      target.clip.effects.push({
        id: `fx_${Math.random().toString(36).slice(2, 10)}`,
        type: def.type,
        enabled: true,
        params: { ...Object.fromEntries(def.params.map((p) => [p.key, p.default])), ...(overrides ?? {}) },
      })
    })
  }

  const applyPreset = (preset: Preset) => {
    if (!selected) {
      notice('warning', 'Select a clip first.')
      return
    }
    const clipId = selected.clip.id
    apply(`Apply “${preset.name}”`, (draft: Project) => {
      const target = clipById(draft, clipId)
      if (!target) return
      for (const item of preset.effects) {
        const def = effectByType(item.type)
        if (!def) continue
        target.clip.effects.push({
          id: `fx_${Math.random().toString(36).slice(2, 10)}`,
          type: item.type,
          enabled: true,
          params: { ...Object.fromEntries(def.params.map((p) => [p.key, p.default])), ...(item.params ?? {}) },
        })
      }
    })
    notice('success', `“${preset.name}” added to ${selected.clip.label}.`, 'Every parameter is editable in the inspector.')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Effects & Colour</h2>
          <p>
            Effects are ordered, stackable and non-destructive; the compositor applies them identically in preview and export.
            {selected ? ` Editing ${selected.clip.label}.` : ' Select a clip in the editor to attach effects.'}
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={() => go('editor')}>Open editor</Button>
      </div>

      <div className="row wrap" style={{ marginBottom: 12 }}>
        <div className="seg">
          {(['All', 'Color', 'Visual'] as const).map((c) => (
            <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="spacer" />
        {selected ? <Badge tone="ok">Target: {selected.clip.label}</Badge> : <Badge tone="warn">No clip selected</Badge>}
      </div>

      <div className="grid three" style={{ marginBottom: 18 }}>
        {list.map((def) => (
          <div key={def.type} className="card" style={{ display: 'grid', gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small" style={{ fontWeight: 600 }}>{def.name}</span>
              <Badge>{def.category}</Badge>
            </div>
            <span className="tiny muted">{def.description}</span>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="tiny muted">{def.params.map((p) => p.label).join(' · ') || 'no parameters'}</span>
              <Button size="sm" onClick={() => addEffect(def)} disabled={!selected}>
                <Plus size={11} /> Add
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="split-2">
        <div className="panel">
          <div className="panel-head">
            <h3>Horror & gameplay presets</h3>
            <div className="spacer" />
            <Badge>{HORROR_PRESETS.length}</Badge>
          </div>
          <div>
            {HORROR_PRESETS.map((preset) => (
              <div key={preset.id} className="list-row" style={{ alignItems: 'flex-start' }}>
                <Sparkles size={14} style={{ marginTop: 3, opacity: 0.7 }} />
                <div style={{ flex: 1 }}>
                  <div className="small">{preset.name}</div>
                  <div className="tiny muted">{preset.description}</div>
                  <div className="tiny mono muted" style={{ marginTop: 2 }}>
                    {preset.effects.map((e) => effectByType(e.type)?.name ?? e.type).join(' + ')}
                  </div>
                </div>
                <Button size="sm" onClick={() => applyPreset(preset)} disabled={!selected}>
                  Apply
                </Button>
              </div>
            ))}
          </div>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Transitions</h3>
            </div>
            <div className="panel-body stack-8">
              <Field label="Duration">
                <div className="row">
                  <input
                    type="range"
                    min={0.1}
                    max={2}
                    step={0.05}
                    value={transitionDuration}
                    onChange={(e) => setTransitionDuration(Number(e.target.value))}
                  />
                  <span className="tiny mono">{transitionDuration.toFixed(2)}s</span>
                </div>
              </Field>
              {TRANSITIONS.map((t) => (
                <div key={t.type} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ flex: 1 }}>
                    <div className="small">{t.label}</div>
                    <div className="tiny muted">{t.note}</div>
                  </div>
                  <Button
                    size="sm"
                    disabled={!selected}
                    onClick={() => {
                      if (!selected) return
                      const clipId = selected.clip.id
                      apply(`Transition: ${t.label}`, (draft) => {
                        const target = clipById(draft, clipId)
                        if (!target) return
                        target.clip.transition = {
                          type: t.type as 'crossfade',
                          duration: secToTicks(transitionDuration),
                          direction: 'left',
                        }
                      })
                    }}
                  >
                    Set
                  </Button>
                </div>
              ))}
              <p className="tiny muted" style={{ margin: 0 }}>
                Transitions are a property of the incoming clip, so trimming or moving it keeps the effect attached. Crossfade
                keeps painting the previous clip on the same track for the overlap.
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Not built yet</h3>
            </div>
            <div className="panel-body stack-8 tiny muted">
              <p style={{ margin: 0 }}>
                Curves, colour wheels, LUT (.cube) loading and sharpening are not implemented. Tone work uses the slider-based
                effects (exposure, contrast, shadows, highlights, temperature, tint) which are real operations in the
                compositor; a curve editor needs a per-channel lookup-table pipeline that does not exist here yet.
              </p>
              <p style={{ margin: 0 }}>Sharpening is deliberately absent rather than approximated by contrast, which would lie about what it does.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
