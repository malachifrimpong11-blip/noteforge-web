# NoteForge Web

An iPad-first, offline note-taking PWA: stylus handwriting on HTML5 Canvas, synced audio
recording, PDF annotation, and local IndexedDB storage. Built with TypeScript, React and Vite.

## Getting started

Requires a current Node.js (22 or newer; developed on Node 26).

```bash
npm install
npm run dev        # http://localhost:5173 (also printed: a Network URL for other devices)
npm test           # unit + UI tests (Vitest)
npm run build      # typecheck (app, tooling, service worker) + production build in dist/
```

| Command                 | What it does                                                       |
| ----------------------- | ------------------------------------------------------------------ |
| `npm run dev`           | Dev server, exposed on the LAN (`--host`)                          |
| `npm run dev:https`     | Same over HTTPS with a self-signed certificate (mic on iPad)       |
| `npm run build`         | Typecheck everything, then build into `dist/`                      |
| `npm run preview`       | Serve the production build (service worker active on localhost)   |
| `npm run preview:https` | Production build over self-signed HTTPS, for trying it on an iPad  |
| `npm run deploy`        | Build for GitHub Pages and publish to the `gh-pages` branch        |
| `npm run typecheck`     | `tsc` for the app, the Vite tooling and the service worker         |
| `npm test`              | Vitest (IndexedDB via `fake-indexeddb`, UI via Testing Library)    |

## Using it on an iPad

**Quick try on your Wi-Fi.** On the Mac run `npm run dev:https`, then open the printed
`https://<mac-ip>:5173` Network address in Safari on the iPad (same network). Safari warns
about the self-signed certificate: tap *Show Details → visit this website*. Everything works,
including the microphone. Plain `npm run dev` also works for drawing, but not for recording,
because the mic requires HTTPS.

