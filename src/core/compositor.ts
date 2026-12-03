/**
 * The compositor. Given a project and a tick position it paints one frame onto a
 * canvas. The preview monitor and the exporter both call renderProjectFrame, so
 * what you see is the same pipeline that writes the file.
 */
import { drawOverlays, filterFor, valueAt } from './effects'
import type { Anchor, Clip, Project, TextStyle, Track, WatermarkStyle } from './model'
import { assetById } from './model'
import { clamp01, ticksToSec } from './time'

export interface FrameSources {
  video(clip: Clip): HTMLVideoElement | null
  image(clip: Clip): CanvasImageSource | null
}

export interface RenderOptions {
  /** Time used for time-varying effects (flicker, grain). Defaults to the frame time. */
  effectTime?: number
}

const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3)

export function activeTracks(project: Project): Track[] {
  const anySolo = project.sequence.tracks.some((t) => t.solo)
  return project.sequence.tracks.filter((t) => (!anySolo || t.solo) && !t.hidden)
}

export function audibility(project: Project, track: Track): number {
  const anySolo = project.sequence.tracks.some((t) => t.solo)
  if (track.muted) return 0
  if (anySolo && !track.solo) return 0
  return track.volume
}

interface DrawJob {
  clip: Clip
  alpha: number
  scaleMul: number
  reveal: { type: 'wipe'; progress: number; direction: 'left' | 'right' | 'up' | 'down' } | null
  glitch: number
  timeTicks: number
}

function transitionAlpha(clip: Clip, local: number): { alpha: number; reveal: DrawJob['reveal']; glitch: number; scale: number } {
  const tr = clip.transition
  if (!tr || tr.duration <= 0) return { alpha: 1, reveal: null, glitch: 0, scale: 1 }
  if (local >= tr.duration) return { alpha: 1, reveal: null, glitch: 0, scale: 1 }
  const p = clamp01(local / tr.duration)
  switch (tr.type) {
    case 'crossfade':
      return { alpha: p, reveal: null, glitch: 0, scale: 1 }
    case 'fade-black':
      return { alpha: p, reveal: null, glitch: 0, scale: 1 }
    case 'wipe':
      return { alpha: 1, reveal: { type: 'wipe', progress: easeOut(p), direction: tr.direction }, glitch: 0, scale: 1 }
    case 'zoom':
      return { alpha: p, reveal: null, glitch: 0, scale: 1 + (1 - easeOut(p)) * 0.18 }
    case 'glitch':
      return { alpha: clamp01(p * 1.6), reveal: null, glitch: 1 - p, scale: 1 }
    default:
      return { alpha: p, reveal: null, glitch: 0, scale: 1 }
  }
}

export function clipAlpha(clip: Clip, local: number): number {
  let alpha = clip.opacity * valueAt(clip, 'opacity', local, 1)
  if (clip.fadeIn > 0) alpha *= clamp01(local / clip.fadeIn)
  if (clip.fadeOut > 0) alpha *= clamp01((clip.duration - local) / clip.fadeOut)
  return clamp01(alpha)
}

function orderedTracks(project: Project): Track[] {
  // Index 0 is the topmost track; paint bottom-up.
  return [...activeTracks(project)].reverse()
}

