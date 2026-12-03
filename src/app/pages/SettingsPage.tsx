import { useEffect, useRef, useState } from 'react'
import { Database, HardDrive, ShieldCheck } from 'lucide-react'
import { useStudio } from '../../store/studio'
import { Badge, Button, Field, Select, Toggle } from '../ui'
import { parseProjectJson } from '../../core/serialize'
import { clearRecovery, requestPersistence, type StorageReport } from '../../core/storage'
import { detectCapabilities, type Capabilities } from '../../core/export'
import { formatBytes } from './Media'
import type { Workspace } from '../App'

const SHORTCUTS = [
  ['Space', 'Play / pause'],
  ['← / →', 'One frame back / forward'],
  ['Shift + ← / →', 'One second back / forward'],
  ['Home / End', 'Start / end of sequence'],
  ['S', 'Split at playhead'],
  ['Delete', 'Delete selection'],
  ['Shift + Delete', 'Ripple delete'],
  ['Ctrl/Cmd + D', 'Duplicate selection'],
  ['Ctrl/Cmd + Z', 'Undo'],
  ['Ctrl/Cmd + Shift + Z', 'Redo'],
  ['M', 'Add chapter marker'],
  ['+ / -', 'Zoom timeline'],
  ['Ctrl/Cmd + S', 'Save now'],
  ['Ctrl/Cmd + wheel', 'Zoom around the pointer'],
]

