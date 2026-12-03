import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Magnet,
  Plus,
  Scissors,
  Trash2,
  Volume2,
  VolumeX,
  Headphones,
} from 'lucide-react'
import { useStudio } from '../../store/studio'
import type { Clip, Marker, Project, Track } from '../../core/model'
import { assetById, clipById, sequenceDuration } from '../../core/model'
import * as ops from '../../core/ops'
import { clamp, formatDuration, TIMESCALE } from '../../core/time'
import { Button } from '../ui'

const RULER_H = 26
const HEAD_W = 148

const COLORS: Record<Clip['kind'], { fill: string; edge: string; text: string }> = {
  video: { fill: '#4a1d28', edge: '#8d3a4b', text: '#f2dfe2' },
  image: { fill: '#26313f', edge: '#4c6c8c', text: '#dfe8f2' },
  audio: { fill: '#1d3227', edge: '#3f6e55', text: '#dcefe2' },
  text: { fill: '#3a3323', edge: '#7a6a3e', text: '#f2e8cf' },
  watermark: { fill: '#33263a', edge: '#6c5180', text: '#eee1f4' },
}

interface DragState {
  mode: 'move' | 'trim-start' | 'trim-end' | 'scrub'
  clipId?: string
  fromTrackId?: string
  toTrackId?: string
  originX: number
  originStart: number
  originDuration: number
  originIn: number
  start: number
  duration: number
  inPoint: number
  snapTick: number | null
  moved: boolean
  toTrackIndex?: number
}

