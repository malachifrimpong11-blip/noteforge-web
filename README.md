# NoteForge Web

An iPad-first, offline note-taking PWA: stylus handwriting on HTML5 Canvas, synced audio
recording, PDF annotation, and local IndexedDB storage. Built with TypeScript, React and Vite.

## Scripts

| Command             | What it does                                       |
| ------------------- | -------------------------------------------------- |
| `npm run dev`       | Dev server, exposed on the LAN (`--host`)          |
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
  test/         Vitest setup and fixtures
  styles/       Global CSS (iPad tap targets, safe areas)
  -- planned --
  features/audio/     MediaRecorder capture, Web Audio playback, sync    (step 4)
  features/pdf/       pdfjs-dist render, ink overlay, pdf-lib export     (step 5)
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

Microphone access, service workers and `crypto.randomUUID` all need a secure context. Plain
`http://<lan-ip>` from an iPad is not one, so step 6 adds an HTTPS dev setup. `newId()` already
falls back to `getRandomValues` so ids work either way.
