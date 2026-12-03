import { useEffect, useMemo, useState } from 'react'
import { Palette, Plus, Trash2 } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Modal, Select, Slider } from '../ui'
import { defaultWatermark, type BrandingProfile, type WatermarkStyle } from '../../core/model'
import * as ops from '../../core/ops'
import { newId } from '../../core/ids'
import { ticksToSec } from '../../core/time'
import type { Workspace } from '../App'

const BRAND_TEMPLATES: {
  id: string
  name: string
  description: string
  colors: [string, string, string]
  watermark: Partial<WatermarkStyle>
}[] = [
  { id: 'gameplay', name: 'Gameplay channel', description: 'Bottom-right wordmark, cream on charcoal.', colors: ['#c25a68', '#141215', '#efe6d8'], watermark: { anchor: 'br', width: 0.16, opacity: 0.85 } },
  { id: 'horror', name: 'Horror channel', description: 'Small, dim mark in the bottom-left so it never fights the frame.', colors: ['#7a2434', '#0d0b0e', '#d8cdbd'], watermark: { anchor: 'bl', width: 0.12, opacity: 0.6 } },
  { id: 'vn', name: 'Visual novel', description: 'Top-right mark, full opacity, wide.', colors: ['#6c5180', '#17131a', '#efe6d8'], watermark: { anchor: 'tr', width: 0.2, opacity: 0.9 } },
  { id: 'nocommentary', name: 'No commentary', description: 'Minimal single-line mark, no fades.', colors: ['#6f8fae', '#101215', '#e6edf2'], watermark: { anchor: 'tr', width: 0.1, opacity: 0.5, fadeIn: 0, fadeOut: 0 } },
  { id: 'shorts', name: 'Shorts', description: 'Centred-bottom mark sized for vertical video.', colors: ['#c25a68', '#12100f', '#ffffff'], watermark: { anchor: 'bc', width: 0.26, opacity: 0.8, margin: 0.09 } },
  { id: 'intro', name: 'Video intro', description: 'Large opening title block.', colors: ['#c9a227', '#141215', '#efe6d8'], watermark: { anchor: 'mc', width: 0.34, opacity: 1 } },
  { id: 'outro', name: 'Video outro', description: 'Bottom-centre closing mark with subscribe space above.', colors: ['#efe6d8', '#141215', '#c25a68'], watermark: { anchor: 'bc', width: 0.22, opacity: 0.9 } },
]

function blankProfile(name: string): BrandingProfile {
  return {
    id: newId('brd'),
    name,
    logoAssetId: null,
    watermark: defaultWatermark(),
    colors: ['#c25a68', '#141215', '#efe6d8'],
    font: 'Helvetica, Arial, sans-serif',
    introAssetId: null,
    outroAssetId: null,
    subscribeAssetId: null,
    socialHandles: '',
    textStyle: { fontFamily: 'Helvetica, Arial, sans-serif', color: '#efe6d8', weight: 600 },
    created: Date.now(),
  }
}

