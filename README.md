# NoteForge Web

An iPad-first, offline note-taking PWA: stylus handwriting on HTML5 Canvas, synced audio
recording, PDF annotation, and local IndexedDB storage. Built with TypeScript, React and Vite.

## Scripts

| Command             | What it does                                       |
| ------------------- | -------------------------------------------------- |
| `npm run dev`       | Dev server, exposed on the LAN (`--host`)          |
| `npm run dev:https` | Same over HTTPS (self-signed), needed for the mic on an iPad |
| `npm run build`     | Typecheck, then production build into `dist/`      |
| `npm run preview`   | Serve the production build                         |
| `npm run typecheck` | `tsc --noEmit` only                                |
| `npm test`          | Vitest unit tests (IndexedDB via `fake-indexeddb`) |

## Layout

```
src/
  app/          App root, hash router, storage context, toasts
  models/       Domain types, ids, paper sizes, defaults, stroke codec (no I/O)
  storage/      Dexie schema + one repository per entity, typed errors
  ui/           Shared UI: icons, modal, prompt/confirm dialogs, action menu
  features/library/   Sidebar, grid/list, folders, tags, recents, search
  features/document/  Editor screen: toolbars, page strip, selection bar
  features/canvas/    Ink engine (framework-free): camera, renderer, tools, undo
  features/audio/     Recorder, player, stroke/audio sync, recording + playback bars
  features/pdf/       pdf.js import + page bitmaps, pdf-lib export, PNG export
tools/          Vite plugin serving pdf.js fonts/CMaps/WASM (dev) and copying them (build)
  test/         Vitest setup and fixtures
  styles/       Global CSS (iPad tap targets, safe areas)
  -- planned --
public/         manifest.webmanifest, icons (service worker lands in step 6)
```

## Ink engine

`InkEngine` owns two stacked canvases inside an element with `touch-action: none`:
a base layer (paper, highlighter layer, committed ink) and a live layer (the stroke
being drawn, lasso, selection, eraser cursor). It redraws only when something changes.

- **Input:** Apple Pencil (`pointerType: "pen"`) always draws. In *Pen only* mode one
  finger pans and two fingers pinch-zoom; in *Finger drawing* mode one finger draws and a
  second finger turns it into navigation. Touches are ignored while the pen is down and
  for 400 ms after it lifts (palm rejection). Two-finger tap = undo, three-finger tap = redo.
  Trackpad/mouse: wheel scrolls, pinch (ctrl+wheel) zooms.
- **Pen strokes** are a union of circles and tangent hulls sized by pressure; no real
  pressure (finger, mouse) falls back to speed-based pressure.
- **Highlighters** are painted opaque into a scratch layer and composited once at ~38%,
  so overlaps don't darken and ink stays crisp on top.
- **Erasers:** whole-stroke, or partial (splits strokes and keeps point timestamps so
  audio sync survives). **Lasso** selects strokes with at least half their points inside;
  then move, recolour or delete.
- **Undo/redo** is per editing session, one entry per gesture.
- Keyboard: ⌘Z / ⇧⌘Z, Delete, Esc, ←/→ pages, P M H E L for tools.

## Audio notes

- **Recording** uses `MediaRecorder` with the first supported type of `audio/mp4` (AAC,
  Safari), `audio/webm;codecs=opus` (Chrome), `audio/ogg;codecs=opus` (Firefox), else
  the browser default. An `AnalyserNode` on the mic drives the live level meter. Pause
  and resume are supported; a pause-aware clock tracks the recorded position.
- **Stamping:** the clip id is created when recording starts. Every stroke begun while
  recording gets `audio: { clipId, offsetMs }`; its points' `t` adds the time within the
  stroke. Clips (bytes, MIME type, duration, size, page) are saved to IndexedDB on Stop,
  or automatically when you leave the notebook mid-recording.
