import { describe, expect, it } from 'vitest'
import { SCHEMA_VERSION, createProject } from '../src/core/model'
import { migrateProject, parseProjectJson, serializeProject, summarize } from '../src/core/serialize'
import { addAssetClip } from '../src/core/ops'
import { secToTicks } from '../src/core/time'

describe('project migration', () => {
  it('upgrades a minimal version-1 document', () => {
    const legacy = {
      schemaVersion: 1,
      id: 'prj_old',
      name: 'Old project',
      sequence: { width: 1280, height: 720, fps: 25, tracks: [] },
    }
    const project = migrateProject(legacy)
    expect(project).not.toBeNull()
    expect(project!.schemaVersion).toBe(SCHEMA_VERSION)
    expect(project!.sequence.width).toBe(1280)
    expect(project!.sequence.fps).toBe(25)
    expect(project!.sequence.tracks.length).toBeGreaterThan(0)
    expect(project!.seo.title).toBe('')
    expect(project!.markers).toEqual([])
  })

  it('drops a document from the future instead of guessing', () => {
    expect(migrateProject({ schemaVersion: SCHEMA_VERSION + 1, id: 'x', name: 'y' })).toBeNull()
  })

  it('refuses documents without an id or name', () => {
    expect(migrateProject({ schemaVersion: 1, name: 'no id' })).toBeNull()
    expect(migrateProject({ schemaVersion: 1, id: 'x' })).toBeNull()
    expect(migrateProject('nonsense')).toBeNull()
    expect(migrateProject(null)).toBeNull()
  })

  it('repairs malformed clips instead of throwing', () => {
    const legacy = {
      schemaVersion: 2,
      id: 'prj_bad',
      name: 'Broken',
      sequence: {
        width: 1920,
        height: 1080,
        fps: 30,
        tracks: [
          {
            id: 'trk_1',
            kind: 'video',
            clips: [
              { id: 'a', duration: 0, start: 0 },
              { id: 'b', duration: 1000, start: -50, kind: 'video' },
            ],
          },
        ],
      },
    }
    const project = migrateProject(legacy)
    expect(project).not.toBeNull()
    const clips = project!.sequence.tracks[0].clips
    expect(clips).toHaveLength(1)
    expect(clips[0].start).toBe(0)
  })
})

describe('serialisation', () => {
  it('round-trips a project through JSON', () => {
    const project = createProject({ name: 'Round trip', width: 1920, height: 1080, fps: 30 })
    const parsed = parseProjectJson(serializeProject(project))
    expect(parsed).not.toBeNull()
    expect(parsed!.id).toBe(project.id)
    expect(parsed!.sequence.width).toBe(1920)
    expect(parsed!.sequence.tracks).toHaveLength(project.sequence.tracks.length)
  })

  it('returns null for invalid JSON', () => {
    expect(parseProjectJson('{not json')).toBeNull()
  })

  it('summarises duration from the longest track', () => {
    const project = createProject({ name: 'Summary', width: 1920, height: 1080, fps: 30 })
    const asset = {
      id: 'ast_1',
      name: 'clip.mp4',
      kind: 'video' as const,
      mime: 'video/mp4',
      size: 10,
      duration: secToTicks(10),
      width: 1920,
      height: 1080,
      fps: 30,
      sampleRate: 0,
      channels: 0,
      hash: 'h',
      blobKey: 'k',
      thumbnailKey: null,
      importedAt: 0,
      status: 'ready' as const,
      warning: null,
    }
    project.assets.push(asset)
    const track = project.sequence.tracks.find((t) => t.kind === 'video')!
    addAssetClip(project, asset, track.id, secToTicks(2))
    const summary = summarize(project)
    expect(summary.duration).toBe(secToTicks(12))
    expect(summary.id).toBe(project.id)
  })
})