export default function Timeline() {
  const project = useStudio((s) => s.project)
  const playhead = useStudio((s) => s.playhead)
  const zoom = useStudio((s) => s.zoom)
  const setZoom = useStudio((s) => s.setZoom)
  const setPlayhead = useStudio((s) => s.setPlayhead)
  const selected = useStudio((s) => s.selectedClipIds)
  const selectClip = useStudio((s) => s.selectClip)
  const apply = useStudio((s) => s.apply)
  const addAssetToTimeline = useStudio((s) => s.addAssetToTimeline)
  const splitAtPlayhead = useStudio((s) => s.splitAtPlayhead)
  const deleteSelection = useStudio((s) => s.deleteSelection)
  const toggleTrack = useStudio((s) => s.toggleTrack)
  const addTrack = useStudio((s) => s.addTrack)
  const addMarkerAt = useStudio((s) => s.addMarkerAt)
  const undo = useStudio((s) => s.undo)
  const redo = useStudio((s) => s.redo)
  const history = useStudio((s) => s.history)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const headScrollRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<DragState | null>(null)
  const [, force] = useReducer((x: number) => x + 1, 0)
  const [snapping, setSnapping] = useState(true)
  const [dropActive, setDropActive] = useState(false)
  const [viewport, setViewport] = useState(900)

  const tracks = project?.sequence.tracks ?? []
  const contentHeight = RULER_H + tracks.reduce((n, t) => n + t.height, 0)
  const durationTicks = project ? sequenceDuration(project.sequence) : 0
  const contentTicks = Math.max(durationTicks + 10 * TIMESCALE, 60 * TIMESCALE)
  const contentWidth = Math.max(200, (contentTicks / TIMESCALE) * zoom)

  const ticksToX = useCallback((ticks: number) => (ticks / TIMESCALE) * zoom, [zoom])
  const xToTicks = useCallback((x: number) => (x / zoom) * TIMESCALE, [zoom])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setViewport(el.clientWidth))
    observer.observe(el)
    setViewport(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const visibleTracks = useMemo(
    () =>
      tracks.map((track) => ({
        track,
        top: RULER_H + tracks.slice(0, tracks.indexOf(track)).reduce((n, t) => n + t.height, 0),
      })),
    [tracks],
  )

  const trackAtY = useCallback(
    (y: number): { track: Track; index: number } | null => {
      let cursor = RULER_H
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i]
        if (y >= cursor && y < cursor + t.height) return { track: t, index: i }
        cursor += t.height
      }
      return null
    },
    [tracks],
  )

  /* ------------------------------------------------------------- drawing */

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !project) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = contentWidth
    const h = contentHeight
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
    }
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    // Lane backgrounds
    ctx.fillStyle = '#151216'
    ctx.fillRect(0, 0, w, h)
    for (const [index, { track, top }] of visibleTracks.entries()) {
      ctx.fillStyle = index % 2 === 0 ? '#171317' : '#141115'
      ctx.fillRect(0, top, w, track.height)
      if (track.kind === 'audio') {
        ctx.fillStyle = 'rgba(111,174,135,0.025)'
        ctx.fillRect(0, top, w, track.height)
      }
      ctx.fillStyle = '#241f25'
      ctx.fillRect(0, top + track.height - 1, w, 1)
    }

    // Ruler
    ctx.fillStyle = '#121013'
    ctx.fillRect(0, 0, w, RULER_H)
    ctx.strokeStyle = '#2c262c'
    ctx.beginPath()
    ctx.moveTo(0, RULER_H - 0.5)
    ctx.lineTo(w, RULER_H - 0.5)
    ctx.stroke()

    const secondsVisible = w / zoom
    const step =
      secondsVisible > 600 ? 60 : secondsVisible > 240 ? 30 : secondsVisible > 120 ? 15 : secondsVisible > 60 ? 10 : secondsVisible > 24 ? 5 : secondsVisible > 10 ? 1 : 0.5
    ctx.font = '10px "JetBrains Mono", monospace'
    ctx.textBaseline = 'top'
    for (let s = 0; s <= contentTicks / TIMESCALE; s += step) {
      const x = Math.round(s * zoom) + 0.5
      ctx.strokeStyle = s % (step * 2) === 0 ? '#443a44' : '#2b252b'
      ctx.beginPath()
      ctx.moveTo(x, RULER_H - (s % (step * 2) === 0 ? 10 : 6))
      ctx.lineTo(x, RULER_H)
      ctx.stroke()
      if (s % (step * 2) === 0) {
        ctx.fillStyle = '#8f8286'
        ctx.fillText(formatDuration(s * TIMESCALE), x + 4, 5)
      }
    }

    // Markers
    for (const marker of project.markers) {
      const x = ticksToX(marker.ticks)
      if (x < -10 || x > w + 10) continue
      drawMarker(ctx, marker, x)
    }

    // Clips
    const dragged = drag.current
    for (const { track, top } of visibleTracks) {
      for (const clip of track.clips) {
        const isDragged = dragged?.clipId === clip.id && dragged.mode !== 'scrub'
        const start = isDragged ? dragged!.start : clip.start
        const duration = isDragged ? dragged!.duration : clip.duration
        const targetTop = isDragged && dragged!.toTrackId
          ? (visibleTracks.find((v) => v.track.id === dragged!.toTrackId)?.top ?? top)
          : top
        drawClip(ctx, project, track, clip, ticksToX(start), targetTop, ticksToX(duration), track.height, {
          selected: selected.includes(clip.id),
          ghost: isDragged,
        })
      }
    }

    // Snap indicator
    if (dragged?.snapTick != null) {
      const x = Math.round(ticksToX(dragged.snapTick)) + 0.5
      ctx.strokeStyle = 'rgba(194,90,104,0.75)'
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(x, RULER_H)
      ctx.lineTo(x, h)
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Playhead
    const px = Math.round(ticksToX(playhead)) + 0.5
    ctx.strokeStyle = '#e0818c'
    ctx.beginPath()
    ctx.moveTo(px, 0)
    ctx.lineTo(px, h)
    ctx.stroke()
    ctx.fillStyle = '#e0818c'
    ctx.beginPath()
    ctx.moveTo(px - 5, 0)
    ctx.lineTo(px + 5, 0)
    ctx.lineTo(px, 7)
    ctx.closePath()
    ctx.fill()
  }, [contentHeight, contentTicks, contentWidth, playhead, project, selected, ticksToX, visibleTracks, zoom])

  useEffect(() => {
    draw()
  }, [draw, viewport])

  /* --------------------------------------------------------- interaction */

  const localPoint = (e: React.PointerEvent | React.DragEvent): { x: number; y: number } => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const snapTargets = (project: Project): number[] => {
    const list: number[] = [0, playhead]
    for (const track of project.sequence.tracks) {
      for (const clip of track.clips) list.push(clip.start, clip.start + clip.duration)
    }
    for (const marker of project.markers) list.push(marker.ticks)
    return list
  }

  const maybeSnap = (raw: number, extra?: number): { ticks: number; snap: number | null } => {
    if (!project || !snapping) return { ticks: Math.max(0, raw), snap: null }
    const threshold = 7 / zoom
    let best = raw
    let bestDelta = threshold
    let snapTick: number | null = null
    for (const target of snapTargets(project)) {
      for (const candidate of extra == null ? [raw] : [raw, raw + extra]) {
        const delta = Math.abs(candidate - target)
        if (delta < bestDelta) {
          bestDelta = delta
          best = raw + (target - candidate)
          snapTick = target
        }
      }
    }
    return { ticks: Math.max(0, best), snap: snapTick }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!project) return
    const { x, y } = localPoint(e)
    const canvas = canvasRef.current
    canvas?.setPointerCapture(e.pointerId)

    if (y < RULER_H) {
      drag.current = {
        mode: 'scrub',
        originX: x,
        originStart: 0,
        originDuration: 0,
        originIn: 0,
        start: 0,
        duration: 0,
        inPoint: 0,
        snapTick: null,
        moved: false,
      }
      setPlayhead(clamp(Math.round(xToTicks(x)), 0, contentTicks))
      force()
      return
    }

    const hit = trackAtY(y)
    if (!hit) return
    const ticks = xToTicks(x)
    const clip = hit.track.clips.find((c) => ticks >= c.start && ticks < c.start + c.duration)
    if (!clip) {
      selectClip(null)
      setPlayhead(Math.round(ticks))
      return
    }
    selectClip(clip.id, e.shiftKey)
    const leftPx = ticksToX(clip.start)
    const rightPx = ticksToX(clip.start + clip.duration)
    const edge = 7
    const mode: DragState['mode'] =
      Math.abs(x - leftPx) <= edge ? 'trim-start' : Math.abs(x - rightPx) <= edge ? 'trim-end' : 'move'
    drag.current = {
      mode,
      clipId: clip.id,
      fromTrackId: hit.track.id,
      toTrackId: hit.track.id,
      originX: x,
      originStart: clip.start,
      originDuration: clip.duration,
      originIn: clip.inPoint,
      start: clip.start,
      duration: clip.duration,
      inPoint: clip.inPoint,
      snapTick: null,
      moved: false,
    }
    force()
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const state = drag.current
    if (!state || !project) return
    const { x, y } = localPoint(e)
    const deltaTicks = xToTicks(x - state.originX)

    if (state.mode === 'scrub') {
      setPlayhead(clamp(Math.round(xToTicks(x)), 0, contentTicks))
      return
    }
    state.moved = state.moved || Math.abs(x - state.originX) > 2

    if (state.mode === 'move') {
      const snapped = maybeSnap(state.originStart + deltaTicks)
      state.start = Math.max(0, snapped.ticks)
      state.snapTick = snapped.snap
      const hit = trackAtY(y)
      if (hit) {
        const found = state.clipId ? clipById(project, state.clipId) : null
        const target = hit.track
        const compatible =
          found &&
          ((found.clip.kind === 'audio' && target.kind === 'audio') ||
            (found.clip.kind !== 'audio' && target.kind !== 'audio' && target.kind !== 'text'))
        if (compatible) state.toTrackId = target.id
      }
    } else if (state.mode === 'trim-start') {
      const wanted = state.originStart + deltaTicks
      const snapped = maybeSnap(wanted)
      const minLen = Math.max(1, Math.round((1 / project.sequence.fps) * TIMESCALE * 0.5))
      const start = clamp(snapped.ticks, 0, state.originStart + state.originDuration - minLen)
      state.start = start
      state.duration = state.originStart + state.originDuration - start
      state.snapTick = snapped.snap
    } else {
      const wanted = state.originStart + state.originDuration + deltaTicks
      const snapped = maybeSnap(wanted)
      const end = Math.max(state.start + 1000, snapped.ticks)
      state.duration = end - state.start
      state.snapTick = snapped.snap
    }
    force()
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const state = drag.current
    drag.current = null
    force()
    if (!state || !project) return
    if (state.mode === 'scrub' || !state.clipId) return
    const canvas = canvasRef.current
    canvas?.releasePointerCapture(e.pointerId)

    if (!state.moved) return
    if (state.mode === 'move') {
      const targetTrack = state.toTrackId ?? state.fromTrackId!
      apply('Move clip', (draft) => {
        ops.moveClip(draft, state.clipId!, targetTrack, state.start)
      })
    } else if (state.mode === 'trim-start') {
      apply('Trim clip', (draft) => {
        ops.trimClip(draft, state.clipId!, 'start', state.start)
      })
    } else {
      apply('Trim clip', (draft) => {
        ops.trimClip(draft, state.clipId!, 'end', state.start + state.duration)
      })
    }
  }

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const anchorTicks = xToTicks(e.clientX - rect.left)
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
    const nextZoom = clamp(zoom * factor, 8, 600)
    const scroll = scrollRef.current
    setZoom(nextZoom)
    requestAnimationFrame(() => {
      if (scroll) scroll.scrollLeft = Math.max(0, (anchorTicks / TIMESCALE) * nextZoom - (e.clientX - rect.left + scroll.scrollLeft))
    })
  }

  const onDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    setDropActive(false)
    if (!project) return
    const assetId = e.dataTransfer.getData('application/x-noroi-asset')
    const { x, y } = localPoint(e)
    if (!assetId) return
    const hit = trackAtY(Math.max(RULER_H + 1, y))
    if (!hit) return
    const start = Math.round(xToTicks(x))
    addAssetToTimeline(assetId, hit.track.id, start)
  }

  if (!project) return null

  return (
    <div className="timeline-shell">
      <div className="timeline-toolbar">
        <Button size="sm" variant="ghost" onClick={undo} disabled={!history || history.past.length === 0} title="Undo (Ctrl+Z)">
          Undo
        </Button>
        <Button size="sm" variant="ghost" onClick={redo} disabled={!history || history.future.length === 0} title="Redo (Ctrl+Shift+Z)">
          Redo
        </Button>
        <span style={{ width: 1, height: 16, background: 'var(--line)' }} />
        <Button size="sm" onClick={splitAtPlayhead} title="Split at playhead (S)">
          <Scissors size={12} /> Split
        </Button>
        <Button size="sm" onClick={() => deleteSelection(false)} disabled={!selected.length} title="Delete (Del)">
          <Trash2 size={12} /> Delete
        </Button>
        <Button size="sm" onClick={() => deleteSelection(true)} disabled={!selected.length} title="Ripple delete">
          Ripple delete
        </Button>
        <span style={{ width: 1, height: 16, background: 'var(--line)' }} />
        <Button size="sm" variant={snapping ? 'primary' : 'default'} onClick={() => setSnapping((v) => !v)} title="Toggle snapping">
          <Magnet size={12} /> Snap
        </Button>
        <Button size="sm" onClick={() => addMarkerAt('chapter', `Chapter ${project.markers.length + 1}`)}>
          + Marker
        </Button>
        <div className="spacer" />
        <div className="seg">
          {(['video', 'overlay', 'audio', 'text'] as const).map((kind) => (
            <button key={kind} onClick={() => addTrack(kind)} title={`Add ${kind} track`}>
              <Plus size={10} /> {kind === 'overlay' ? 'overlay' : kind}
            </button>
          ))}
        </div>
        <input
          type="range"
          min={8}
          max={400}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          style={{ width: 110 }}
          aria-label="Timeline zoom"
        />
      </div>

      <div style={{ display: 'flex', minHeight: 0, overflow: 'hidden' }}>
        <div style={{ width: HEAD_W, flex: 'none', borderRight: '1px solid var(--line)', overflow: 'hidden', background: '#141115' }}>
          <div style={{ height: RULER_H, borderBottom: '1px solid var(--line)' }} />
          <div ref={headScrollRef} style={{ height: contentHeight - RULER_H, overflow: 'hidden' }}>
            {tracks.map((track) => (
              <TrackHead
                key={track.id}
                track={track}
                onToggle={(key) => toggleTrack(track.id, key)}
                onSelect={() => useStudio.getState().selectTrack(track.id)}
              />
            ))}
          </div>
        </div>

        <div
          ref={scrollRef}
          style={{ flex: 1, minWidth: 0, overflow: 'auto', position: 'relative' }}
          onWheel={onWheel}
          onScroll={(e) => {
            const head = headScrollRef.current
            if (head) head.scrollTop = (e.target as HTMLDivElement).scrollTop
          }}
        >
          <canvas
            ref={canvasRef}
            className="timeline-canvas"
            style={{ width: contentWidth, height: contentHeight, cursor: 'default', touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-noroi-asset')) {
                e.preventDefault()
                setDropActive(true)
              }
            }}
            onDragLeave={() => setDropActive(false)}
            onDrop={onDrop}
          />
          {dropActive ? <div className="drop-hint">Drop to place on this track</div> : null}
        </div>
      </div>
    </div>
  )
}

