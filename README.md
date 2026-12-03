# NOROI STUDIO

A local-first video editing and YouTube production app that runs entirely in the
browser tab. Media is copied into the browser's own storage, decoded by the
platform, composited on a canvas and encoded with WebCodecs. No account, no
upload, no server.

## Run it

```sh
cd noroi-studio
bun install
bun run dev        # http://127.0.0.1:5190
bun run build      # typecheck + production bundle into dist/
bun test           # 70 unit tests over the engine
```

Chrome or Edge is the tested path (Chrome 94+ for WebCodecs H.264). Firefox and
Safari are **not** verified; see *Known limits*.

## What is actually implemented

| Area | State |
| --- | --- |
| Projects: create, template, folders, search, sort, duplicate, delete, JSON import/export | working |
| Media import: MP4/MOV/WebM/MKV where decodable, MP3/WAV/AAC/OGG/FLAC, PNG/JPEG/WebP/SVG/GIF | working |
| Probing: duration, resolution, estimated fps, audio sample rate/channels, thumbnails, peak envelopes, duplicate detection, missing-file detection and re-link | working |
| Multitrack timeline: video/overlay/text/audio tracks, drag from library, move, trim, split, duplicate, ripple delete, snapping, zoom, canvas-drawn, track lock/mute/hide/solo/reorder | working |
| Undo/redo: every mutation is a labelled command over a cloned project | working |
| Preview: composited playback, frame stepping, scrubbing, full-res/half/third preview, safe guides, fullscreen | working |
| Clip controls: position, scale, rotation, crop, opacity, speed, reverse, freeze frame, fades, transition-in, keyframes for opacity/scale/position/rotation | working |
| Effects: exposure, brightness, contrast, saturation, temperature, tint, shadows, highlights, blur, grain, vignette, chromatic aberration, glitch, VHS, scanlines, flicker, fade, desaturated atmosphere, dark cinematic | working |
| Transitions: crossfade, fade from black, wipe, zoom, glitch | working |
| Text/subtitles: styled titles with outline/shadow/background, animations, RTL, SRT import/export, four subtitle presets | working |
| Watermarks/branding: text or image marks, margins/anchors/opacity/fades, keyframes, presets, branding profiles and templates | working |
| Audio: per-track and per-clip levels, mute/solo, fades, normalisation, waveform, silence suggestions; offline mix with high-pass, compressor, gain and a sample-side noise gate | working |
| Export: MP4 via WebCodecs H.264 + AAC, WebM via MediaRecorder, presets, custom size/rate/bitrate, progress, cancel, history, **re-verified output** | working |
| Shorts: derive an independent 9:16 project from a range, cover-scale reframe, templates | working |
| YouTube SEO: titles, description sections, tags, chapters with YouTube validation, checklist scoring, templates, upload-package text | working |
| Thumbnails: layer editor, text/image/bar layers, presets, mobile preview, pixel-measured readability checks, JPEG export | working |
| Offline shell: manifest + service worker registered in production builds | working |
| Speech transcription, subject tracking, auto-reframe, curves, colour wheels, LUTs, sharpening, proxy transcoding, FFmpeg.wasm, WebGPU effects, YouTube upload | **not built** (listed in-app, no dead buttons) |

## Architecture

```
src/
  core/                  engine — no React, no JSX, unit-tested
    time.ts              integer ticks at 90 kHz; frame <-> tick; timecode
    model.ts             versioned project/sequence/track/clip/asset entities
    ids.ts               stable ids, content hash for duplicate detection
    history.ts           command stack (commit / undo / redo / limit)
    ops.ts               all timeline mutations: add, split, trim, move,
                         ripple delete, freeze, speed, markers, watermark
    effects.ts           effect registry, canvas filter chain, overlays,
                         keyframe interpolation
    compositor.ts        renderProjectFrame — the single render path
    playback.ts          MediaPool (one element per clip) + sync/seeking
    audio.ts             offline mix, noise gate, peaks, loudness, silence
    analysis.ts          scene-cut and black-frame detection on real frames
    export.ts            capability detection, WebCodecs encode, mp4 mux,
                         MediaRecorder fallback, output verification
    media.ts             import pipeline, probing, thumbnails, peaks
    storage.ts           IndexedDB (projects, settings, recovery) + OPFS blobs
    serialize.ts         schema migration v1..v3, summaries
    seo.ts               titles/description/tags/chapters/scoring/templates
    subtitles.ts         SRT parse/build, presets, project <-> cue mapping
    thumbnail.ts         thumbnail drawing + pixel-level checks
    shorts.ts            9:16 derivation from a source range
  store/studio.ts        Zustand store: projects, command dispatch, autosave,
                         selection, settings, branding, notices
  app/                   React UI (shell, pages, editor components)
tests/                   Vitest suites (time, ops, history, serialize, seo,
                         subtitles, effects)
```

Design decisions that matter:

- **One render path.** `renderProjectFrame` is called by the preview, by the
  MP4 exporter and by the WebM exporter. A graded preview and a graded export
  cannot drift apart.
