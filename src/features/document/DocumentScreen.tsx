import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSettings, useStorage } from '../../app/StorageContext';
import { useToast } from '../../app/toasts';
import type { AppSettings, Id, NoteDocument, Page, Stroke } from '../../models/types';
import { ActionMenu } from '../../ui/ActionMenu';
import { ConfirmDialog } from '../../ui/dialogs';
import { Icon } from '../../ui/Icon';
import { PlaybackBar, RecordingBar } from '../audio/AudioBars';
import { audioStrokeAt } from '../audio/sync';
import { useAudioSession } from '../audio/useAudioSession';
import { safeFileName } from '../pdf/download';
import { SaveFileDialog, type SaveJob } from '../../ui/SaveFileDialog';
import { renderPagePng } from '../pdf/exportPng';
import { PdfPageRenderer } from '../pdf/PdfPageRenderer';
import { combineProviders, ImageCache } from '../files/ImageCache';
import { prepareFile, UPLOAD_ACCEPT } from '../files/prepareFile';
import type { Point } from '../canvas/camera';
import type { PageChange } from '../canvas/history';
import { InkEngine, type EngineState, type EraserMode, type ToolKind } from '../canvas/InkEngine';
import { EditorToolBar, EditorTopBar } from './EditorToolbar';
import { PageStrip } from './PageStrip';
import { SelectionBar } from './SelectionBar';
import { isInkTool, TOOL_KEYS } from './tools';
import './document.css';

interface DocumentScreenProps {
  id: Id;
  onBack: (doc: NoteDocument | null) => void;
}

export function DocumentScreen({ id, onBack }: DocumentScreenProps) {
  const storage = useStorage();
  // `null` = loaded but missing; `undefined` = still loading.
  const doc = useLiveQuery(async () => (await storage.db.documents.get(id)) ?? null, [storage, id]);
  const pages = useLiveQuery(() => storage.pages.listForDocument(id).catch(() => [] as Page[]), [storage, id]);
  const [settings] = useSettings();

  useEffect(() => {
    void storage.documents.markOpened(id).catch(() => undefined);
  }, [storage, id]);

  if (doc === undefined || settings === undefined) return null;
  if (doc === null) {
    return (
      <div className="doc-screen">
        <header className="toolbar">
          <button type="button" className="icon-btn" aria-label="Back to library" onClick={() => onBack(null)}>
            <Icon name="back" />
          </button>
          <div className="toolbar__title">
            <h1>Not found</h1>
          </div>
        </header>
        <div className="doc-screen__placeholder">
          <p>This notebook no longer exists.</p>
          <button type="button" className="btn" onClick={() => onBack(null)}>
            Back to library
          </button>
        </div>
      </div>
    );
  }
  return <Editor doc={doc} pages={pages} settings={settings} onBack={() => onBack(doc)} />;
}

interface EditorProps {
  doc: NoteDocument;
  pages: Page[] | undefined;
  settings: AppSettings;
  onBack: () => void;
}

