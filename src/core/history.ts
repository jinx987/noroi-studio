/**
 * Command-based undo/redo. Every mutation of a project is a labelled command
 * applied to a structural clone, so an undo restores the exact previous tree and
 * nothing in the UI can mutate a state that history still points at.
 */

export interface HistoryEntry<T> {
  label: string
  before: T
  after: T
  at: number
}

export interface HistoryState<T> {
  present: T
  past: HistoryEntry<T>[]
  future: HistoryEntry<T>[]
}

export const HISTORY_LIMIT = 120

export function initHistory<T>(present: T): HistoryState<T> {
  return { present, past: [], future: [] }
}

export function commit<T>(state: HistoryState<T>, after: T, label: string, at = Date.now()): HistoryState<T> {
  if (state.present === after) return state
  const entry: HistoryEntry<T> = { label, before: state.present, after, at }
  const past = [...state.past, entry]
  if (past.length > HISTORY_LIMIT) past.shift()
  return { present: after, past, future: [] }
}

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  const entry = state.past[state.past.length - 1]
  if (!entry) return state
  return {
    present: entry.before,
    past: state.past.slice(0, -1),
    future: [entry, ...state.future],
  }
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  const entry = state.future[0]
  if (!entry) return state
  return {
    present: entry.after,
    past: [...state.past, entry],
    future: state.future.slice(1),
  }
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0
}

export function undoLabel<T>(state: HistoryState<T>): string | null {
  return state.past.length ? state.past[state.past.length - 1].label : null
}

export function redoLabel<T>(state: HistoryState<T>): string | null {
  return state.future.length ? state.future[0].label : null
}

/** Deep clone that works for the plain-JSON project tree. */
export function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value)) as T
}
