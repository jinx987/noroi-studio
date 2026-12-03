import { useMemo, useState } from 'react'
import { Headphones, Mic, SplitSquareHorizontal, Volume2, VolumeX } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, EmptyState, Field, Select, Slider } from '../ui'
import { assetById, clipById, type Project, type Track } from '../../core/model'
import * as ops from '../../core/ops'
import { bufferLoudness, decodeAssetAudio, normalizationGain } from '../../core/audio'
import { silenceFromPeaks } from '../../core/analysis'
import { EFFECTS, effectByType } from '../../core/effects'
import { formatDuration, secToTicks, ticksToSec } from '../../core/time'
import { Waveform } from './Media'
import type { Workspace } from '../App'

export default function AudioStudio({ go }: { go: (w: Workspace) => void }) {
  const project = useStudio((s) => s.project)
  const apply = useStudio((s) => s.apply)
  const toggleTrack = useStudio((s) => s.toggleTrack)
  const selectedIds = useStudio((s) => s.selectedClipIds)
  const notice = useStudio((s) => s.notice)
  const [busy, setBusy] = useState<string | null>(null)

  const selected = project && selectedIds.length ? clipById(project, selectedIds[0]) : null

  const silences = useMemo(() => {
    if (!project) return []
    const entries = project.sequence.tracks
      .flatMap((t) => t.clips)
      .filter((c) => Boolean(c.assetId))
      .map((c) => {
        const asset = assetById(project, c.assetId)
        return asset && asset.peaks?.length
          ? { asset, clips: [{ start: c.start, duration: c.duration, inPoint: c.inPoint }] }
          : null
      })
      .filter((x): x is { asset: NonNullable<ReturnType<typeof assetById>>; clips: { start: number; duration: number; inPoint: number }[] } => x !== null)
    return silenceFromPeaks(entries)
  }, [project])

  if (!project) {
    return (
      <div className="page">
        <EmptyState action={<Button variant="primary" onClick={() => go('projects')}>Open a project</Button>}>
          Open a project to mix its audio.
        </EmptyState>
      </div>
    )
  }

  const normalize = async (clipId: string, assetId: string | undefined) => {
    if (!assetId) {
      notice('warning', 'This clip has no source file to measure.')
      return
    }
    setBusy(clipId)
    try {
      const buffer = await decodeAssetAudio(project, assetId)
      if (!buffer) {
        notice('error', 'That file could not be decoded, so its level could not be measured.')
        return
      }
      const gain = normalizationGain(buffer)
      const loudness = bufferLoudness(buffer)
      apply('Normalise clip', (draft) => {
        const target = clipById(draft, clipId)
        if (target) target.clip.volume = Math.max(0, Math.min(2, target.clip.volume * gain))
      })
      notice(
        'success',
        `Normalised to −1 dBFS (${gain >= 1 ? '+' : ''}${(20 * Math.log10(gain)).toFixed(1)} dB).`,
        `Measured peak ${loudness.peakDb.toFixed(1)} dBFS, RMS ${loudness.rmsDb.toFixed(1)} dBFS.`,
      )
    } finally {
      setBusy(null)
    }
  }

  const detachAudio = (clipId: string) => {
    apply('Detach audio', (draft) => {
      const source = clipById(draft, clipId)
      if (!source) return
      const asset = source.clip.assetId ? draft.assets.find((a) => a.id === source.clip.assetId) : undefined
      if (!asset) return
      const track = ops.ensureTrack(draft, 'audio')
      const copy = ops.addAssetClip(draft, asset, track.id, source.clip.start, {
        duration: source.clip.duration,
        inPoint: source.clip.inPoint,
      })
      if (copy) {
        copy.label = `${source.clip.label} (audio)`
        copy.volume = source.clip.volume
        copy.linkedClipId = source.clip.id
        source.clip.volume = 0
      }
    })
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Audio Studio</h2>
          <p>
            Per-track level, mute and solo, per-clip fades, level normalisation and the analysis that feeds the editor. Preview
            applies level changes immediately; EQ, compression and the noise gate run in the export mixer.
          </p>
        </div>
        <div className="spacer" />
        <Button onClick={() => go('editor')}>Open editor</Button>
      </div>

      <div className="split-2">
        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Tracks</h3>
              <div className="spacer" />
              <Badge>{project.sequence.tracks.filter((t) => t.kind === 'audio').length} audio tracks</Badge>
            </div>
            <div>
              {project.sequence.tracks.map((track) => (
                <TrackStrip
                  key={track.id}
                  track={track}
                  project={project}
                  onToggle={(k) => toggleTrack(track.id, k)}
                  onSelect={(clipId) => useStudio.getState().selectClip(clipId)}
                  selectedIds={selectedIds}
                />
              ))}
            </div>
          </div>

          {selected ? (
            <div className="panel">
              <div className="panel-head">
                <h3>Selected clip · {selected.clip.label}</h3>
              </div>
              <div className="panel-body stack-8">
                <Slider
                  label="Clip volume"
                  value={selected.clip.volume}
                  min={0}
                  max={2}
                  step={0.01}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) =>
                    apply('Clip volume', (draft) => {
                      const target = clipById(draft, selected.clip.id)
                      if (target) target.clip.volume = v
                    })
                  }
                />
                <div className="grid two">
                  <Field label="Fade in (s)">
                    <input
                      className="input"
                      type="number"
                      min={0}
                      step={0.1}
                      value={ticksToSec(selected.clip.fadeIn)}
                      onChange={(e) =>
                        apply('Fade in', (draft) => {
                          const target = clipById(draft, selected.clip.id)
                          if (target) target.clip.fadeIn = secToTicks(Math.max(0, Number(e.target.value)))
                        })
                      }
                    />
                  </Field>
                  <Field label="Fade out (s)">
                    <input
                      className="input"
                      type="number"
                      min={0}
                      step={0.1}
                      value={ticksToSec(selected.clip.fadeOut)}
                      onChange={(e) =>
                        apply('Fade out', (draft) => {
                          const target = clipById(draft, selected.clip.id)
                          if (target) target.clip.fadeOut = secToTicks(Math.max(0, Number(e.target.value)))
                        })
                      }
                    />
                  </Field>
                </div>
                <div className="row wrap">
                  <Button size="sm" onClick={() => void normalize(selected.clip.id, selected.clip.assetId)} disabled={busy === selected.clip.id || !selected.clip.assetId}>
                    <Volume2 size={12} /> {busy === selected.clip.id ? 'Measuring…' : 'Normalise to −1 dBFS'}
                  </Button>
                  {selected.clip.kind === 'video' ? (
                    <Button size="sm" onClick={() => detachAudio(selected.clip.id)}>
                      <SplitSquareHorizontal size={12} /> Detach audio to a track
                    </Button>
                  ) : null}
                </div>
                <Field label="Audio effect">
                  <Select
                    value=""
                    options={[
                      { value: '', label: 'Add an effect…' },
                      ...EFFECTS.filter((e) => e.category === 'Audio').map((e) => ({ value: e.type, label: e.name })),
                    ]}
                    onChange={(type) => {
                      if (!type) return
                      const def = EFFECTS.find((e) => e.type === type)
                      if (!def) return
                      apply('Add audio effect', (draft) => {
                        const target = clipById(draft, selected.clip.id)
                        if (!target) return
                        target.clip.effects.push({
                          id: `fx_${Math.random().toString(36).slice(2, 10)}`,
                          type,
                          enabled: true,
                          params: Object.fromEntries(def.params.map((p) => [p.key, p.default])),
                        })
                      })
                    }}
                  />
                </Field>
                <div className="stack-8">
                  {selected.clip.effects.filter((fx) => effectByType(fx.type)?.category === 'Audio').map((fx) => {
                    const def = effectByType(fx.type)
                    if (!def) return null
                    return (
                      <div key={fx.id} style={{ border: '1px solid var(--line)', borderRadius: 5, padding: 8, display: 'grid', gap: 6 }}>
                        <div className="row" style={{ justifyContent: 'space-between' }}>
                          <span className="small">{def.name}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              apply('Remove audio effect', (draft) => {
                                const target = clipById(draft, selected.clip.id)
                                if (target) target.clip.effects = target.clip.effects.filter((f) => f.id !== fx.id)
                              })
                            }
                          >
                            Remove
                          </Button>
                        </div>
                        {def.params.map((p) => (
                          <Slider
                            key={p.key}
                            label={p.label}
                            value={Number(fx.params[p.key] ?? p.default)}
                            min={p.min ?? 0}
                            max={p.max ?? 1}
                            step={p.step ?? 0.01}
                            unit={p.unit}
                            format={(v) => `${Math.round(v * 100) / 100}${p.unit ?? ''}`}
                            onChange={(v) =>
                              apply('Audio effect', (draft) => {
                                const target = clipById(draft, selected.clip.id)
                                const found = target?.clip.effects.find((f) => f.id === fx.id)
                                if (found) found.params[p.key] = v
                              })
                            }
                          />
                        ))}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="panel">
              <div className="panel-body">
                <p className="small muted" style={{ margin: 0 }}>
                  Select a clip on the timeline (or click one below a track) to mix it.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>Silence suggestions</h3>
            </div>
            <div className="panel-body stack-8">
              {silences.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No stretches of near-silence over 0.8 s were found in the cached peaks, or no audio has been decoded yet.
                  Nothing is removed automatically — these are suggestions.
                </p>
              ) : (
                <>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="small">{silences.length} gaps ≥ 0.8 s</span>
                    <Button
                      size="sm"
                      onClick={() =>
                        apply('Mark silences', (draft) => {
                          for (const s of silences) {
                            ops.addMarker(draft, {
                              ticks: s.start,
                              label: `Silence ${ticksToSec(s.end - s.start).toFixed(1)}s`,
                              kind: 'silence',
                            })
                          }
                        })
                      }
                    >
                      Mark all
                    </Button>
                  </div>
                  <div style={{ maxHeight: 260, overflow: 'auto' }}>
                    {silences.slice(0, 40).map((s, i) => (
                      <div key={`${s.start}-${i}`} className="row" style={{ justifyContent: 'space-between' }}>
                        <span className="tiny mono">
                          {formatDuration(s.start)} – {formatDuration(s.end)}
                        </span>
                        <span className="tiny muted">{ticksToSec(s.end - s.start).toFixed(1)} s</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Preview vs export</h3>
            </div>
            <div className="panel-body stack-8 small">
              <p style={{ margin: 0 }}>
                Preview plays the source files through media elements, so clip and track volume, fades and mute/solo are audible
                immediately.
              </p>
              <p className="muted" style={{ margin: 0 }}>
                The export mixes with an OfflineAudioContext: sample-accurate scheduling plus biquad high-pass, compressor and
                gain, and the noise gate applied sample by sample. A video file whose audio the mixer cannot decode is reported
                as a warning rather than silently dropped.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function TrackStrip({
  track,
  project,
  onToggle,
  onSelect,
  selectedIds,
}: {
  track: Track
  project: Project
  onToggle: (key: 'locked' | 'muted' | 'hidden' | 'solo') => void
  onSelect: (clipId: string) => void
  selectedIds: string[]
}) {
  const [open, setOpen] = useState(track.kind === 'audio')
  return (
    <div style={{ borderBottom: '1px solid var(--line)' }}>
      <div className="row" style={{ padding: '7px 12px', gap: 8 }}>
        <button className="iconbtn" onClick={() => setOpen((v) => !v)} title="Show clips">
          <Mic size={12} />
        </button>
        <span className="small" style={{ flex: 1 }}>{track.name}</span>
        <Badge>{track.kind}</Badge>
        <div style={{ width: 120 }}>
          <input
            type="range"
            min={0}
            max={2}
            step={0.01}
            value={track.volume}
            aria-label={`${track.name} volume`}
            onChange={(e) =>
              useStudio.getState().apply('Track volume', (draft) => {
                const t = draft.sequence.tracks.find((x) => x.id === track.id)
                if (t) t.volume = Number(e.target.value)
              })
            }
          />
        </div>
        <button className={`iconbtn ${track.muted ? 'on' : ''}`} onClick={() => onToggle('muted')} title="Mute">
          {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </button>
        <button className={`iconbtn ${track.solo ? 'on' : ''}`} onClick={() => onToggle('solo')} title="Solo">
          <Headphones size={12} />
        </button>
      </div>
      {open ? (
        <div style={{ padding: '0 12px 10px', display: 'grid', gap: 6 }}>
          {track.clips.length === 0 ? (
            <span className="tiny muted">No clips on this track.</span>
          ) : (
            track.clips.map((clip) => {
              const asset = assetById(project, clip.assetId)
              return (
                <div
                  key={clip.id}
                  onClick={() => onSelect(clip.id)}
                  style={{
                    cursor: 'pointer',
                    border: `1px solid ${selectedIds.includes(clip.id) ? 'var(--red)' : 'var(--line)'}`,
                    borderRadius: 5,
                    padding: 6,
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="tiny truncate" style={{ maxWidth: 220 }}>{clip.label}</span>
                    <span className="tiny mono muted">{Math.round(clip.volume * 100)}%</span>
                  </div>
                  {asset?.peaks ? (
                    <Waveform asset={asset} height={30} />
                  ) : (
                    <span className="tiny muted">No waveform cached for this file.</span>
                  )}
                </div>
              )
            })
          )}
        </div>
      ) : null}
    </div>
  )
}