export default function Branding({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const branding = useStudio((s) => s.branding)
  const saveBrandingProfile = useStudio((s) => s.saveBrandingProfile)
  const removeBrandingProfile = useStudio((s) => s.removeBrandingProfile)
  const apply = useStudio((s) => s.apply)
  const notice = useStudio((s) => s.notice)
  const selectedIds = useStudio((s) => s.selectedClipIds)
  const [editing, setEditing] = useState<BrandingProfile | null>(null)

  useEffect(() => {
    if (!editing && branding.length === 0) setEditing(blankProfile('Channel 1'))
  }, [branding.length, editing])

  const imageAssets = useMemo(() => project?.assets.filter((a) => a.kind === 'image' && a.status === 'ready') ?? [], [project])
  const selectedWatermark = project?.sequence.tracks
    .flatMap((t) => t.clips)
    .find((c) => c.kind === 'watermark' && selectedIds.includes(c.id))

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to manage watermarks and channel branding.
        </EmptyState>
      </div>
    )
  }

  const applyWatermark = (style: WatermarkStyle, assetId?: string) => {
    apply('Apply watermark', (draft) => {
      ops.addWatermarkClip(draft, style, { assetId })
    })
    notice('success', 'Watermark added.', 'It sits on an overlay track and can be trimmed or keyframed.')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Watermark & Branding</h2>
          <p>
            Profiles hold the channel identity; watermarks are clips. Text marks keep alpha, and PNG/WebP/SVG logos are drawn
            with their transparency intact into the exported frames.
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={() => setEditing(blankProfile(`Channel ${branding.length + 1}`))}>
          <Plus size={14} /> New profile
        </Button>
        {selectedWatermark ? (
          <Button
            variant="primary"
            onClick={() => {
              const style = selectedWatermark.watermark
              if (!style) return
              apply('Save watermark preset', (draft) => {
                draft.watermarkPresets.push({
                  id: newId('wmp'),
                  name: `Preset ${draft.watermarkPresets.length + 1}`,
                  style: structuredClone(style),
                  assetId: selectedWatermark.assetId,
                  created: Date.now(),
                })
              })
              notice('success', 'Saved the selected watermark as a preset.')
            }}
          >
            Save selected as preset
          </Button>
        ) : null}
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Channel profiles</h3>
              <div className="spacer" />
              <Badge>{branding.length}</Badge>
            </div>
            {branding.length === 0 ? (
              <div className="panel-body">
                <p className="small muted" style={{ margin: 0 }}>No saved profiles yet. Compose one on the right and save it.</p>
              </div>
            ) : (
              branding.map((profile) => (
                <div key={profile.id} className="list-row">
                  <div className="row" style={{ gap: 3 }}>
                    {profile.colors.map((c) => (
                      <span key={c} className="swatch" style={{ background: c, width: 16, height: 16 }} />
                    ))}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="small">{profile.name}</div>
                    <div className="tiny muted">{profile.font} · {profile.socialHandles || 'no social handles'}</div>
                  </div>
                  {project.brandingId === profile.id ? <Badge tone="ok">in use</Badge> : null}
                  <Button size="sm" onClick={() => setEditing(profile)}>Edit</Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      apply('Set branding', (draft) => {
                        draft.brandingId = profile.id
                      })
                      notice('success', `“${profile.name}” is now this project's branding.`)
                    }}
                  >
                    Use
                  </Button>
                  <button
                    className="iconbtn"
                    title="Delete profile"
                    onClick={() => {
                      if (window.confirm(`Delete branding profile “${profile.name}”?`)) void removeBrandingProfile(profile.id)
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Watermark presets · {project.watermarkPresets.length}</h3>
            </div>
            <div>
              {project.watermarkPresets.length === 0 ? (
                <div className="panel-body">
                  <p className="small muted" style={{ margin: 0 }}>
                    No presets in this project. Build a watermark, select it on the timeline, and use “Save selected as preset”.
                  </p>
                </div>
              ) : (
                project.watermarkPresets.map((preset) => (
                  <div key={preset.id} className="list-row">
                    <span className="small" style={{ flex: 1 }}>{preset.name}</span>
                    <span className="tiny muted mono">
                      {preset.style.source} · {Math.round(preset.style.width * 100)}% · {Math.round(preset.style.opacity * 100)}%
                    </span>
                    <Button size="sm" onClick={() => applyWatermark(preset.style, preset.assetId)}>Apply</Button>
                    <button
                      className="iconbtn"
                      onClick={() =>
                        apply('Delete watermark preset', (draft) => {
                          draft.watermarkPresets = draft.watermarkPresets.filter((p) => p.id !== preset.id)
                        })
                      }
                      title="Delete preset"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Watermark clips on this sequence</h3>
            </div>
            <div>
              {project.sequence.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'watermark').length === 0 ? (
                <div className="panel-body">
                  <p className="small muted" style={{ margin: 0 }}>None yet. Use a preset above or add one from the editor toolbar.</p>
                </div>
              ) : (
                project.sequence.tracks
                  .flatMap((t) => t.clips.map((c) => ({ clip: c, track: t })))
                  .filter(({ clip }) => clip.kind === 'watermark')
                  .map(({ clip, track }) => (
                    <div key={clip.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => useStudio.getState().selectClip(clip.id)}>
                      <span className="small" style={{ flex: 1 }}>{clip.label}</span>
                      <span className="tiny muted">{track.name}</span>
                      <span className="tiny mono muted">{ticksToSec(clip.duration).toFixed(1)} s</span>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>

        <div className="stack-12">
          {editing ? (
            <div className="panel">
              <div className="panel-head">
                <h3>Profile editor</h3>
              </div>
              <div className="panel-body stack-8">
                <Field label="Profile name">
                  <input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                </Field>
                <div className="grid two">
                  <Field label="Brand colour">
                    <input type="color" value={editing.colors[0]} onChange={(e) => setEditing({ ...editing, colors: [e.target.value, editing.colors[1], editing.colors[2]] })} />
                  </Field>
                  <Field label="Background">
                    <input type="color" value={editing.colors[1]} onChange={(e) => setEditing({ ...editing, colors: [editing.colors[0], e.target.value, editing.colors[2]] })} />
                  </Field>
                </div>
                <Field label="Text colour">
                  <input type="color" value={editing.colors[2]} onChange={(e) => setEditing({ ...editing, colors: [editing.colors[0], editing.colors[1], e.target.value] })} />
                </Field>
                <Field label="Font">
                  <Select
                    value={editing.font}
                    options={[
                      { value: 'Helvetica, Arial, sans-serif', label: 'Helvetica' },
                      { value: 'Georgia, serif', label: 'Georgia' },
                      { value: 'Tahoma, "Segoe UI", sans-serif', label: 'Tahoma' },
                      { value: 'Impact, sans-serif', label: 'Impact' },
                    ]}
                    onChange={(v) => setEditing({ ...editing, font: v })}
                  />
                </Field>
                <Field label="Social handles">
                  <input className="input" value={editing.socialHandles} onChange={(e) => setEditing({ ...editing, socialHandles: e.target.value })} placeholder="@channel · discord.gg/…" />
                </Field>
                <Field label="Logo (image asset)">
                  <Select
                    value={editing.logoAssetId ?? ''}
                    options={[{ value: '', label: imageAssets.length ? 'None' : 'Import an image first' }, ...imageAssets.map((a) => ({ value: a.id, label: a.name }))]}
                    onChange={(v) => setEditing({ ...editing, logoAssetId: v || null })}
                  />
                </Field>
                {editing.watermark ? (
                  <>
                    <Slider
                      label="Watermark width"
                      value={editing.watermark.width}
                      min={0.04}
                      max={0.5}
                      step={0.01}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => setEditing({ ...editing, watermark: { ...editing.watermark!, width: v } })}
                    />
                    <Slider
                      label="Watermark opacity"
                      value={editing.watermark.opacity}
                      min={0.05}
                      max={1}
                      step={0.01}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => setEditing({ ...editing, watermark: { ...editing.watermark!, opacity: v } })}
                    />
                    <Field label="Anchor">
                      <Select
                        value={editing.watermark.anchor}
                        options={[
                          { value: 'tl', label: 'Top left' },
                          { value: 'tr', label: 'Top right' },
                          { value: 'bl', label: 'Bottom left' },
                          { value: 'br', label: 'Bottom right' },
                          { value: 'bc', label: 'Bottom centre' },
                          { value: 'mc', label: 'Centre' },
                        ]}
                        onChange={(v) => setEditing({ ...editing, watermark: { ...editing.watermark!, anchor: v as WatermarkStyle['anchor'] } })}
                      />
                    </Field>
                  </>
                ) : null}
                <div className="row">
                  <Button
                    variant="primary"
                    onClick={async () => {
                      await saveBrandingProfile(editing)
                      notice('success', `Saved “${editing.name}”.`)
                    }}
                  >
                    Save profile
                  </Button>
                  {editing.watermark ? (
                    <Button
                      onClick={() =>
                        applyWatermark(
                          editing.watermark!.source === 'image' && editing.logoAssetId ? { ...editing.watermark!, source: 'image' } : editing.watermark!,
                          editing.logoAssetId ?? undefined,
                        )
                      }
                    >
                      Apply to project
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={() => setEditing(blankProfile(`Channel ${branding.length + 1}`))}>
                    Reset
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          <div className="panel">
            <div className="panel-head">
              <h3>Branding templates</h3>
              <div className="spacer" />
              <Palette size={13} opacity={0.6} />
            </div>
            <div>
              {BRAND_TEMPLATES.map((t) => (
                <div key={t.id} className="list-row">
                  <div style={{ flex: 1 }}>
                    <div className="small">{t.name}</div>
                    <div className="tiny muted">{t.description}</div>
                  </div>
                  <Button
                    size="sm"
                    onClick={async () => {
                      const profile: BrandingProfile = {
                        ...blankProfile(t.name),
                        colors: t.colors,
                        watermark: { ...defaultWatermark(), ...t.watermark },
                      }
                      await saveBrandingProfile(profile)
                      setEditing(profile)
                      notice('success', `Created “${t.name}”.`)
                    }}
                  >
                    Create profile
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Transparency & keyframes</h3>
            </div>
            <div className="panel-body stack-8 tiny muted">
              <p style={{ margin: 0 }}>
                Watermark clips support opacity, scale, position and rotation keyframes, and fade in/out timestamps. Add keys from
                the inspector with a watermark selected; interpolation is linear and frame-accurate.
              </p>
              <p style={{ margin: 0 }}>
                Intro, outro and subscribe animation assets are stored on the profile as asset references; this build does not
                animate them for you, it keeps the reference so the same files are picked every episode.
              </p>
            </div>
          </div>
        </div>
      </div>

      {editing && branding.length > 0 && !branding.some((b) => b.id === editing.id) ? (
        <Modal
          title="Unsaved profile"
          onClose={() => setEditing(branding[0])}
          footer={<Button onClick={() => setEditing(branding[0])}>Discard</Button>}
        >
          <p className="small">This profile has not been saved yet. Press “Save profile” to keep it.</p>
        </Modal>
      ) : null}
    </div>
  )
}