export function renderProjectFrame(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  project: Project,
  ticks: number,
  sources: FrameSources,
  opts: RenderOptions = {},
): void {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, w, h)
  ctx.restore()

  const effectTime = opts.effectTime ?? ticksToSec(ticks)

  for (const track of orderedTracks(project)) {
    if (track.kind === 'audio') continue
    const clips = [...track.clips].sort((a, b) => a.start - b.start)
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i]
      if (ticks < clip.start || ticks >= clip.start + clip.duration) continue
      const local = ticks - clip.start
      const tr = transitionAlpha(clip, local)
      const jobs: DrawJob[] = []

      // A crossfade keeps the outgoing clip painting into the incoming one.
      if (clip.transition?.type === 'crossfade' && local < clip.transition.duration) {
        const prev = clips[i - 1]
        if (prev && Math.abs(prev.start + prev.duration - clip.start) <= 2) {
          jobs.push({
            clip: prev,
            alpha: 1 - tr.alpha,
            scaleMul: 1,
            reveal: null,
            glitch: 0,
            timeTicks: clip.start + local,
          })
        } else {
          ctx.fillStyle = '#000'
          ctx.globalAlpha = 1 - tr.alpha
          ctx.fillRect(0, 0, w, h)
          ctx.globalAlpha = 1
        }
      } else if (clip.transition?.type === 'fade-black' && local < clip.transition.duration) {
        ctx.save()
        ctx.globalAlpha = 1 - tr.alpha
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, w, h)
        ctx.restore()
      }

      jobs.push({
        clip,
        alpha: clipAlpha(clip, local) * tr.alpha,
        scaleMul: tr.scale,
        reveal: tr.reveal,
        glitch: tr.glitch,
        timeTicks: ticks,
      })

      for (const job of jobs) {
        if (job.alpha <= 0.001) continue
        drawClip(ctx, project, job, sources, w, h, effectTime)
      }
    }
  }

  drawMarkersSafely(ctx)
}

function drawMarkersSafely(_ctx: CanvasRenderingContext2D): void {
  // Markers are drawn by the preview overlay, never burned into the picture.
}

function drawClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  job: DrawJob,
  sources: FrameSources,
  w: number,
  h: number,
  effectTime: number,
): void {
  const clip = job.clip
  if (clip.kind === 'text') {
    drawTextClip(ctx, clip, job, w, h)
    return
  }
  if (clip.kind === 'watermark') {
    drawWatermarkClip(ctx, project, clip, job, sources, w, h)
    return
  }
  const source = clip.kind === 'image' ? sources.image(clip) : sources.video(clip)
  if (!source) return
  const sw = clip.kind === 'image' ? imageWidth(source) : (source as HTMLVideoElement).videoWidth
  const sh = clip.kind === 'image' ? imageHeight(source) : (source as HTMLVideoElement).videoHeight
  if (!sw || !sh) return

  const local = job.timeTicks - clip.start
  const scale = valueAt(clip, 'scale', local, clip.transform.scale) * job.scaleMul
  const ox = valueAt(clip, 'x', local, clip.transform.x)
  const oy = valueAt(clip, 'y', local, clip.transform.y)
  const rot = valueAt(clip, 'rotation', local, clip.transform.rotation)
  const crop = clip.transform.crop
  const sx = crop.x * sw
  const sy = crop.y * sh
  const srcW = Math.max(1, crop.w * sw)
  const srcH = Math.max(1, crop.h * sh)

  const fit = Math.min(w / srcW, h / srcH)
  const dw = srcW * fit * scale
  const dh = srcH * fit * scale

  ctx.save()
  if (job.reveal) {
    const p = job.reveal.progress
    ctx.beginPath()
    if (job.reveal.direction === 'left') ctx.rect(0, 0, w * p, h)
    else if (job.reveal.direction === 'right') ctx.rect(w * (1 - p), 0, w * p, h)
    else if (job.reveal.direction === 'up') ctx.rect(0, h * (1 - p), w, h * p)
    else ctx.rect(0, 0, w, h * p)
    ctx.clip()
  }
  ctx.globalAlpha = job.alpha
  ctx.translate(w / 2 + ox * w, h / 2 + oy * h)
  if (rot) ctx.rotate((rot * Math.PI) / 180)
  const filter = filterFor(clip.effects)
  if (filter !== 'none') ctx.filter = filter
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, sx, sy, srcW, srcH, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()

  ctx.save()
  ctx.globalAlpha = job.alpha
  drawOverlays(ctx, clip.effects, w, h, effectTime)
  if (job.glitch > 0) {
    drawOverlays(
      ctx,
      [{ id: 'tr', type: 'glitch', enabled: true, params: { amount: job.glitch, rate: 12, bands: 12 } }],
      w,
      h,
      effectTime,
    )
  }
  ctx.restore()
}

function imageWidth(src: CanvasImageSource): number {
  if (src instanceof HTMLImageElement) return src.naturalWidth
  if (src instanceof HTMLVideoElement) return src.videoWidth
  if (src instanceof ImageBitmap) return src.width
  if (src instanceof HTMLCanvasElement) return src.width
  return 0
}