- **Integer ticks.** Every position is ticks at 90 000/s (the MPEG timescale).
  Fractional rates 23.976/29.97/59.94 round-trip exactly, and accumulating
  10 000 frame steps does not drift past a millisecond (tested).
- **Non-destructive.** Source bytes are written once to the blob store and only
  ever read. Trims store an in-point; splits create a second clip with its own
  in-point; nothing rewrites a recording.
- **Commands, not mutations from the UI.** Every edit goes through
  `apply(label, draft => …)`: clone, mutate, commit to history, autosave.
- **Preview tolerance, export exactness.** Preview seeks a media element only
  when it drifts past 0.24 s while playing (or a frame when paused). Export
  seeks every active video clip to the exact source instant and awaits
  `seeked` before compositing that frame.

## Storage

- **OPFS** (`assets/`) holds original media bytes, thumbnails and exports, with
  an IndexedDB blob fallback when OPFS is unavailable.
- **IndexedDB** (`noroi-studio`) holds projects, settings, branding profiles
  and a recovery snapshot per project.
- Autosave writes the project and its recovery snapshot on a debounce (default
  2 s), and `beforeunload` warns while changes are unsaved.
- Storage is never assumed permanent: Settings asks for persistence and reports
  quota, and the app warns that clearing site data deletes projects and media.

## Export pipeline

1. `mixProjectAudio` renders every audible clip with an OfflineAudioContext,
   including track gain, clip gain, fades, speed, reverse, high-pass,
   compressor and the sample-side noise gate.
2. For each frame: seek active video elements, call `renderProjectFrame`,
   wrap the canvas in a `VideoFrame`, encode H.264 (`avc1.640028`).
3. AAC chunks are encoded from the mixed buffer (planar float, 1024-frame
   blocks) and muxed with `mp4-muxer`.
4. Before success is reported, the produced blob is reopened as a `<video>`
   and must report metadata; the duration is compared with the expected
   duration and any mismatch is surfaced as a warning.

Without WebCodecs the exporter falls back to real-time `MediaRecorder` over a
canvas capture stream, producing WebM, and says so in the UI.

## Testing

```sh
bun test
```

Unit coverage focuses on the parts where a wrong answer is silent: tick/frame
conversion at fractional rates, split/trim invariants (including the
source-bounded head extension and the one-frame minimum), ripple deletion,
freeze-frame rippling, move compatibility, keyframe interpolation, command
history, schema migration (including refusing future versions and repairing a
zero-duration clip), SRT round-trips, chapter validation and SEO scoring bounds.

Not automated: the browser-only paths (decode, compositor, WebCodecs encode,
OPFS). Those were exercised by hand in Chromium; see the limits below.

## Known limits

- **Verified on Chromium only.** Firefox's WebCodecs H.264 and Safari's
  MediaRecorder support are untested here.
- **Export is not real-time.** Frame-accurate seeking costs roughly 10–40 ms per
  frame on a 1080p H.264 source with this machine; a 10-minute clip is a long
  export.
- **Audio from video files** is only in the mix if `decodeAudioData` accepts the
  container. When it does not, the picture exports and the missing sound is
  reported, never hidden.
- **MKV** and unusual codecs depend entirely on the browser's decoder; an
  unsupported file is marked `unsupported` at import.
- **Frame rate is estimated** from `requestVideoFrameCallback`; without it the
  sequence rate is used and the asset carries a warning.
- **Effects are canvas 2D.** No WebGPU or worker offload, so a heavy effect
  stack slows the preview.
- **Curves, colour wheels, LUT (.cube), sharpening, distortion, motion blur,
  proxy transcoding, FFmpeg.wasm, local ML models and YouTube upload are not
  implemented.** They are named as planned in the relevant workspace rather than
  wired to placeholder controls.
- **Autosave is per change**, not scheduled; a very fast slider drag writes a
  few times per second.

## Roadmap (not built)

1. Speaker diarisation and transcription with Whisper via Transformers.js,
   lazily downloaded with a real model manager (sizes, cache, delete).
2. Proxy generation through a WebCodecs transcode worker, so large 4K sources
   can be edited cheaply and swapped for originals at export.
3. A curve/LUT pipeline: 3D LUT parsing, per-channel curves, colour wheels in
   the compositor before overlays.
4. YouTube Data API upload behind an explicit OAuth consent, keeping the local
   metadata as the source of truth.
5. Playwright end-to-end coverage of import → edit → export with a fixture clip,
   plus FFprobe validation of the produced file.

## Keyboard

`Space` play/pause · `←/→` frame · `Shift+←/→` second · `Home/End` ·
`S` split · `Del` delete · `Shift+Del` ripple delete · `Ctrl/Cmd+D` duplicate ·
`Ctrl/Cmd+Z` undo · `Ctrl/Cmd+Shift+Z` redo · `M` chapter marker · `+/-` zoom ·
`Ctrl/Cmd+S` save.