export default function SettingsPage({ go }: { go: (w: Workspace) => void }) {
  const settings = useStudio((s) => s.settings)
  const updateSettings = useStudio((s) => s.updateSettings)
  const project = useStudio((s) => s.project)
  const storage = useStudio((s) => s.storage)
  const refreshStorage = useStudio((s) => s.refreshStorage)
  const notice = useStudio((s) => s.notice)
  const openProject = useStudio((s) => s.openProject)
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [report, setReport] = useState<StorageReport | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void detectCapabilities().then(setCaps)
    void refreshStorage().then(() => setReport(useStudio.getState().storage))
  }, [refreshStorage])

  useEffect(() => {
    setReport(storage)
  }, [storage])

  const exportJson = () => {
    if (!project) {
      notice('warning', 'Open a project first.')
      return
    }
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${project.name.replace(/[^\w-]+/g, '_')}.noroi.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 15_000)
  }

  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h2>Settings</h2>
          <p>Editor preferences, local storage, recovery and the honest capability report for this device.</p>
        </div>
      </div>

      <div className="grid two" style={{ marginBottom: 16 }}>
        <div className="panel">
          <div className="panel-head">
            <h3>Editor</h3>
          </div>
          <div className="panel-body stack-8">
            <Field label="Autosave interval">
              <Select
                value={String(settings.autosaveSeconds)}
                options={[
                  { value: '1', label: 'Every second' },
                  { value: '2', label: 'Every 2 seconds' },
                  { value: '5', label: 'Every 5 seconds' },
                  { value: '10', label: 'Every 10 seconds' },
                ]}
                onChange={(v) => updateSettings({ autosaveSeconds: Number(v) })}
              />
            </Field>
            <Field label="Preview resolution">
              <Select
                value={settings.previewResolution}
                options={[
                  { value: 'third', label: 'One third (fastest)' },
                  { value: 'half', label: 'Half' },
                  { value: 'full', label: 'Full resolution' },
                ]}
                onChange={(v) => updateSettings({ previewResolution: v as 'half' | 'third' | 'full' })}
              />
            </Field>
            <Toggle checked={settings.showGuides} onChange={(v) => updateSettings({ showGuides: v })} label="Show safe-area guides in the preview" />
            <Toggle checked={settings.proxyPreview} onChange={(v) => updateSettings({ proxyPreview: v })} label="Prefer lower-resolution preview (proxy placeholder)" />
            <p className="tiny muted" style={{ margin: 0 }}>
              Proxy generation is not implemented; the toggle is stored but changes nothing yet. Reduce preview resolution instead —
              that is real and reduces compositing cost.
            </p>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>Storage</h3>
          </div>
          <div className="panel-body stack-8">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small"><HardDrive size={12} /> Used</span>
              <span className="tiny mono">{formatBytes(report?.usage ?? 0)}</span>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small">Quota</span>
              <span className="tiny mono">{report?.quota ? formatBytes(report.quota) : 'unknown'}</span>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small"><Database size={12} /> Media store</span>
              <Badge tone={report?.opfs ? 'ok' : 'warn'}>{report?.opfs ? 'OPFS' : 'IndexedDB fallback'}</Badge>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="small"><ShieldCheck size={12} /> Persistent</span>
              <Badge tone={report?.persisted ? 'ok' : 'warn'}>{report?.persisted ? 'yes' : 'not granted'}</Badge>
            </div>
            <div className="row">
              <Button
                size="sm"
                onClick={async () => {
                  const granted = await requestPersistence()
                  notice(granted ? 'success' : 'warning', granted ? 'Storage will not be evicted silently.' : 'The browser declined persistent storage.', granted ? undefined : 'Keep project files exported as JSON backups.')
                  await refreshStorage()
                }}
              >
                Request persistence
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void refreshStorage()}>Refresh</Button>
            </div>
            <p className="tiny muted" style={{ margin: 0 }}>
              Browser storage is never guaranteed. Media files in this build stay in the browser; export project JSON for backups.
            </p>
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <h3>Project data</h3>
        </div>
        <div className="panel-body stack-8">
          <div className="row wrap">
            <Button onClick={exportJson} disabled={!project}>Export project JSON</Button>
            <Button onClick={() => fileRef.current?.click()}>Import project JSON</Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                const parsed = parseProjectJson(await file.text())
                if (!parsed) {
                  notice('error', 'That file is not a readable NOROI project.')
                  return
                }
                await useStudio.getState().addProject(parsed)
                notice('success', `Imported “${parsed.name}”.`)
                go('editor')
              }}
            />
            <Button
              variant="ghost"
              onClick={async () => {
                if (!project) return
                await clearRecovery(project.id)
                notice('info', 'Recovery snapshot cleared for this project.')
              }}
              disabled={!project}
            >
              Clear recovery snapshot
            </Button>
            <div className="spacer" />
            {project ? (
              <Button size="sm" variant="ghost" onClick={() => void openProject(project.id)}>
                Reopen from disk
              </Button>
            ) : null}
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>
            Projects are schema version 3. Older documents are migrated on open; unknown fields are dropped rather than trusted.
          </p>
        </div>
      </div>

      <div className="grid two">
        <div className="panel">
          <div className="panel-head">
            <h3>Keyboard</h3>
          </div>
          <table className="data">
            <tbody>
              {SHORTCUTS.map(([keys, action]) => (
                <tr key={keys}>
                  <td style={{ width: 180 }}><span className="kbd">{keys}</span></td>
                  <td className="muted">{action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="stack-12">
          <div className="panel">
            <div className="panel-head">
              <h3>This device</h3>
            </div>
            <div className="panel-body stack-8">
              <Cap label="WebCodecs" ok={Boolean(caps?.webCodecs)} />
              <Cap label="H.264 encode" ok={Boolean(caps?.h264Encode)} />
              <Cap label="AAC encode" ok={Boolean(caps?.aacEncode)} />
              <Cap label="MediaRecorder" ok={Boolean(caps?.mediaRecorder)} />
              <Cap label="OPFS" ok={Boolean(caps?.opfs)} />
              <Cap label="WebGPU" ok={Boolean(caps?.webgpu)} optional />
              <Cap label="Service worker" ok={'serviceWorker' in navigator} />
              {caps?.notes.map((n, i) => (
                <p key={i} className="tiny" style={{ color: '#e3c98f', margin: 0 }}>{n}</p>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Known limitations</h3>
            </div>
            <div className="panel-body stack-8 tiny muted">
              <p style={{ margin: 0 }}>Tested in Chromium during development. Firefox and Safari are not verified; H.264 export may fall back to WebM there.</p>
              <p style={{ margin: 0 }}>Effects run on the 2D canvas. No GPU compute path or FFmpeg.wasm fallback is bundled.</p>
              <p style={{ margin: 0 }}>Speech transcription, subject tracking, LUT loading, curves and proxy transcoding are not implemented.</p>
              <p style={{ margin: 0 }}>YouTube upload is not implemented; metadata is prepared locally only.</p>
              <p style={{ margin: 0 }}>Nothing is sent to a server. Clearing site data deletes projects and media.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Cap({ label, ok, optional }: { label: string; ok: boolean; optional?: boolean }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <span className="small">{label}</span>
      <Badge tone={ok ? 'ok' : optional ? 'default' : 'warn'}>{ok ? 'available' : optional ? 'n/a' : 'missing'}</Badge>
    </div>
  )
}