function TrackHead({
  track,
  onToggle,
  onSelect,
}: {
  track: Track
  onToggle: (key: 'locked' | 'muted' | 'hidden' | 'solo') => void
  onSelect: () => void
}) {
  const audio = track.kind === 'audio'
  return (
    <div
      style={{
        height: track.height,
        borderBottom: '1px solid var(--line)',
        padding: '6px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        justifyContent: 'space-between',
      }}
      onClick={onSelect}
    >
      <div className="row" style={{ gap: 5 }}>
        <span className="truncate small" style={{ flex: 1, color: 'var(--cream-dim)' }} title={track.name}>
          {track.name}
        </span>
        <span className="tiny muted">{track.clips.length}</span>
      </div>
      <div className="row" style={{ gap: 2 }}>
        <button className={`iconbtn ${track.locked ? 'on' : ''}`} onClick={() => onToggle('locked')} title="Lock track">
          {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
        </button>
        {audio ? (
          <>
            <button className={`iconbtn ${track.muted ? 'on' : ''}`} onClick={() => onToggle('muted')} title="Mute track">
              {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </button>
            <button className={`iconbtn ${track.solo ? 'on' : ''}`} onClick={() => onToggle('solo')} title="Solo track">
              <Headphones size={12} />
            </button>
          </>
        ) : (
          <button className={`iconbtn ${track.hidden ? 'on' : ''}`} onClick={() => onToggle('hidden')} title="Hide track">
            {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        )}
      </div>
    </div>
  )
}

function drawMarker(ctx: CanvasRenderingContext2D, marker: Marker, x: number): void {
  ctx.save()
  ctx.fillStyle = marker.kind === 'ending' ? '#c9a227' : marker.kind === 'route' ? '#6f8fae' : '#c25a68'
  ctx.beginPath()
  ctx.moveTo(x, RULER_H - 12)
  ctx.lineTo(x + 9, RULER_H - 12)
  ctx.lineTo(x + 6, RULER_H - 5)
  ctx.lineTo(x, RULER_H - 5)
  ctx.closePath()
  ctx.fill()
  ctx.globalAlpha = 0.5
  ctx.fillRect(x, RULER_H, 1, 40)
  ctx.restore()
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  track: Track,
  clip: Clip,
  x: number,
  top: number,
  width: number,
  height: number,
  opts: { selected: boolean; ghost: boolean },
): void {
  const palette = COLORS[clip.kind]
  const y = top + 4
  const h = height - 8
  const w = Math.max(3, width)
  ctx.save()
  ctx.globalAlpha = opts.ghost ? 0.7 : 1
  ctx.fillStyle = palette.fill
  roundRect(ctx, x, y, w, h, 4)
  ctx.fill()
  ctx.strokeStyle = opts.selected ? '#e0818c' : palette.edge
  ctx.lineWidth = opts.selected ? 1.6 : 1
  ctx.stroke()

  if (clip.kind === 'audio' && w > 20) {
    const asset = assetById(project, clip.assetId)
    const peaks = asset?.peaks
    if (peaks && peaks.length) {
      const perSecond = 100
      const startIdx = (clip.inPoint / TIMESCALE) * perSecond
      const total = (clip.duration / TIMESCALE) * perSecond
      ctx.save()
      ctx.beginPath()
      ctx.rect(x + 1, y + 12, w - 2, h - 14)
      ctx.clip()
      ctx.strokeStyle = 'rgba(190,230,205,0.55)'
      ctx.beginPath()
      const mid = y + h / 2 + 3
      const stepPx = Math.max(1, w / Math.max(1, total))
      for (let i = 0; i < total; i += 1) {
        const idx = Math.floor(startIdx + i)
        const peak = peaks[idx] ?? 0
        const px = x + i * stepPx
        ctx.moveTo(px, mid - peak * (h / 2 - 6))
        ctx.lineTo(px, mid + peak * (h / 2 - 6))
      }
      ctx.stroke()
      ctx.restore()
    }
  }

  if (w > 34) {
    ctx.fillStyle = palette.text
    ctx.font = '10.5px "Inter", sans-serif'
    ctx.textBaseline = 'top'
    ctx.save()
    ctx.beginPath()
    ctx.rect(x + 4, y + 2, w - 8, 14)
    ctx.clip()
    const icon = clip.kind === 'text' ? 'T ' : clip.kind === 'watermark' ? '© ' : ''
    ctx.fillText(icon + clip.label, x + 5, y + 3)
    ctx.restore()
    if (opts.selected) {
      ctx.fillStyle = 'rgba(239,230,216,0.62)'
      ctx.font = '9px "JetBrains Mono", monospace'
      const info = `${clip.speed !== 1 ? `${clip.speed}× ` : ''}${formatDuration(clip.duration)}`
      ctx.fillText(info, x + 5, y + h - 13)
    }
  }

  // Trim handles
  ctx.fillStyle = opts.selected ? '#e0818c' : 'rgba(239,230,216,0.25)'
  ctx.fillRect(x, y + 2, 2.5, h - 4)
  ctx.fillRect(x + w - 2.5, y + 2, 2.5, h - 4)
  ctx.restore()
  void track
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}
