import { describe, expect, it } from 'vitest'
import { HISTORY_LIMIT, canRedo, canUndo, commit, initHistory, redo, undo } from '../src/core/history'

describe('command history', () => {
  it('starts with no undo or redo', () => {
    const state = initHistory({ n: 0 })
    expect(canUndo(state)).toBe(false)
    expect(canRedo(state)).toBe(false)
  })

  it('undo restores the exact previous value and redo restores the next', () => {
    let state = initHistory({ n: 0 })
    state = commit(state, { n: 1 }, 'increment')
    state = commit(state, { n: 2 }, 'increment')
    expect(state.present.n).toBe(2)
    state = undo(state)
    expect(state.present.n).toBe(1)
    state = undo(state)
    expect(state.present.n).toBe(0)
    state = redo(state)
    expect(state.present.n).toBe(1)
  })

  it('a new command clears the redo stack', () => {
    let state = initHistory({ n: 0 })
    state = commit(state, { n: 1 }, 'a')
    state = undo(state)
    expect(canRedo(state)).toBe(true)
    state = commit(state, { n: 5 }, 'b')
    expect(canRedo(state)).toBe(false)
    expect(state.present.n).toBe(5)
  })

  it('does not record a no-op', () => {
    const present = { n: 0 }
    const state = commit(initHistory(present), present, 'nothing')
    expect(state.past).toHaveLength(0)
  })

  it('caps the stack length', () => {
    let state = initHistory({ n: 0 })
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) state = commit(state, { n: i }, `step ${i}`)
    expect(state.past).toHaveLength(HISTORY_LIMIT)
    expect(state.past[state.past.length - 1].after.n).toBe(HISTORY_LIMIT + 20)
  })

  it('keeps labels for the UI', () => {
    let state = initHistory({ n: 0 })
    state = commit(state, { n: 1 }, 'Split clip')
    expect(state.past[0].label).toBe('Split clip')
  })
})
