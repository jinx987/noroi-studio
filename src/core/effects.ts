/**
 * Effect registry. A definition declares its parameters once; the compositor
 * reads `filter` (a CSS canvas filter) and `overlay` (drawn over the finished
 * layer). Both preview and export call the same code, so a graded preview and a
 * graded export cannot drift apart.
 */
import { newId } from './ids'
import type { EffectInstance, KeyframeProp, Clip } from './model'

export type ParamValue = number | string | boolean

export interface ParamDef {
  key: string
  label: string
  type: 'range' | 'toggle' | 'select' | 'color'
  default: ParamValue
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: string[]
}

export type EffectCategory = 'Color' | 'Visual' | 'Audio'

export interface EffectDef {
  type: string
  name: string
  category: EffectCategory
  description: string
  params: ParamDef[]
  filter?: (p: Record<string, ParamValue>) => string
  overlay?: (ctx: CanvasRenderingContext2D, w: number, h: number, p: Record<string, ParamValue>, time: number) => void
}

const n = (p: Record<string, ParamValue>, key: string, fallback = 0): number => {
  const v = p[key]
  return typeof v === 'number' ? v : fallback
}

const s = (p: Record<string, ParamValue>, key: string, fallback = ''): string => {
  const v = p[key]
  return typeof v === 'string' ? v : fallback
}

const range = (
  key: string,
  label: string,
  def: number,
  min: number,
  max: number,
  step = 1,
  unit?: string,
): ParamDef => ({ key, label, type: 'range', default: def, min, max, step, unit })