function Editor({ doc, pages, settings, onBack }: EditorProps) {
  const storage = useStorage();
  const { run, show } = useToast();
  const [, updateSettings] = useSettings();

  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<InkEngine | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingPage = useRef<Id | null>(null);
  const inkTapRef = useRef<(pageId: Id, point: Point, radius: number) => void>(() => undefined);
  const penDetectedRef = useRef<() => void>(() => undefined);

  const [engineState, setEngineState] = useState<EngineState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tool, setTool] = useState<ToolKind>('pen');
  const [eraserMode, setEraserMode] = useState<EraserMode>('stroke');
  const [eraserSize, setEraserSize] = useState(12);
  const [pagesOpen, setPagesOpen] = useState(() => window.innerWidth >= 1000);
  const [versions, setVersions] = useState<Map<Id, number>>(new Map());
  const [deleting, setDeleting] = useState<Page | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [exportAnchor, setExportAnchor] = useState<HTMLElement | null>(null);
  const [backgroundVersion, setBackgroundVersion] = useState(0);
  const [backgroundProvider, setBackgroundProvider] = useState<PdfPageRenderer['provider'] | undefined>(undefined);
  const pdfRendererRef = useRef<PdfPageRenderer | null>(null);

  // ---- engine lifecycle -------------------------------------------------------

  const persist = useCallback(
    (c: PageChange) => {
      saveQueue.current = saveQueue.current
        .then(() => storage.strokes.apply(c.change))
        .catch((e: unknown) => show(`Couldn’t save your ink: ${e instanceof Error ? e.message : String(e)}`, 'error'));
      setVersions((v) => new Map(v).set(c.pageId, (v.get(c.pageId) ?? 0) + 1));
    },
    [storage, show],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const engine = new InkEngine(host, {
      documentId: doc.id,
      onState: setEngineState,
      onCommit: persist,
      onInkTap: (pageId, point, radius) => inkTapRef.current(pageId, point, radius),
      onPenDetected: () => penDetectedRef.current(),
    });
    engineRef.current = engine;
    // Handy for debugging in the console and for scripted browser checks.
    if (import.meta.env.DEV) (window as unknown as { __inkEngine?: InkEngine }).__inkEngine = engine;
    let cancelled = false;
    void storage.strokes
      .listForDocument(doc.id)
      .then((strokes) => {
        if (cancelled) return;
        const byPage = new Map<Id, Stroke[]>();
        for (const s of strokes) byPage.set(s.pageId, [...(byPage.get(s.pageId) ?? []), s]);
        for (const pageId of doc.pageIds) engine.setPageStrokes(pageId, byPage.get(pageId) ?? []);
        setLoaded(true);
      })
      .catch((e: unknown) => show(`Couldn’t load ink: ${e instanceof Error ? e.message : String(e)}`, 'error'));
    return () => {
      cancelled = true;
      engine.destroy();
      engineRef.current = null;
      setLoaded(false);
    };
    // The engine lives for the whole editing session of this document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, storage]);

  // Mirror the page list into the engine; load ink for pages it hasn't seen (new or duplicated).
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !loaded || !pages) return;
    for (const page of pages) {
      if (engine.hasStrokesFor(page.id)) continue;
      engine.setPageStrokes(page.id, []);
      void storage.strokes.listForPage(page.id).then((s) => {
        if (s.length) engine.setPageStrokes(page.id, s);
        setVersions((v) => new Map(v).set(page.id, (v.get(page.id) ?? 0) + 1));
      });
    }
    engine.setPages(pages);
    const target = pendingPage.current;
    const index = target ? pages.findIndex((p) => p.id === target) : -1;
    if (index >= 0) {
      pendingPage.current = null;
      engine.goToPage(index);
    }
  }, [pages, loaded, storage]);

  useEffect(() => {
    engineRef.current?.setLayoutMode(doc.layout);
  }, [doc.layout, loaded]);

  useEffect(() => {
    engineRef.current?.setPenOnly(settings.penOnly);
  }, [settings.penOnly, loaded]);

  // ---- audio ------------------------------------------------------------------

  const pageList = pages ?? [];
  const currentIndex = engineState?.pageIndex ?? 0;
  const currentPageIdRef = useRef<Id | null>(null);
  currentPageIdRef.current = pageList[currentIndex]?.id ?? null;
  const inkVersion = useMemo(() => [...versions.values()].reduce((a, b) => a + b, loaded ? 1 : 0), [versions, loaded]);
  const getEngine = useCallback(() => engineRef.current, []);
  const getCurrentPageId = useCallback(() => currentPageIdRef.current, []);
  const pageIds = useMemo(() => pageList.map((p) => p.id), [pageList]);

  const audio = useAudioSession({ documentId: doc.id, getEngine, getCurrentPageId, inkVersion, pageIds });

  // ---- file backgrounds (PDF pages, uploaded images) -------------------------

  const hasPdfPages = pageList.some((p) => p.background.kind === 'pdf');
  const hasImagePages = pageList.some((p) => p.background.kind === 'image');
  const imageCacheRef = useRef<ImageCache | null>(null);
  useEffect(() => {
    if (!loaded || (!hasPdfPages && !hasImagePages)) return;
    const onUpdate = () => {
      engineRef.current?.redraw();
      setBackgroundVersion((v) => v + 1);
    };
    const onError = (message: string) => show(message, 'error');
    const pdf = hasPdfPages ? new PdfPageRenderer((id) => storage.pdfs.getData(id), onUpdate, onError) : null;
    const images = hasImagePages ? new ImageCache((id) => storage.files.getImageBlob(id), onUpdate, onError) : null;
    pdfRendererRef.current = pdf;
    imageCacheRef.current = images;
    const provider = combineProviders(pdf?.provider, images?.provider);
    engineRef.current?.setBackgroundProvider(provider);
    setBackgroundProvider(() => provider);
    return () => {
      engineRef.current?.setBackgroundProvider(undefined);
      setBackgroundProvider(undefined);
      pdfRendererRef.current = null;
      imageCacheRef.current = null;
      pdf?.dispose();
      images?.dispose();
    };
  }, [hasPdfPages, hasImagePages, loaded, storage, show]);

  // ---- adding files and note pages ------------------------------------------------

  const fileInput = useRef<HTMLInputElement>(null);
  const insertAfterRef = useRef<Id | undefined>(undefined);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [originals, setOriginals] = useState<{ id: Id; kind: 'pdf' | 'image'; fileName: string }[]>([]);

  const chooseFilesToInsert = (afterPageId?: Id) => {
    insertAfterRef.current = afterPageId;
    fileInput.current?.click();
  };

  const insertFiles = (files: File[]) =>
    void run(async () => {
      let after = insertAfterRef.current;
      let firstNew: Id | null = null;
      let added = 0;
      for (const file of files) {
        try {
          const prepared = await prepareFile(file);
          const pages = await storage.files.insertPages(doc.id, prepared, after);
          firstNew ??= pages[0]?.id ?? null;
          after = pages[pages.length - 1]?.id ?? after;
          added += pages.length;
        } catch (e) {
          show(e instanceof Error ? e.message : String(e), 'error');
        }
      }
      if (firstNew) pendingPage.current = firstNew;
      if (added) show(added === 1 ? 'Added 1 page' : `Added ${added} pages`);
    });

  // ---- export -----------------------------------------------------------------

  // Each export builds a File, then the Save dialog hands it to the iPad share sheet.
  const [saveJob, setSaveJob] = useState<SaveJob | null>(null);

  const exportPdf = () =>
    setSaveJob({
      title: 'Export as PDF',
      prepare: async () => {
        const engine = engineRef.current;
        if (!engine) throw new Error('The notebook isn’t ready yet.');
        const { exportDocumentPdf } = await import('../pdf/exportPdf');
        const bytes = await exportDocumentPdf({
          title: doc.title,
          pages: pageList,
          strokesByPage: new Map(pageList.map((p) => [p.id, engine.getStrokes(p.id)])),
          loadPdf: (pdfId) => storage.pdfs.getData(pdfId),
          rasterize: async (page, scale) => {
            const renderer = pdfRendererRef.current;
            if (!renderer) throw new Error('PDF renderer not ready');
            return canvasToBytes(await renderer.renderPage(page, scale), 'png');
          },
          loadImage: async (imageId) => {
            const cache = imageCacheRef.current;
            if (!cache) throw new Error('Images not ready');
            const asset = await storage.files.getImage(imageId);
            // Keep PNG/GIF as PNG (sharp edges, transparency); photos as JPEG to keep files small.
            const format = /png|gif|bmp/.test(asset.mimeType) ? 'png' : 'jpg';
            return { bytes: await canvasToBytes(await cache.get(imageId), format), format };
          },
        });
        return new File([new Uint8Array(bytes)], safeFileName(doc.title, 'pdf'), { type: 'application/pdf' });
      },
    });

  const exportPagePng = () => {
    const page = pageList[currentIndex];
    const pageNumber = currentIndex + 1;
    setSaveJob({
      title: `Export page ${pageNumber} as PNG`,
      prepare: async () => {
        const engine = engineRef.current;
        if (!engine || !page) throw new Error('The page isn’t ready yet.');
        const scale = 3;
        let background: HTMLCanvasElement | null = null;
        if (page.background.kind === 'pdf' && pdfRendererRef.current) background = await pdfRendererRef.current.renderPage(page, scale);
        if (page.background.kind === 'image' && imageCacheRef.current) background = await imageCacheRef.current.get(page.background.imageId);
        const blob = await renderPagePng(page, engine.getStrokes(page.id), scale, background);
        return new File([blob], safeFileName(`${doc.title} - page ${pageNumber}`, 'png'), { type: 'image/png' });
      },
    });
  };

  const openExportMenu = (anchor: HTMLElement) => {
    setExportAnchor(anchor);
    void storage.files.listForDocument(doc.id).then(setOriginals);
  };

  const downloadOriginal = (file: { id: Id; kind: 'pdf' | 'image'; fileName: string }) =>
    setSaveJob({
      title: 'Original file',
      prepare: async () => {
        const original = await storage.files.getOriginal(file.kind, file.id);
        return new File([original.blob], original.fileName, { type: original.blob.type });
      },
    });

  // Ink-to-audio: with "Tap ink to jump" on, tapping linked ink plays from when it was written.
  inkTapRef.current = (pageId, point, radius) => {
    const stroke = audioStrokeAt(engineRef.current?.getStrokes(pageId) ?? [], point, radius);
    if (stroke) audio.playFromStrokes([stroke]);
  };

  const seeking = audio.panelOpen && audio.tapToSeek && audio.clips.length > 0;
  const effectiveTool: ToolKind = seeking ? 'seek' : tool;
  const chooseTool = (t: ToolKind) => {
    setTool(t);
    audio.setTapToSeek(false);
  };

  const preset = isInkTool(tool) ? settings.toolPresets[tool] : null;
  useEffect(() => {
    engineRef.current?.setTool({
      tool: effectiveTool,
      color: preset?.color ?? '#1f2430',
      width: preset?.width ?? 2,
      eraserMode,
      eraserSize,
    });
  }, [effectiveTool, preset?.color, preset?.width, eraserMode, eraserSize, loaded]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(() => setStageSize({ width: stage.clientWidth, height: stage.clientHeight }));
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  // ---- keyboard shortcuts -----------------------------------------------------

  const chooseToolRef = useRef(chooseTool);
  chooseToolRef.current = chooseTool;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const engine = engineRef.current;
      if (!engine) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) engine.redo();
        else engine.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        engine.redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        engine.deleteSelection();
      } else if (e.key === 'Escape') {
        engine.clearSelection();
      } else if (!mod && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
        engine.goToPage((engineState?.pageIndex ?? 0) + 1);
      } else if (!mod && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
        engine.goToPage((engineState?.pageIndex ?? 0) - 1);
      } else if (!mod && !e.altKey && TOOL_KEYS[e.key]) {
        chooseToolRef.current(TOOL_KEYS[e.key]!);
      } else if (!mod && e.key === ' ' && audio.panelOpen) {
        e.preventDefault();
        audio.togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engineState?.pageIndex, audio]);

  // First Apple Pencil touch: unless the user chose a mode, switch to pen-only so a
  // resting palm or finger can't draw, and say so.
  penDetectedRef.current = () => {
    if (settings.penOnlyChosen || settings.penOnly) return;
    void updateSettings({ penOnly: true, penOnlyChosen: true });
    show('Apple Pencil detected: fingers now scroll and zoom. Tap ✋ to draw with fingers too.');
  };

  // ---- tool settings ----------------------------------------------------------

  const updatePreset = (patch: { color?: string; width?: number }) => {
    if (!isInkTool(tool)) return;
    const current = settings.toolPresets[tool];
    void updateSettings({ toolPresets: { ...settings.toolPresets, [tool]: { ...current, ...patch } } });
  };

  // ---- page actions -----------------------------------------------------------

  const getStrokes = useCallback((pageId: Id) => engineRef.current?.getStrokes(pageId) ?? [], []);

  const addPage = (afterPageId?: Id) =>
    void run(async () => {
      pendingPage.current = (await storage.pages.add(doc.id, afterPageId ? { afterPageId } : {})).id;
    });
  const duplicatePage = (pageId: Id) =>
    void run(async () => {
      pendingPage.current = (await storage.pages.duplicate(pageId)).id;
    });

  const selectionHasAudio = (() => {
    const sel = engineState?.selection;
    if (!sel) return false;
    const ids = new Set(sel.ids);
    return (engineRef.current?.getStrokes(sel.pageId) ?? []).some((st) => ids.has(st.id) && st.audio);
  })();

  return (
    <div className="editor">
      <EditorTopBar
        title={doc.title}
        engine={engineState}
        layout={doc.layout}
        penOnly={settings.penOnly}
        pagesOpen={pagesOpen}
        onBack={onBack}
        onUndo={() => engineRef.current?.undo()}
        onRedo={() => engineRef.current?.redo()}
        onToggleLayout={() =>
          void run(() => storage.documents.update(doc.id, { layout: doc.layout === 'paged' ? 'continuous' : 'paged' }))
        }
        onTogglePenOnly={() => {
          void updateSettings({ penOnly: !settings.penOnly, penOnlyChosen: true });
          show(settings.penOnly ? 'Finger drawing on: two fingers to scroll and zoom' : 'Pen only: fingers scroll and zoom');
        }}
        onZoom={(f) => engineRef.current?.zoomBy(f)}
        onFit={() => engineRef.current?.fit()}
        onTogglePages={() => setPagesOpen((o) => !o)}
        recordStatus={audio.recordStatus}
        clipCount={audio.clips.length}
        recordingsOpen={audio.panelOpen}
        onRecord={audio.startRecording}
        onToggleRecordings={() => audio.setPanelOpen(!audio.panelOpen)}
        onExport={openExportMenu}
        onAdd={setAddAnchor}
      />
      <EditorToolBar
        tool={tool}
        settings={settings}
        eraserMode={eraserMode}
        eraserSize={eraserSize}
        onTool={chooseTool}
        seeking={seeking}
        onColor={(color) => updatePreset({ color })}
        onWidth={(width) => updatePreset({ width })}
        onEraserMode={setEraserMode}
        onEraserSize={setEraserSize}
      />
      {audio.recordStatus !== 'idle' && <RecordingBar audio={audio} />}
      <div className="editor__body">
        {pagesOpen && (
          <PageStrip
            pages={pageList}
            currentIndex={currentIndex}
            versions={versions}
            getStrokes={getStrokes}
            background={backgroundProvider}
            backgroundVersion={backgroundVersion}
            onSelect={(i) => engineRef.current?.goToPage(i)}
            onAdd={addPage}
            onInsertFile={chooseFilesToInsert}
            onDuplicate={duplicatePage}
            onDelete={setDeleting}
            onMove={(pageId, to) => void run(() => storage.pages.move(doc.id, pageId, to))}
            onTemplate={(pageId, t) => void run(() => storage.pages.setTemplate(pageId, t))}
          />
        )}
        <div className="editor__stage" ref={stageRef}>
          {/* The engine owns this element: canvases, touch-action:none, pointer handling. */}
          <div className="editor__canvas" ref={hostRef} data-tool={effectiveTool} aria-label="Page canvas" role="img" />
          {engineState?.selection && (
            <SelectionBar
              selection={engineState.selection}
              colors={settings.colorPresets}
              hostSize={stageSize}
              onRecolor={(c) => engineRef.current?.recolorSelection(c)}
              onDelete={() => engineRef.current?.deleteSelection()}
              onDone={() => engineRef.current?.clearSelection()}
              onPlay={
                selectionHasAudio
                  ? () => {
                      const sel = engineState.selection;
                      if (!sel) return;
                      const ids = new Set(sel.ids);
                      audio.playFromStrokes((engineRef.current?.getStrokes(sel.pageId) ?? []).filter((st) => ids.has(st.id)));
                    }
                  : undefined
              }
            />
          )}
          {engineState && engineState.pageCount > 0 && (
            <div className="page-pill">
              {doc.layout === 'paged' && (
                <button
                  type="button"
                  className="icon-btn icon-btn--small"
                  aria-label="Previous page"
                  disabled={currentIndex === 0}
                  onClick={() => engineRef.current?.goToPage(currentIndex - 1)}
                >
                  <Icon name="back" size={18} />
                </button>
              )}
              <span>
                {currentIndex + 1} / {engineState.pageCount}
              </span>
              {doc.layout === 'paged' &&
                (currentIndex < engineState.pageCount - 1 ? (
                  <button
                    type="button"
                    className="icon-btn icon-btn--small"
                    aria-label="Next page"
                    onClick={() => engineRef.current?.goToPage(currentIndex + 1)}
                  >
                    <Icon name="chevron" size={18} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="icon-btn icon-btn--small"
                    aria-label="Add page"
                    onClick={() => addPage()}
                  >
                    <Icon name="plus" size={18} />
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>
      {exportAnchor && (
        <ActionMenu
          anchor={exportAnchor}
          label="Export"
          onClose={() => setExportAnchor(null)}
          actions={[
            { label: 'Export as PDF', icon: 'pdf', onSelect: exportPdf },
            { label: `Export page ${currentIndex + 1} as PNG`, icon: 'export', onSelect: exportPagePng },
            ...originals.map((f) => ({
              label: `Save original: ${f.fileName}`,
              icon: 'import' as const,
              onSelect: () => downloadOriginal(f),
            })),
          ]}
        />
      )}
      {saveJob && <SaveFileDialog job={saveJob} onClose={() => setSaveJob(null)} />}
      {addAnchor && (
        <ActionMenu
          anchor={addAnchor}
          label="Add"
          onClose={() => setAddAnchor(null)}
          actions={[
            {
              label: 'Note page after this one',
              icon: 'notebook',
              onSelect: () => addPage(pageList[currentIndex]?.id),
            },
            {
              label: 'PDF or image after this page…',
              icon: 'import',
              onSelect: () => chooseFilesToInsert(pageList[currentIndex]?.id),
            },
          ]}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept={UPLOAD_ACCEPT}
        multiple
        hidden
        aria-label="Files to add to this notebook"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) insertFiles(files);
        }}
      />
      {audio.panelOpen && <PlaybackBar audio={audio} onClose={() => audio.setPanelOpen(false)} />}
      {deleting && (
        <ConfirmDialog
          title="Delete page?"
          message={`Page ${pageList.findIndex((p) => p.id === deleting.id) + 1} and its ink will be permanently deleted.`}
          confirmLabel="Delete page"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const page = deleting;
            setDeleting(null);
            void run(() => storage.pages.delete(page.id), 'Page deleted');
          }}
        />
      )}
    </div>
  );
}

function canvasToBytes(canvas: HTMLCanvasElement, format: 'png' | 'jpg'): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? void b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject) : reject(new Error('Image encoding failed'))),
      format === 'png' ? 'image/png' : 'image/jpeg',
      0.92,
    ),
  );
}
