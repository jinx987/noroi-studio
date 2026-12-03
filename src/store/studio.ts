import { create } from 'zustand'
import {
  type BrandingProfile,
  type Clip,
  type Marker,
  type MarkerKind,
  type MediaAsset,
  type Project,
  type ProjectSummary,
  type Track,
  type TrackKind,
  assetById,
  clipById,
  createProject,
  sequenceDuration,
} from '../core/model'
import {
  canRedo,
  canUndo,
  clone,
  commit,
  initHistory,
  redo as redoHistory,
  undo as undoHistory,
  type HistoryState,
} from '../core/history'
import * as ops from '../core/ops'
import { findMissingAssets, importMediaFile, relinkAsset } from '../core/media'
import {
  defaultSettings,
  deleteBranding,
  deleteProject as deleteProjectRow,
  listBranding,
  listProjects,
  loadProject,
  loadSettings,
  saveBranding,
  saveProject,
  saveSettings,
  storageReport,
  writeRecovery,
  type AppSettings,
  type StorageReport,
} from '../core/storage'
import { migrateProject, summarize } from '../core/serialize'
import { frameToTicks, snapTicksToFrame } from '../core/time'

export interface Notice {
  id: string
  kind: 'info' | 'success' | 'warning' | 'error'
  text: string
  detail?: string
  at: number
}

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

interface StudioState {
  ready: boolean
  projects: ProjectSummary[]
  project: Project | null
  history: HistoryState<Project> | null
  selectedClipIds: string[]
  activeTrackId: string | null
  playhead: number
  playing: boolean
  zoom: number
  settings: AppSettings
  branding: BrandingProfile[]
  storage: StorageReport | null
  saveState: SaveState
  lastSaved: number
  notices: Notice[]
  missingAssetIds: string[]
  importBusy: boolean