function hexToRgba(hex: string, alpha: number): string {
  const m = hex.replace('#', '')
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m
  const r = parseInt(full.slice(0, 2), 16) || 0
  const g = parseInt(full.slice(2, 4), 16) || 0
  const b = parseInt(full.slice(4, 6), 16) || 0
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`
}

/** Deterministic noise so a rendered frame is reproducible for the same time. */
function seeded(seed: number): () => number {
  let x = seed || 1
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return ((x >>> 0) % 100000) / 100000
  }
}

function drawGrain(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, time: number): void {
  const step = 2
  const rand = seeded(Math.floor(time * 24) + 7)
  const count = Math.floor((w * h) / (step * step) * 0.55)
  ctx.save()
  ctx.globalAlpha = Math.min(1, Math.max(0, amount))
  for (let i = 0; i < count; i++) {
    const x = rand() * w
    const y = rand() * h
    const v = rand()
    ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.5)'
    ctx.fillRect(x, y, step, step)
  }
  ctx.restore()
}

export const EFFECTS: EffectDef[] = [
  {
    type: 'exposure',
    name: 'Exposure',
    category: 'Color',
    description: 'Overall light level, applied before contrast.',
    params: [range('ev', 'Stops', 0, -2, 2, 0.05, 'EV')],
    filter: (p) => `brightness(${Math.pow(2, n(p, 'ev'))})`,
  },
  {
    type: 'brightness',
    name: 'Brightness',
    category: 'Color',
    description: 'Multiplies every channel.',
    params: [range('amount', 'Brightness', 1, 0.2, 2, 0.01)],
    filter: (p) => `brightness(${n(p, 'amount', 1)})`,
  },
  {
    type: 'contrast',
    name: 'Contrast',
    category: 'Color',
    description: 'Expands or compresses tones away from mid grey.',
    params: [range('amount', 'Contrast', 1, 0.2, 2.5, 0.01)],
    filter: (p) => `contrast(${n(p, 'amount', 1)})`,
  },
  {
    type: 'saturation',
    name: 'Saturation',
    category: 'Color',
    description: '0 is greyscale, 1 is untouched, above 1 is vivid.',
    params: [range('amount', 'Saturation', 1, 0, 2.5, 0.01)],
    filter: (p) => `saturate(${n(p, 'amount', 1)})`,
  },
  {
    type: 'temperature',
    name: 'Temperature',
    category: 'Color',
    description: 'Warm or cool cast. Approximated with a soft-light wash.',
    params: [range('amount', 'Warmth', 0, -1, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount')
      if (Math.abs(v) < 0.005) return
      ctx.save()
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = Math.abs(v) * 0.85
      ctx.fillStyle = v > 0 ? '#ff9a3c' : '#3c8dff'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'tint',
    name: 'Tint',
    category: 'Color',
    description: 'Green to magenta cast.',
    params: [range('amount', 'Tint', 0, -1, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount')
      if (Math.abs(v) < 0.005) return
      ctx.save()
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = Math.abs(v) * 0.8
      ctx.fillStyle = v > 0 ? '#ff4fd8' : '#39d98a'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'shadows',
    name: 'Shadows',
    category: 'Color',
    description: 'Lifts or crushes the dark end of the image.',
    params: [range('amount', 'Shadows', 0, -1, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount')
      if (Math.abs(v) < 0.005) return
      ctx.save()
      ctx.globalCompositeOperation = 'luminosity'
      ctx.globalAlpha = Math.abs(v) * 0.35
      ctx.fillStyle = v > 0 ? '#5c5c6b' : '#000000'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'highlights',
    name: 'Highlights',
    category: 'Color',
    description: 'Recovers or blooms the bright end.',
    params: [range('amount', 'Highlights', 0, -1, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount')
      if (Math.abs(v) < 0.005) return
      ctx.save()
      ctx.globalCompositeOperation = v > 0 ? 'screen' : 'multiply'
      ctx.globalAlpha = Math.abs(v) * 0.22
      ctx.fillStyle = v > 0 ? '#f4ead9' : '#6b5b52'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'blur',
    name: 'Blur',
    category: 'Visual',
    description: 'Gaussian blur in output pixels.',
    params: [range('radius', 'Radius', 0, 0, 24, 0.5, 'px')],
    filter: (p) => `blur(${n(p, 'radius')}px)`,
  },
  {
    type: 'grain',
    name: 'Film grain',
    category: 'Visual',
    description: 'Animated silver-halide noise over the clip.',
    params: [range('amount', 'Amount', 0.18, 0, 0.7, 0.01), range('size', 'Size', 2, 1, 6, 1, 'px')],
    overlay: (ctx, w, h, p, time) => drawGrain(ctx, w, h, n(p, 'amount', 0.18), time),
  },
  {
    type: 'vignette',
    name: 'Vignette',
    category: 'Visual',
    description: 'Darkens the edges, focusing the centre.',
    params: [range('amount', 'Strength', 0.5, 0, 1, 0.01), range('softness', 'Softness', 0.55, 0.05, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const amount = n(p, 'amount', 0.5)
      if (amount <= 0) return
      const inner = Math.max(0.05, 1 - n(p, 'softness', 0.55))
      const grad = ctx.createRadialGradient(
        w / 2, h / 2, Math.min(w, h) * 0.5 * inner,
        w / 2, h / 2, Math.max(w, h) * 0.72,
      )
      grad.addColorStop(0, 'rgba(0,0,0,0)')
      grad.addColorStop(1, `rgba(0,0,0,${amount})`)
      ctx.save()
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'chromatic',
    name: 'Chromatic aberration',
    category: 'Visual',
    description: 'Splits the red and blue channels by a few pixels.',
    params: [range('amount', 'Offset', 3, 0, 18, 0.5, 'px'), range('angle', 'Angle', 0, 0, 360, 1, '°')],
    overlay: (ctx, w, h, p, time) => {
      const off = n(p, 'amount')
      if (off <= 0) return
      const rad = (n(p, 'angle') * Math.PI) / 180
      const dx = Math.cos(rad) * off
      const dy = Math.sin(rad) * off
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = 0.35 + 0.05 * Math.sin(time * 6)
      for (const [color, mx, my] of [
        ['#ff2d55', dx, dy],
        ['#2dd4ff', -dx, -dy],
      ] as const) {
        ctx.fillStyle = color
        ctx.fillRect(mx, my, w, h)
      }
      ctx.restore()
    },
  },
  {
    type: 'glitch',
    name: 'Glitch',
    category: 'Visual',
    description: 'Horizontal slice displacement with an RGB tear.',
    params: [
      range('amount', 'Intensity', 0.35, 0, 1, 0.01),
      range('rate', 'Rate', 6, 1, 24, 1, 'Hz'),
      range('bands', 'Bands', 9, 2, 30, 1),
    ],
    overlay: (ctx, w, h, p, time) => {
      const amount = n(p, 'amount')
      if (amount <= 0) return
      const rand = seeded(Math.floor(time * n(p, 'rate', 6)) + 3)
      const bands = Math.round(n(p, 'bands', 9))
      ctx.save()
      for (let i = 0; i < bands; i++) {
        const y = rand() * h
        const bh = h / bands / 2
        const dx = (rand() - 0.5) * amount * w * 0.12
        ctx.globalAlpha = 0.5
        ctx.drawImage(ctx.canvas, 0, y, w, bh, dx, y, w, bh)
      }
      ctx.globalAlpha = amount * 0.35
      ctx.globalCompositeOperation = 'screen'
      ctx.fillStyle = '#ff2d55'
      ctx.fillRect((rand() - 0.5) * amount * 30, 0, 4, h)
      ctx.fillStyle = '#22e0ff'
      ctx.fillRect((rand() - 0.5) * amount * 30, 0, 3, h)
      ctx.restore()
    },
  },
  {
    type: 'vhs',
    name: 'VHS distortion',
    category: 'Visual',
    description: 'Scanlines, tape wobble and a chroma bleed.',
    params: [range('amount', 'Intensity', 0.5, 0, 1, 0.01), range('lines', 'Line density', 3, 1, 10, 1)],
    overlay: (ctx, w, h, p, time) => {
      const amount = n(p, 'amount', 0.5)
      if (amount <= 0) return
      const lineGap = n(p, 'lines', 3)
      ctx.save()
      ctx.globalAlpha = 0.16 * amount
      ctx.fillStyle = '#000'
      for (let y = 0; y < h; y += lineGap * 2) ctx.fillRect(0, y, w, lineGap)
      ctx.globalAlpha = 0.1 * amount
      ctx.fillStyle = '#7cf0ff'
      const wobble = Math.sin(time * 3) * 6 * amount
      ctx.fillRect(wobble, (time * 90) % h, w, 26 * amount)
      ctx.restore()
    },
  },
  {
    type: 'scanlines',
    name: 'Scanlines',
    category: 'Visual',
    description: 'Interlaced horizontal lines.',
    params: [range('opacity', 'Opacity', 0.18, 0, 0.8, 0.01), range('gap', 'Gap', 2, 1, 8, 1, 'px')],
    overlay: (ctx, w, h, p) => {
      const gap = Math.max(1, n(p, 'gap', 2))
      ctx.save()
      ctx.globalAlpha = n(p, 'opacity', 0.18)
      ctx.fillStyle = '#000'
      for (let y = 0; y < h; y += gap * 2) ctx.fillRect(0, y, w, gap)
      ctx.restore()
    },
  },
  {
    type: 'flicker',
    name: 'Flickering light',
    category: 'Visual',
    description: 'A lamp that is not quite stable.',
    params: [range('amount', 'Depth', 0.25, 0, 1, 0.01), range('rate', 'Rate', 11, 0.5, 30, 0.5, 'Hz')],
    overlay: (ctx, w, h, p, time) => {
      const depth = n(p, 'amount', 0.25)
      const rate = n(p, 'rate', 11)
      const wave = Math.abs(Math.sin(time * rate * Math.PI)) * 0.7 + Math.sin(time * rate * 2.7) * 0.3
      const alpha = Math.max(0, wave) * depth
      if (alpha <= 0.01) return
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'fade',
    name: 'Fade',
    category: 'Visual',
    description: 'Constant opacity offset for the whole clip.',
    params: [range('amount', 'Opacity', 0.75, 0, 1, 0.01)],
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount', 1)
      if (v >= 0.999) return
      ctx.save()
      ctx.globalAlpha = 1 - v
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'desaturate-atmosphere',
    name: 'Desaturated atmosphere',
    category: 'Color',
    description: 'Pulls colour out and cools the shadows.',
    params: [range('amount', 'Strength', 0.5, 0, 1, 0.01)],
    filter: (p) => `saturate(${1 - n(p, 'amount', 0.5) * 0.7}) contrast(${1 + n(p, 'amount', 0.5) * 0.12})`,
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount', 0.5)
      ctx.save()
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = v * 0.5
      ctx.fillStyle = '#243244'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'dark-cinematic',
    name: 'Dark cinematic grade',
    category: 'Color',
    description: 'Crushed blacks, warm highlights, vignette.',
    params: [range('amount', 'Strength', 0.6, 0, 1, 0.01)],
    filter: (p) => {
      const v = n(p, 'amount', 0.6)
      return `contrast(${1 + v * 0.22}) saturate(${1 - v * 0.15}) brightness(${1 - v * 0.06})`
    },
    overlay: (ctx, w, h, p) => {
      const v = n(p, 'amount', 0.6)
      const grad = ctx.createRadialGradient(w / 2, h / 2, h * 0.25, w / 2, h / 2, Math.max(w, h) * 0.7)
      grad.addColorStop(0, 'rgba(0,0,0,0)')
      grad.addColorStop(1, `rgba(0,0,0,${0.5 * v})`)
      ctx.save()
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = v * 0.5
      ctx.fillStyle = '#5b2c1e'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    },
  },
  {
    type: 'audio-gain',
    name: 'Gain',
    category: 'Audio',
    description: 'Level trim in decibels, part of the export audio graph.',
    params: [range('db', 'Gain', 0, -24, 12, 0.5, 'dB')],
  },
  {
    type: 'audio-highpass',
    name: 'High-pass filter',
    category: 'Audio',
    description: 'Removes rumble and handling noise below the cutoff.',
    params: [range('freq', 'Cutoff', 90, 20, 800, 5, 'Hz'), range('q', 'Q', 0.7, 0.1, 4, 0.1)],
  },
  {
    type: 'audio-compressor',
    name: 'Compressor',
    category: 'Audio',
    description: 'Evens out loud and quiet passages.',
    params: [
      range('threshold', 'Threshold', -20, -60, 0, 1, 'dB'),
      range('ratio', 'Ratio', 3, 1, 20, 0.5),
      range('attack', 'Attack', 0.01, 0.001, 0.5, 0.001, 's'),
      range('release', 'Release', 0.25, 0.02, 1, 0.01, 's'),
    ],
  },
  {
    type: 'audio-noise-gate',
    name: 'Noise gate',
    category: 'Audio',
    description: 'Mutes passages below the threshold. Applied sample-side on export.',
    params: [range('threshold', 'Threshold', -45, -80, -10, 1, 'dB'), range('hold', 'Hold', 120, 20, 600, 10, 'ms')],
  },
]

export const effectByType = (type: string): EffectDef | undefined => EFFECTS.find((e) => e.type === type)

export function defaultParams(def: EffectDef): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const p of def.params) out[p.key] = p.default
  return out
}

export function makeEffect(type: string): EffectInstance | null {
  const def = effectByType(type)
  if (!def) return null
  return { id: newId('fx'), type, enabled: true, params: defaultParams(def) }
}

export function filterFor(effects: EffectInstance[]): string {
  const parts: string[] = []
  for (const fx of effects) {
    if (!fx.enabled) continue
    const def = effectByType(fx.type)
    if (!def || !def.filter) continue
    const value = def.filter(fx.params)
    if (value && value !== 'none') parts.push(value)
  }
  return parts.length ? parts.join(' ') : 'none'
}

export function overlayEffects(effects: EffectInstance[]): { def: EffectDef; params: Record<string, ParamValue> }[] {
  const out: { def: EffectDef; params: Record<string, ParamValue> }[] = []
  for (const fx of effects) {
    if (!fx.enabled) continue
    const def = effectByType(fx.type)
    if (def && def.overlay) out.push({ def, params: fx.params })
  }
  return out
}

export function drawOverlays(
  ctx: CanvasRenderingContext2D,
  effects: EffectInstance[],
  w: number,
  h: number,
  time: number,
): void {
  for (const { def, params } of overlayEffects(effects)) def.overlay?.(ctx, w, h, params, time)
}

/* -------------------------------------------------------------- keyframes */

export function valueAt(clip: Clip, prop: KeyframeProp, localTicks: number, fallback: number): number {
  const track = clip.keyframes.find((k) => k.property === prop)
  if (!track || track.keys.length === 0) return fallback
  const keys = [...track.keys].sort((a, b) => a.t - b.t)
  if (localTicks <= keys[0].t) return keys[0].v
  const last = keys[keys.length - 1]
  if (localTicks >= last.t) return last.v
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (localTicks >= a.t && localTicks <= b.t) {
      const span = b.t - a.t || 1
      const t = (localTicks - a.t) / span
      return a.v + (b.v - a.v) * t
    }
  }
  return fallback
}

export function upsertKey(clip: Clip, prop: KeyframeProp, t: number, v: number): void {
  let track = clip.keyframes.find((k) => k.property === prop)
  if (!track) {
    track = { property: prop, keys: [] }
    clip.keyframes.push(track)
  }
  const existing = track.keys.find((k) => Math.abs(k.t - t) < 1)
  if (existing) existing.v = v
  else track.keys.push({ t: Math.max(0, Math.round(t)), v })
  track.keys.sort((a, b) => a.t - b.t)
}

export function hasKeys(clip: Clip): boolean {
  return clip.keyframes.some((k) => k.keys.length > 0)
}

export function hexAlpha(hex: string, alpha: number): string {
  return hexToRgba(hex, alpha)
}

export function paramLabel(def: ParamDef): string {
  return def.label
}

export function describeEffect(fx: EffectInstance): string {
  const def = effectByType(fx.type)
  if (!def) return fx.type
  return def.name
}

export function selectValue(p: Record<string, ParamValue>, key: string, fallback: string): string {
  return s(p, key, fallback)
}