**Install it.** In Safari: Share › *Add to Home Screen*. It opens full screen like an app,
and iPadOS treats its storage as persistent (a Safari tab's site data can be cleared after
about 7 days without use; the sidebar shows a reminder when storage isn't persistent).

**Standalone on the iPad (no Mac needed).** Safari only installs the offline app from a
trusted HTTPS address, so publish the built app once. With GitHub Pages:

```bash
npm run deploy     # builds for /<repo>/ and pushes dist/ to the gh-pages branch
```

Then on GitHub: *Settings › Pages › Build and deployment › Deploy from a branch ›
`gh-pages` / `(root)` › Save*. The app is served at `https://<user>.github.io/<repo>/`.
Run `npm run deploy` again whenever you want to publish an update.

Any other static HTTPS host works too: `NOTEFORGE_BASE=/ npm run build` and upload
`dist/` (no server config needed, thanks to hash routing).

Open that URL on the iPad, add it to the Home Screen, and it works offline: the app shell,
all code, pdf.js fonts and decoders are precached, and your notes live in IndexedDB on the
device. New versions download in the background and show a *Reload* banner; nothing
updates mid-note.

## Backing up your notes

Notes live on the device, so back them up to a file you keep somewhere else:

- **Back up** (sidebar › Backup) saves the whole library (notebooks, ink, uploaded PDFs
  and photos, recordings, folders and tags) as one `NoteForge backup <date>.noteforge`
  file. On iPad, **Save to Files…** opens the share sheet: pick iCloud Drive, Google Drive,
  Dropbox, AirDrop… Elsewhere it downloads.
- **Restore…** opens a backup file and shows what's in it. *Add to my library* keeps
  what's on the device and brings back everything in the backup (shared notes reset to the
  backup's version); *Replace library* (after a confirmation) makes the device match the
  backup exactly. Use it to move your notes to a new iPad.
- The sidebar shows when you last backed up and turns orange after 7 days without one.
- **Big libraries are saved in parts** of about 100 MB (`… (part 2 of 3).noteforge`), each
  built only when you tap it, so memory use stays small however much you've recorded. A
  notebook is never split across parts, and every part restores on its own; choose all
  the parts together in Restore (missing parts are flagged, and can be added later).
- The file is a zip: `manifest.json`, `library.json`, `ink.f32` (all pen points, packed
  float32, so ink is restored exactly), and the original audio, PDF and image files.
  Bad, damaged, mixed-up or newer-version files are refused with a clear message, never
  half-restored. Version-1 backups (before parts) still restore.

## Layout

```
src/
  app/                App root, hash router, storage context, toasts, PWA hooks
  models/             Domain types, ids, paper sizes, defaults, stroke codec (no I/O)
  storage/            Dexie schema + one repository per entity, typed errors
  ui/                 Icons, modal, dialogs, action menu, long-press hook
  features/library/   Sidebar, grid/list, folders, tags, recents, search, PDF import
  features/document/  Editor screen: toolbars, page strip, selection bar, export menu
  features/canvas/    Ink engine (framework-free): camera, renderer, tools, undo
  features/audio/     Recorder, player, stroke/audio sync, recording + playback bars
  features/pdf/       pdf.js import + page bitmaps, pdf-lib export, PNG export
  features/files/     Upload preparation (type detection, image decoding), image cache
  features/backup/    .noteforge backup file format, Back up / Restore UI, reminder
  sw/                 Service worker and its (tested) routing/precache logic
  test/               Vitest setup and fixtures
  styles/             Global CSS (iPad tap targets, safe areas)
tools/                Vite plugins: pdf.js data files, service worker build + precache list
public/               Web app manifest, SVG and PNG icons (incl. Apple touch icon)
```

## iPad details

- Apple Pencil draws; fingers scroll/zoom by default (*Pen only*). Palms are ignored while
  the Pencil is down. Two-finger tap = undo, three-finger tap = redo.
- Long-press a notebook or folder (or right-click with a trackpad) for its actions menu.
- Inputs use 16px+ text so Safari doesn't zoom on focus; tap targets are at least 44px;
  layouts adapt to portrait, landscape and Split View (sidebar becomes an overlay below 900px).
- Recordings are backed up to IndexedDB every second while recording. If Safari is killed
  or the iPad restarts mid-lecture, the recording is rebuilt on the next launch and its
  ink links up again.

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
  the browser default. It asks for a mono microphone and a speech-quality 48 kbps
  (about 20 MB per recorded hour, half the usual default); measured at 52 kbps for mono
  AAC and 48 kbps for Opus in Chromium. Browsers may ignore the bitrate for stereo input. An `AnalyserNode` on the mic drives the live level meter. Pause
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

## Your files

- **Upload** (Library › Upload, or drag files onto the library from the Files app or
  Finder): PDFs and images (JPEG, PNG, HEIC, WebP, GIF, AVIF), several at once. Each
  becomes a document you can write on; they're all listed under **Files** in the sidebar,
  wherever they're filed. A single upload opens straight away.
- **Take notes on them:** write, highlight and erase right on the file; add lined note
  pages between file pages (**+ › Note page after this one**, or the page strip menu); and
  record audio while you annotate, exactly as in a notebook.
- **Add files to a notebook:** **+ › PDF or image after this page…** inserts a file's pages
  into any notebook (handouts, slides, a photo of the board).
- **Download original** (document menu or Export menu) gives back the file you uploaded.
- Images become pages with their longer side as long as A4, so pen widths feel the same
  everywhere; they're decoded once (EXIF rotation applied, max 4096 px) and cached.
- Unsupported files get a specific hint (e.g. Word/PowerPoint/Keynote: export as PDF first).

## PDF notes

- **Import:** checks the `%PDF-` header and a 200 MB limit, reads page sizes with pdf.js,
  then stores the original bytes once and creates one page per PDF page, sized in the
  PDF's own points (rotation applied). Password-protected and damaged files are rejected
  with a clear message.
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
| `images`     | `id`      | Uploaded image metadata (name, type, pixel size); bytes in `imageData` (schema v3) |
| `settings`   | `key`     | Pen-only mode, tool presets, library view                            |
| `audioChunks`| `++id`    | One-second backup pieces of an in-progress recording (schema v2)     |

**Audio sync.** Each point's `t` is ms since its stroke began. A stroke written while
recording carries `audio: { clipId, offsetMs }`, where `offsetMs` is the clip position at which
the stroke began. So a point plays at `offsetMs + t`. The recorder allocates the clip id when
recording starts, so strokes can be stamped before the audio is saved.

## Known limitations

- Notes stay on the device (IndexedDB). There is no automatic sync; use Back up regularly.
  Clearing Safari website data or deleting the Home Screen app deletes them.
- Each backup part (~100 MB) is built in memory, so backing up needs that much free
  memory at a time, not the whole library's size.
- Undo history lasts for one editing session (it isn't saved).
- Typed text, shapes, images and stickers aren't supported; this is an ink-first app.
- PDF forms, links and annotations made in other apps are shown (flattened by pdf.js)
  but not editable. Password-protected PDFs can't be imported.
- Very large documents keep all of their ink in memory while open (fine for hundreds of
  pages of handwriting; not tuned for tens of thousands of strokes per page).