  init: () => Promise<void>
  refreshProjects: () => Promise<void>
  createNewProject: (opts: {
    name: string
    width: number
    height: number
    fps: number
    sampleRate?: number
    folder?: string | null
    template?: string
  }) => Promise<Project>
  openProject: (id: string) => Promise<void>
  addProject: (project: Project) => Promise<void>
  closeProject: () => void
  removeProject: (id: string) => Promise<void>
  duplicateProject: (id: string) => Promise<void>
  saveNow: () => Promise<void>
  apply: (label: string, mutate: (draft: Project) => void) => void
  undo: () => void
  redo: () => void
  setPlayhead: (ticks: number) => void
  setPlaying: (playing: boolean) => void
  selectClip: (id: string | null, additive?: boolean) => void
  selectTrack: (id: string | null) => void
  setZoom: (pxPerSecond: number) => void
  importFiles: (files: File[]) => Promise<MediaAsset[]>
  relink: (assetId: string, file: File) => Promise<void>
  addAssetToTimeline: (assetId: string, trackId?: string, atTicks?: number) => string | null
  splitAtPlayhead: () => void
  deleteSelection: (ripple?: boolean) => void
  duplicateSelection: () => void
  toggleTrack: (trackId: string, key: 'locked' | 'muted' | 'hidden' | 'solo') => void
  addTrack: (kind: TrackKind) => void
  removeTrack: (trackId: string) => void
  moveTrack: (trackId: string, direction: -1 | 1) => void
  addMarkerAt: (kind: MarkerKind, label: string, ticks?: number) => void
  removeMarker: (id: string) => void
  updateSettings: (patch: Partial<AppSettings>) => void
  saveBrandingProfile: (profile: BrandingProfile) => Promise<void>
  removeBrandingProfile: (id: string) => Promise<void>
  refreshStorage: () => Promise<void>
  verifyMedia: () => Promise<void>
  notice: (kind: Notice['kind'], text: string, detail?: string) => void
  dismissNotice: (id: string) => void
  updateProjectMeta: (mutate: (draft: Project) => void, label: string) => void
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null
let autosavePromise: Promise<void> | null = null

function scheduleAutosave(get: () => StudioState, seconds: number): void {
  if (autosaveTimer) clearTimeout(autosaveTimer)
  autosaveTimer = setTimeout(() => {
    void get().saveNow()
  }, Math.max(500, seconds * 1000))
}

export const useStudio = create<StudioState>((set, get) => ({
  ready: false,
  projects: [],
  project: null,
  history: null,
  selectedClipIds: [],
  activeTrackId: null,
  playhead: 0,
  playing: false,
  zoom: 80,
  settings: defaultSettings,
  branding: [],
  storage: null,
  saveState: 'idle',
  lastSaved: 0,
  notices: [],
  missingAssetIds: [],
  importBusy: false,

  init: async () => {
    try {
      const [settings, projects, branding, storage] = await Promise.all([
        loadSettings(),
        listProjects(),
        listBranding(),
        storageReport(),
      ])
      set({ settings, projects, branding, storage, ready: true })
      if (settings.lastProjectId) {
        const exists = projects.some((p) => p.id === settings.lastProjectId)
        if (exists) await get().openProject(settings.lastProjectId)
      }
    } catch (error) {
      set({
        ready: true,
        notices: [
          {
            id: `boot-${Date.now()}`,
            kind: 'error',
            text: 'Local storage could not be opened.',
            detail: error instanceof Error ? error.message : String(error),
            at: Date.now(),
          },
        ],
      })
    }
  },

  refreshProjects: async () => {
    set({ projects: await listProjects() })
  },

  createNewProject: async (opts) => {
    const project = createProject(opts)
    await saveProject(project)
    set({
      project,
      history: initHistory(project),
      selectedClipIds: [],
      activeTrackId: project.sequence.tracks.find((t) => t.kind === 'video')?.id ?? null,
      playhead: 0,
      playing: false,
      saveState: 'saved',
      lastSaved: Date.now(),
      missingAssetIds: [],
    })
    await get().refreshProjects()
    const settings = { ...get().settings, lastProjectId: project.id }
    set({ settings })
    await saveSettings(settings)
    return project
  },

  openProject: async (id) => {
    const raw = await loadProject(id)
    const project = raw ? migrateProject(raw) : null
    if (!project) {
      get().notice('error', 'That project could not be opened.', 'The stored document is not a project this version understands.')
      return
    }
    set({
      project,
      history: initHistory(project),
      selectedClipIds: [],
      activeTrackId: project.sequence.tracks.find((t) => t.kind === 'video')?.id ?? null,
      playhead: 0,
      playing: false,
      saveState: 'saved',
      lastSaved: project.updatedAt,
      missingAssetIds: [],
    })
    const settings = { ...get().settings, lastProjectId: project.id }
    set({ settings })
    await saveSettings(settings)
    void get().verifyMedia()
  },

  addProject: async (project) => {
    await saveProject(project)
    await get().refreshProjects()
    await get().openProject(project.id)
  },

  closeProject: () => {
    void get().saveNow()
    set({ project: null, history: null, selectedClipIds: [], playing: false, playhead: 0, missingAssetIds: [] })
  },

  removeProject: async (id) => {
    await deleteProjectRow(id)
    if (get().project?.id === id) get().closeProject()
    await get().refreshProjects()
    get().notice('info', 'Project deleted.')
  },

  duplicateProject: async (id) => {
    const raw = await loadProject(id)
    const project = raw ? migrateProject(raw) : null
    if (!project) return
    const copy: Project = {
      ...clone(project),
      id: `prj_${Math.random().toString(36).slice(2, 12)}`,
      name: `${project.name} copy`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      exports: [],
    }
    await saveProject(copy)
    await get().refreshProjects()
    get().notice('success', 'Project duplicated.')
  },

  saveNow: async () => {
    const { project, history } = get()
    if (!project || !history) return
    if (autosavePromise) await autosavePromise
    set({ saveState: 'saving' })
    autosavePromise = (async () => {
      try {
        const next = { ...history.present, updatedAt: Date.now() }
        await saveProject(next)
        await writeRecovery(next)
        set((s) => ({
          saveState: 'saved',
          lastSaved: next.updatedAt,
          projects: upsertSummary(s.projects, next),
        }))
      } catch (error) {
        set({ saveState: 'error' })
        get().notice('error', 'Autosave failed.', error instanceof Error ? error.message : String(error))
      } finally {
        autosavePromise = null
      }
    })()
    await autosavePromise
  },

  apply: (label, mutate) => {
    const { history, settings } = get()
    if (!history) return
    const draft = clone(history.present)
    try {
      mutate(draft)
    } catch (error) {
      get().notice('error', `“${label}” did not apply.`, error instanceof Error ? error.message : String(error))
      return
    }
    const next = commit(history, draft, label)
    set({
      history: next,
      saveState: 'dirty',
      selectedClipIds: get().selectedClipIds.filter((id) => clipById(next.present, id)),
    })
    scheduleAutosave(get, settings.autosaveSeconds)
  },

  undo: () => {
    const { history } = get()
    if (!history || !canUndo(history)) return
    const next = undoHistory(history)
    set({ history: next, saveState: 'dirty', selectedClipIds: get().selectedClipIds.filter((id) => clipById(next.present, id)) })
    scheduleAutosave(get, get().settings.autosaveSeconds)
  },

  redo: () => {
    const { history } = get()
    if (!history || !canRedo(history)) return
    const next = redoHistory(history)
    set({ history: next, saveState: 'dirty', selectedClipIds: get().selectedClipIds.filter((id) => clipById(next.present, id)) })
    scheduleAutosave(get, get().settings.autosaveSeconds)
  },

  setPlayhead: (ticks) => {
    const project = get().project
    const max = project ? Math.max(sequenceDuration(project.sequence), 1) : ticks
    set({ playhead: Math.max(0, Math.min(max, Math.round(ticks))) })
  },

  setPlaying: (playing) => set({ playing }),

  selectClip: (id, additive) => {
    if (!id) {
      set({ selectedClipIds: [] })
      return
    }
    const current = get().selectedClipIds
    if (additive) {
      set({ selectedClipIds: current.includes(id) ? current.filter((c) => c !== id) : [...current, id] })
    } else {
      set({ selectedClipIds: [id] })
    }
    const project = get().project
    if (project) {
      const found = clipById(project, id)
      if (found) set({ activeTrackId: found.track.id })
    }
  },

  selectTrack: (id) => set({ activeTrackId: id }),

  setZoom: (pxPerSecond) => set({ zoom: Math.max(8, Math.min(600, pxPerSecond)) }),

  importFiles: async (files) => {
    const { project } = get()
    if (!project) {
      get().notice('warning', 'Open a project before importing media.')
      return []
    }
    set({ importBusy: true })
    const accepted: MediaAsset[] = []
    const errors: string[] = []
    const duplicates: string[] = []
    try {
      for (const file of files) {
        const outcome = await importMediaFile(file, [...project.assets, ...accepted])
        if (outcome.error) {
          errors.push(outcome.error)
          continue
        }
        if (!outcome.asset) continue
        if (outcome.duplicateOf) {
          duplicates.push(outcome.asset.name)
          continue
        }
        accepted.push(outcome.asset)
      }
      if (accepted.length) {
        get().apply('Import media', (draft) => {
          for (const asset of accepted) draft.assets.push(asset)
        })
        get().notice('success', `Imported ${accepted.length} file${accepted.length === 1 ? '' : 's'}.`)
      }
      if (duplicates.length) get().notice('info', 'Some files were already in the library.', duplicates.join(', '))
      if (errors.length) get().notice('error', 'Some files could not be read.', errors.join(' · '))
      await get().refreshStorage()
      return accepted
    } finally {
      set({ importBusy: false })
    }
  },

  relink: async (assetId, file) => {
    const project = get().project
    const asset = project?.assets.find((a) => a.id === assetId)
    if (!asset) return
    const updated = await relinkAsset(asset, file)
    get().apply('Relink media', (draft) => {
      const idx = draft.assets.findIndex((a) => a.id === assetId)
      if (idx >= 0) draft.assets[idx] = updated
    })
    set((s) => ({ missingAssetIds: s.missingAssetIds.filter((id) => id !== assetId) }))
    get().notice('success', `Relinked ${updated.name}.`)
  },

  addAssetToTimeline: (assetId, trackId, atTicks) => {
    const project = get().project
    if (!project) return null
    const asset = assetById(project, assetId)
    if (!asset) return null
    let createdId: string | null = null
    get().apply('Add clip', (draft) => {
      const kind = ops.trackKindForAsset(asset)
      const track = trackId
        ? ops.findTrack(draft, trackId) ?? ops.ensureTrack(draft, kind)
        : ops.ensureTrack(draft, kind)
      const start = atTicks ?? get().playhead
      const clip = ops.addAssetClip(draft, asset, track.id, start)
      if (clip) createdId = clip.id
      set({ activeTrackId: track.id })
    })
    if (createdId) set({ selectedClipIds: [createdId] })
    return createdId
  },

  splitAtPlayhead: () => {
    const { project, playhead, selectedClipIds } = get()
    if (!project) return
    const targets = selectedClipIds.length
      ? selectedClipIds
      : project.sequence.tracks.flatMap((t) => t.clips.filter((c) => playhead > c.start && playhead < c.start + c.duration).map((c) => c.id))
    if (!targets.length) {
      get().notice('info', 'Nothing under the playhead to split.')
      return
    }
    get().apply('Split clip', (draft) => {
      for (const id of targets) ops.splitClip(draft, id, playhead)
    })
  },

  deleteSelection: (ripple = false) => {
    const ids = get().selectedClipIds
    if (!ids.length) return
    get().apply(ripple ? 'Ripple delete' : 'Delete clip', (draft) => ops.removeClips(draft, ids, ripple))
    set({ selectedClipIds: [] })
  },

  duplicateSelection: () => {
    const ids = get().selectedClipIds
    if (!ids.length) return
    const created: string[] = []
    get().apply('Duplicate clip', (draft) => {
      for (const id of ids) {
        const clip = ops.duplicateClip(draft, id)
        if (clip) created.push(clip.id)
      }
    })
    if (created.length) set({ selectedClipIds: created })
  },

  toggleTrack: (trackId, key) => {
    get().apply(`Toggle ${key}`, (draft) => {
      const track = ops.findTrack(draft, trackId)
      if (track) track[key] = !track[key]
    })
  },

  addTrack: (kind) => {
    get().apply('Add track', (draft) => {
      const track = ops.ensureTrack(draft, kind)
      if (track) set({ activeTrackId: track.id })
    })
  },

  removeTrack: (trackId) => {
    const project = get().project
    if (!project) return
    const track = project.sequence.tracks.find((t) => t.id === trackId)
    if (!track) return
    if (track.clips.length > 0) {
      get().notice('warning', 'This track still holds clips.', 'Delete them first; nothing was removed.')
      return
    }
    if (project.sequence.tracks.length <= 1) {
      get().notice('warning', 'A sequence needs at least one track.')
      return
    }
    get().apply('Remove track', (draft) => {
      draft.sequence.tracks = draft.sequence.tracks.filter((t) => t.id !== trackId)
    })
  },

  moveTrack: (trackId, direction) => {
    get().apply('Reorder track', (draft) => {
      const tracks = draft.sequence.tracks
      const idx = tracks.findIndex((t) => t.id === trackId)
      const next = idx + direction
      if (idx < 0 || next < 0 || next >= tracks.length) return
      ;[tracks[idx], tracks[next]] = [tracks[next], tracks[idx]]
    })
  },

  addMarkerAt: (kind, label, ticks) => {
    const position = ticks ?? get().playhead
    get().apply('Add marker', (draft) => {
      ops.addMarker(draft, { ticks: position, label, kind })
    })
  },

  removeMarker: (id) => {
    get().apply('Remove marker', (draft) => ops.removeMarker(draft, id))
  },

  updateSettings: (patch) => {
    const settings = { ...get().settings, ...patch }
    set({ settings })
    void saveSettings(settings)
  },

  saveBrandingProfile: async (profile) => {
    await saveBranding(profile)
    set({ branding: await listBranding() })
  },

  removeBrandingProfile: async (id) => {
    await deleteBranding(id)
    set({ branding: await listBranding() })
  },

  refreshStorage: async () => {
    set({ storage: await storageReport() })
  },

  verifyMedia: async () => {
    const project = get().project
    if (!project) return
    const missing = await findMissingAssets(project.assets)
    set({ missingAssetIds: missing })
    if (missing.length) {
      get().notice(
        'warning',
        `${missing.length} media file${missing.length === 1 ? '' : 's'} could not be found in local storage.`,
        'Re-link them from the Media Library; nothing was deleted.',
      )
    }
  },

  notice: (kind, text, detail) => {
    const entry: Notice = { id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, kind, text, detail, at: Date.now() }
    set((s) => ({ notices: [...s.notices.slice(-4), entry] }))
    if (kind !== 'error') {
      setTimeout(() => get().dismissNotice(entry.id), 6000)
    }
  },

  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),

  updateProjectMeta: (mutate, label) => get().apply(label, mutate),
}))

function upsertSummary(list: ProjectSummary[], project: Project): ProjectSummary[] {
  const summary = summarize(project)
  const rest = list.filter((p) => p.id !== summary.id)
  return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt)
}

/* ------------------------------------------------------------------ helpers */

export function currentClips(project: Project): { clip: Clip; track: Track }[] {
  return project.sequence.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track })))
}

export function selectedClip(project: Project | null, ids: string[]): { clip: Clip; track: Track } | null {
  if (!project || ids.length === 0) return null
  return clipById(project, ids[0])
}

export function markersOf(project: Project, kind?: MarkerKind): Marker[] {
  return kind ? project.markers.filter((m) => m.kind === kind) : project.markers
}

export function durationOf(project: Project | null): number {
  return project ? sequenceDuration(project.sequence) : 0
}

export function frameStep(project: Project): number {
  return frameToTicks(1, project.sequence.fps)
}

export function snap(project: Project, ticks: number): number {
  return snapTicksToFrame(ticks, project.sequence.fps)
}

export function clipEnd(project: Project): number {
  return Math.max(durationOf(project), 1)
}