function imageHeight(src: CanvasImageSource): number {
  if (src instanceof HTMLImageElement) return src.naturalHeight
  if (src instanceof HTMLVideoElement) return src.videoHeight
  if (src instanceof ImageBitmap) return src.height
  if (src instanceof HTMLCanvasElement) return src.height
  return 0
}

/* -------------------------------------------------------------------- text */

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split('\n')) {
    if (paragraph.trim() === '') {
      out.push('')
      continue
    }
    const words = paragraph.split(/\s+/)
    let line = ''
    for (const word of words) {
      const attempt = line ? `${line} ${word}` : word
      if (ctx.measureText(attempt).width > maxWidth && line) {
        out.push(line)
        line = word
      } else {
        line = attempt
      }
    }
    if (line) out.push(line)
  }
  return out
}

function drawTextClip(ctx: CanvasRenderingContext2D, clip: Clip, job: DrawJob, w: number, h: number): void {
  const style = clip.text
  if (!style) return
  const local = job.timeTicks - clip.start
  drawTextBlock(ctx, style, {
    width: w,
    height: h,
    centerX: w * (0.5 + valueAt(clip, 'x', local, clip.transform.x)),
    centerY: h * (0.5 + valueAt(clip, 'y', local, clip.transform.y)),
    scale: job.scaleMul,
    alpha: job.alpha,
    local,
    longestLine: 0.86 * w,
  })
}

export function drawTextBlock(
  ctx: CanvasRenderingContext2D,
  style: TextStyle,
  opts: {
    width: number
    height: number
    centerX: number
    centerY: number
    scale: number
    alpha: number
    local: number
    longestLine: number
  },
): void {
  const fontSize = style.fontSize * opts.height
  ctx.save()
  ctx.font = `${style.weight} ${fontSize}px ${style.fontFamily}`
  ctx.textBaseline = 'middle'
  ctx.direction = style.rtl ? 'rtl' : 'ltr'
  ctx.textAlign = 'center'
  const content = style.uppercase ? style.content.toUpperCase() : style.content
  const lines = wrapLines(ctx, content, opts.longestLine)
  const lineHeight = fontSize * style.lineHeight
  const blockHeight = lines.length * lineHeight

  let alpha = opts.alpha
  let offsetY = 0
  let popScale = 1
  if (style.animation === 'fade') alpha *= clamp01(opts.local / 300_000)
  if (style.animation === 'slide') {
    const p = easeOut(clamp01(opts.local / 400_000))
    offsetY = (1 - p) * fontSize * 0.6
    alpha *= p
  }
  if (style.animation === 'pop') {
    const p = clamp01(opts.local / 260_000)
    popScale = 0.82 + easeOut(p) * 0.18
  }

  ctx.globalAlpha = alpha
  ctx.translate(opts.centerX, opts.centerY + offsetY)
  ctx.scale(opts.scale * popScale, opts.scale * popScale)

  if (style.background && style.background !== 'transparent') {
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width), 0)
    const padX = fontSize * 0.4
    const padY = fontSize * 0.24
    ctx.fillStyle = style.background
    const bw = widest + padX * 2
    const bh = blockHeight + padY * 2
    roundRect(ctx, -bw / 2, -bh / 2, bw, bh, fontSize * 0.12)
    ctx.fill()
  }

  const startY = -blockHeight / 2 + lineHeight / 2
  lines.forEach((line, i) => {
    const lineWidth = ctx.measureText(line).width
    let x = 0
    if (style.align === 'left') x = -opts.longestLine / 2
    if (style.align === 'right') x = opts.longestLine / 2
    ctx.textAlign = style.align === 'left' ? 'left' : style.align === 'right' ? 'right' : 'center'
    if (style.align === 'center') x = 0
    const y = startY + i * lineHeight
    if (style.shadow > 0) {
      ctx.save()
      ctx.shadowColor = `rgba(0,0,0,${Math.min(0.85, style.shadow + 0.25)})`
      ctx.shadowBlur = fontSize * style.shadow
      ctx.shadowOffsetY = fontSize * style.shadow * 0.35
      ctx.fillStyle = style.color
      ctx.fillText(line, x, y)
      ctx.restore()
    }
    if (style.outline > 0) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = fontSize * style.outline
      ctx.strokeStyle = style.outlineColor
      ctx.strokeText(line, x, y)
    }
    ctx.fillStyle = style.color
    ctx.fillText(line, x, y)
    void lineWidth
  })
  ctx.restore()
}

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/* --------------------------------------------------------------- watermark */

