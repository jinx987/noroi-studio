import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume2,
} from 'lucide-react'
import { useStudio } from '../../store/studio'
import { MediaPool, pauseAll, syncMedia } from '../../core/playback'
import { drawGuides, renderProjectFrame, type FrameSources } from '../../core/compositor'
import { frameToTicks, formatTimecode, ticksToSec } from '../../core/time'
import { sequenceDuration } from '../../core/model'
import { Button } from '../ui'

export default function Preview() {
  const project = useStudio((s) => s.project)
  const playhead = useStudio((s) => s.playhead)
  const playing = useStudio((s) => s.playing)
  const setPlaying = useStudio((s) => s.setPlaying)
  const setPlayhead = useStudio((s) => s.setPlayhead)
  const settings = useStudio((s) => s.settings)
  const updateSettings = useStudio((s) => s.updateSettings)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const poolRef = useRef<MediaPool | null>(null)
  const rafRef = useRef(0)
  const lastTs = useRef(0)
  const [poolVersion, setPoolVersion] = useState(0)
  const [repaint, setRepaint] = useState(0)

  const fps = project?.sequence.fps ?? 30
  const total = project ? sequenceDuration(project.sequence) : 0
  const scale = settings.previewResolution === 'half' ? 2 : settings.previewResolution === 'third' ? 3 : 1

  // (Re)build the element pool whenever the set of clips or assets changes.
  const clipSignature = project
    ? project.sequence.tracks.map((t) => t.clips.map((c) => `${c.id}:${c.assetId ?? ''}`).join(',')).join('|') +
      `#${project.assets.map((a) => a.id + a.status).join(',')}`
    : ''

  useEffect(() => {
    if (!project) return
    if (!poolRef.current) poolRef.current = new MediaPool()
    const pool = poolRef.current
    let alive = true
    void pool.prepare(project).then(() => {
      if (alive) setPoolVersion((v) => v + 1)
    })
    return () => {
      alive = false
    }
  }, [project, clipSignature])

  useEffect(() => {
    return () => {
      if (poolRef.current) {
        poolRef.current.dispose()
        poolRef.current = null
      }
      cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const pool = poolRef.current
    if (!canvas || !project) return
    const sources: FrameSources = {
      video: (clip) => pool?.video(clip) ?? null,
      image: (clip) => pool?.image(clip) ?? null,
    }
    renderProjectFrame(canvas, project, playhead, sources)
    if (settings.showGuides) {
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        drawGuides(ctx, canvas.width, canvas.height, 'title')
        ctx.restore()
      }
    }
  }, [playhead, project, settings.showGuides, repaint])

  useLayoutEffect(() => {
    paint()
  }, [paint, poolVersion])

  useEffect(() => {
    const pool = poolRef.current
    if (!project || !pool) return
    syncMedia(project, playhead, pool, playing)
    if (playing) return
    // A seek resolves asynchronously; repaint once the element holds the frame.
    const timer = setTimeout(() => setRepaint((v) => v + 1), 90)
    return () => clearTimeout(timer)
  }, [playhead, project, playing, poolVersion])

  // Playback clock.
  useEffect(() => {
    if (!playing || !project) {
      cancelAnimationFrame(rafRef.current)
      if (poolRef.current) pauseAll(poolRef.current)
      return
    }
    lastTs.current = performance.now()
    const end = sequenceDuration(project.sequence)
    const tick = (now: number) => {
      const dt = (now - lastTs.current) / 1000
      lastTs.current = now
      const state = useStudio.getState()
      const next = state.playhead + Math.round(dt * 90_000)
      if (next >= end) {
        state.setPlayhead(end)
        state.setPlaying(false)
        return
      }
      state.setPlayhead(next)
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafRef.current)
      if (poolRef.current) pauseAll(poolRef.current)
    }
  }, [playing, project])

  // Space bar is handled by the editor page; this is for the fullscreen case.
  const toggle = useCallback(() => setPlaying(!useStudio.getState().playing), [setPlaying])
  const step = useCallback(
    (direction: 1 | -1) => {
      setPlaying(false)
      setPlayhead(Math.max(0, playhead + direction * frameToTicks(1, fps)))
    },
    [fps, playhead, setPlayhead, setPlaying],
  )

  const fullscreen = () => {
    const el = wrapRef.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen?.()
  }

  if (!project) return null

  const ratio = project.sequence.width / project.sequence.height
  const canvasW = Math.max(64, Math.round(project.sequence.width / scale))
  const canvasH = Math.max(64, Math.round(project.sequence.height / scale))

  return (
    <div className="editor-stage">
      <div className="preview-wrap" ref={wrapRef} style={{ background: '#08070a' }}>
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          width={canvasW}
          height={canvasH}
          style={{ aspectRatio: `${ratio}`, width: `min(100%, calc((100vh - 430px) * ${ratio}))`, background: '#000' }}
          onClick={toggle}
          title="Click to play or pause"
        />
      </div>
      <div className="transport">
        <button className="iconbtn" onClick={() => setPlayhead(0)} title="Go to start">
          <SkipBack size={14} />
        </button>
        <button className="iconbtn" onClick={() => step(-1)} title="Previous frame (←)">
          <StepBack size={14} />
        </button>
        <button className="iconbtn" onClick={toggle} title="Play / pause (Space)">
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button className="iconbtn" onClick={() => step(1)} title="Next frame (→)">
          <StepForward size={14} />
        </button>
        <button
          className="iconbtn"
          onClick={() => setPlayhead(sequenceDuration(project.sequence))}
          title="Go to end"
        >
          <SkipForward size={14} />
        </button>
        <span className="tc" style={{ marginLeft: 8 }}>
          {formatTimecode(playhead, fps)}
        </span>
        <span className="tc total">/ {formatTimecode(total, fps)}</span>
        <div className="spacer" />
        <div className="row" style={{ gap: 6 }}>
          <select
            className="select"
            style={{ width: 110, height: 24, fontSize: 11 }}
            value={settings.previewResolution}
            onChange={(e) => updateSettings({ previewResolution: e.target.value as 'half' | 'third' | 'full' })}
            title="Preview resolution"
          >
            <option value="third">Preview ⅓</option>
            <option value="half">Preview ½</option>
            <option value="full">Preview full</option>
          </select>
          <Button
            size="sm"
            variant={settings.showGuides ? 'primary' : 'default'}
            onClick={() => updateSettings({ showGuides: !settings.showGuides })}
            title="Safe-area guides"
          >
            Guides
          </Button>
          <button className="iconbtn" onClick={fullscreen} title="Fullscreen preview">
            <Maximize2 size={13} />
          </button>
          <span className="row" style={{ gap: 4 }} title="Sequence audio follows each track's volume">
            <Volume2 size={13} style={{ opacity: 0.6 }} />
            <span className="tiny muted">{Math.round(ticksToSec(total))}s</span>
          </span>
        </div>
      </div>
    </div>
  )
}
