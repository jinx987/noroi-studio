import { describe, expect, it } from 'vitest'
import { EFFECTS, defaultParams, effectByType, filterFor, makeEffect, upsertKey, valueAt } from '../src/core/effects'
import { createClip } from '../src/core/model'

describe('effect registry', () => {
  it('every effect has a unique type and at least a name', () => {
    const types = EFFECTS.map((e) => e.type)
    expect(new Set(types).size).toBe(types.length)
    expect(EFFECTS.every((e) => e.name.length > 0 && e.category)).toBe(true)
  })

  it('creates an instance with default parameters', () => {
    const fx = makeEffect('brightness')
    expect(fx).not.toBeNull()
    expect(fx!.enabled).toBe(true)
    expect(fx!.params.amount).toBe(1)
    expect(defaultParams(effectByType('brightness')!).amount).toBe(1)
  })

  it('returns null for an unknown effect', () => {
    expect(makeEffect('does-not-exist')).toBeNull()
  })

  it('builds a canvas filter string from enabled filter effects', () => {
    const fx = makeEffect('blur')
    fx!.params.radius = 6
    const filter = filterFor([fx!])
    expect(filter).toBe('blur(6px)')
  })

  it('omits disabled effects from the filter chain', () => {
    const fx = makeEffect('blur')
    fx!.enabled = false
    expect(filterFor([fx!])).toBe('none')
  })

  it('combines several filters', () => {
    const a = makeEffect('contrast')!
    const b = makeEffect('saturation')!
    const filter = filterFor([a, b])
    expect(filter).toContain('contrast(')
    expect(filter).toContain('saturate(')
  })
})

describe('keyframe interpolation', () => {
  it('falls back to the base value with no keys', () => {
    const clip = createClip({ trackId: 't', kind: 'video' })
    expect(valueAt(clip, 'opacity', 5000, 0.8)).toBe(0.8)
  })

  it('holds the first and last values outside the key range', () => {
    const clip = createClip({ trackId: 't', kind: 'video' })
    upsertKey(clip, 'opacity', 1000, 0)
    upsertKey(clip, 'opacity', 3000, 1)
    expect(valueAt(clip, 'opacity', 0, 1)).toBe(0)
    expect(valueAt(clip, 'opacity', 9000, 1)).toBe(1)
  })

  it('interpolates linearly in between', () => {
    const clip = createClip({ trackId: 't', kind: 'video' })
    upsertKey(clip, 'scale', 0, 1)
    upsertKey(clip, 'scale', 2000, 2)
    expect(valueAt(clip, 'scale', 1000, 1)).toBeCloseTo(1.5)
  })

  it('replaces a key at the same tick instead of stacking', () => {
    const clip = createClip({ trackId: 't', kind: 'video' })
    upsertKey(clip, 'x', 1000, 0.2)
    upsertKey(clip, 'x', 1000, 0.6)
    expect(clip.keyframes[0].keys).toHaveLength(1)
    expect(clip.keyframes[0].keys[0].v).toBe(0.6)
  })

  it('keeps keys sorted', () => {
    const clip = createClip({ trackId: 't', kind: 'video' })
    upsertKey(clip, 'y', 3000, 1)
    upsertKey(clip, 'y', 1000, 0)
    expect(clip.keyframes[0].keys.map((k) => k.t)).toEqual([1000, 3000])
  })
})