export function anchorRect(
  frameW: number,
  frameH: number,
  markW: number,
  markH: number,
  anchor: Anchor,
  margin: number,
): { x: number; y: number } {
  const m = margin * Math.min(frameW, frameH)
  const col = anchor[1]
  const row = anchor[0]
  let x = frameW - markW - m
  let y = frameH - markH - m
  if (col === 'l') x = m
  if (col === 'c') x = (frameW - markW) / 2
  if (row === 't') y = m
  if (row === 'm') y = (frameH - markH) / 2
  return { x, y }
}

function drawWatermarkClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: Clip,
  job: DrawJob,
  sources: FrameSources,
  w: number,
  h: number,
): void {
  const style: WatermarkStyle | undefined = clip.watermark
  if (!style) return
  const local = Math.max(0, job.timeTicks - clip.start)
  // job.alpha already carries the clip's opacity and its own fades.
  let alpha = job.alpha * style.opacity
  if (style.fadeIn > 0) alpha *= clamp01(local / style.fadeIn)
  if (style.fadeOut > 0) alpha *= clamp01((clip.duration - local) / style.fadeOut)
  alpha = clamp01(alpha)
  if (alpha <= 0.002) return

  ctx.save()
  ctx.globalAlpha = alpha
  if (style.source === 'image') {
    const asset = assetById(project, clip.assetId)
    const src = clip.assetId ? sources.image(clip) : null
    if (!src || !asset) {
      ctx.restore()
      return
    }
    const iw = imageWidth(src)
    const ih = imageHeight(src)
    if (!iw || !ih) {
      ctx.restore()
      return
    }
    const targetW = w * style.width
    const targetH = (ih / iw) * targetW
    const pos = anchorRect(w, h, targetW, targetH, style.anchor, style.margin)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src, pos.x, pos.y, targetW, targetH)
    ctx.restore()
    return
  }

  // Text mark: measured at a nominal size, then scaled to the requested width.
  const base = 100
  ctx.font = `600 ${base}px ${style.fontFamily}`
  const targetW = w * style.width
  const measured = Math.max(1, ctx.measureText(style.text).width)
  const scale = targetW / measured
  const textW = measured * scale
  const textH = base * 1.2 * scale
  const pos = anchorRect(w, h, textW, textH, style.anchor, style.margin)
  ctx.translate(pos.x + textW / 2, pos.y + textH / 2)
  ctx.scale(scale, scale)
  ctx.fillStyle = style.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(0,0,0,0.55)'
  ctx.shadowBlur = base * 0.12
  ctx.fillText(style.text, 0, 0)
  ctx.restore()
}

/** Safe-area guides are chrome, drawn over the preview canvas not into renders. */
export function drawGuides(ctx: CanvasRenderingContext2D, w: number, h: number, kind: 'title' | 'action' | 'third'): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(239,230,216,0.45)'
  ctx.setLineDash([6, 6])
  ctx.lineWidth = Math.max(1, w / 960)
  if (kind === 'third') {
    for (let i = 1; i < 3; i++) {
      ctx.beginPath()
      ctx.moveTo((w / 3) * i, 0)
      ctx.lineTo((w / 3) * i, h)
      ctx.moveTo(0, (h / 3) * i)
      ctx.lineTo(w, (h / 3) * i)
      ctx.stroke()
    }
  } else {
    const inset = kind === 'title' ? 0.1 : 0.05
    ctx.strokeRect(w * inset, h * inset, w * (1 - inset * 2), h * (1 - inset * 2))
    if (kind === 'title') {
      const bottom = 0.2
      ctx.beginPath()
      ctx.moveTo(0, h * (1 - bottom))
      ctx.lineTo(w, h * (1 - bottom))
      ctx.stroke()
    }
  }
  ctx.restore()
}