- **Playback** goes through an `<audio>` element routed into Web Audio
  (`MediaElementSource → GainNode → AnalyserNode`), with speeds 0.75×–2× (pitch kept),
  ±15 s skips and a scrubber marked where ink was written.
- **Audio → ink:** ink not yet written at the playhead is faded (or hidden in *Replay
  ink* mode), and *Follow pages* turns to the page being written.
- **Ink → audio:** with *Tap ink to jump* on, tapping linked ink plays from 1.5 s before
  it was written; a lasso selection's bar also has a Play button.
- Errors are explained instead of failing silently: insecure origin (needs https),
  no `MediaRecorder`, permission denied (with iPad Settings path), no mic, mic busy.

## PDF notes

- **Import** (Library › Import PDF): checks the `%PDF-` header and a 200 MB limit, reads
  page sizes with pdf.js, then stores the original bytes once and creates one page per PDF
  page, sized in the PDF's own points (rotation applied). Password-protected and damaged
  files are rejected with a clear message.
- **Annotating:** pdf.js renders each page to a bitmap that's drawn under the ink. The
  bitmap's resolution follows zoom (snapped to steps, at most ~16 MP per page, ~48 MP
  cached in total, least-recently-used dropped), so text stays sharp while ink, stored
  in page points, stays locked to the page.
- **Export as PDF:** original pages are copied with pdf-lib, so text stays real and
  selectable, and ink is added as vector paths through a view→PDF transform that handles
  `/Rotate` and offset crop boxes. Highlighters go in one transparency group at 38%, so
  overlaps don't darken. Pages pdf-lib can't copy fall back to a flattened image.
  Notebook pages export with their template rules as vectors.
- **Export page as PNG** at 3× (capped to the canvas limit).
- pdf.js data files (standard fonts, CMaps, JBIG2/JPEG 2000 WASM decoders, ICC profiles)
  are served from `/pdfjs/` so scanned and CJK PDFs render correctly.

## Routing

Hash routes (`#/`, `#/folder/<id>`, `#/recents`, `#/tag/<tag>`, `#/doc/<id>`) keep the build a
static bundle that any host can serve, and give the iPad back-swipe for free.

## Data model

All ink lives in **page space**: PDF points (1/72"), origin top-left. Zoom, scroll and
device pixel ratio are applied only when drawing, so strokes stay locked to the page.

| Store        | Key       | Notes                                                                |
| ------------ | --------- | -------------------------------------------------------------------- |
| `folders`    | `id`      | `parentId` nests folders; `null` = top level                         |
| `documents`  | `id`      | `pageIds[]` is the page order; `tags` is multi-entry indexed         |
| `pages`      | `id`      | Size in points; background is a template or a PDF page              |
| `strokes`    | `id`      | Points packed as `Float32Array` `[x, y, pressure, t]`; indexed by page, document, audio clip |
| `audioClips` | `id`      | MIME type, duration, size; bytes live in `audioData`                 |
| `audioData`  | `clipId`  | `ArrayBuffer` (not Blob, to avoid WebKit IndexedDB Blob bugs)        |
| `pdfs`       | `id`      | Imported PDF metadata; bytes live in `pdfData`                       |
| `settings`   | `key`     | Pen-only mode, tool presets, library view                            |

**Audio sync.** Each point's `t` is ms since its stroke began. A stroke written while
recording carries `audio: { clipId, offsetMs }`, where `offsetMs` is the clip position at which
the stroke began. So a point plays at `offsetMs + t`. The recorder allocates the clip id when
recording starts, so strokes can be stamped before the audio is saved.

## Notes for iPad testing

Drawing works over plain `npm run dev`. Microphone access (and later the service worker)
needs a secure context, which `http://<lan-ip>` is not, so use `npm run dev:https` and open
the `https://<lan-ip>:5173` Network address on the iPad. Safari warns about the self-signed
certificate the first time: choose *Show Details → visit this website*. `newId()` falls back
to `getRandomValues` so ids work in either mode.
