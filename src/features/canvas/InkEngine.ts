import { newId } from '../../models/ids';
import type { Id, InkTool, LayoutMode, Page, Rect, Stroke, StrokeAudioLink, StrokePoint } from '../../models/types';
import type { StrokeChange } from '../../storage';
import {
  cameraForPage,
  clampCamera,
  clampIndex,
  docToScreen,
  fitCamera,
  layoutPages,
  pageIndexAtCenter,
  placementAt,
  screenToDoc,
  screenToPage,
  zoomAround,
  zoomLimits,
  type Camera,
  type DocLayout,
  type PagePlacement,
  type Point,
  type Size,
} from './camera';
import { applyChange, diffStrokes, History, inverseChange, isEmptyChange, type PageChange } from './history';
import { eraseFromStroke, strokeHitBySweep, strokesBounds, strokesInLasso, translateStroke } from './hitTest';
import { pointerRole, tapShortcut, type PointerRole } from './inputPolicy';
import { drawLiveStrokes, drawScene, reportOnce, type BackgroundProvider } from './renderer';
import { dedupePoints, smoothInput, syntheticPressure } from './strokeGeometry';

/** `seek` turns taps on ink into audio jumps (used while a recording is open). */
export type ToolKind = InkTool | 'eraser' | 'lasso' | 'seek';
export type EraserMode = 'stroke' | 'pixel';

export interface ToolState {
  tool: ToolKind;
  color: string;
  /** Stroke width in points for ink tools. */
  width: number;
  eraserMode: EraserMode;
  /** Eraser radius in screen pixels (stays the same size on screen at any zoom). */
  eraserSize: number;
}

export interface SelectionInfo {
  pageId: Id;
  ids: Id[];
  count: number;
  /** Selection bounds in host-relative CSS pixels. */
  screenRect: Rect;
}

export interface EngineState {
  pageIndex: number;
  pageCount: number;
  zoom: number;
  /** Zoom that fits the page (paged) or page width (continuous). */
  fitZoom: number;
  canUndo: boolean;
  canRedo: boolean;
  selection: SelectionInfo | null;
}

export interface EngineOptions {
  documentId: Id;
  onState: (state: EngineState) => void;
  /** Every ink edit (draw, erase, move, undo...) for persistence. */
  onCommit: (change: PageChange) => void;
  /** The first time an Apple Pencil (pointerType "pen") touches the canvas. */
  onPenDetected?: () => void;
  /** With the `seek` tool: a tap at a page point; `radius` is a finger-sized hit radius in points. */
  onInkTap?: (pageId: Id, point: Point, radius: number) => void;
}

interface PointerInfo {
  id: number;
  type: string;
  role: PointerRole;
  x: number;
  y: number;
  startX: number;
  startY: number;
}

type ActiveTool =
  | {
      kind: 'draw';
      pointerId: number;
      placement: PagePlacement;
      tool: InkTool;
      color: string;
      width: number;
      startTime: number;
      points: StrokePoint[];
      pressure: number;
      last: { x: number; y: number; time: number };
      audio: StrokeAudioLink | null;
    }
  | {
      kind: 'erase';
      pointerId: number;
      placement: PagePlacement;
      snapshot: Stroke[];
      last: Point;
    }
  | { kind: 'lasso'; pointerId: number; placement: PagePlacement; points: Point[] }
  | { kind: 'tap'; pointerId: number; placement: PagePlacement; screen: Point; page: Point; moved: boolean }
  | { kind: 'move'; pointerId: number; placement: PagePlacement; start: Point; dx: number; dy: number };

interface NavGesture {
  ids: number[];
  startCam: Camera;
  anchorDoc: Point;
  startCentroid: Point;
  startDist: number;
  totalStart: Point;
  samples: { x: number; y: number; t: number }[];
}

const DEFAULT_TOOL: ToolState = { tool: 'pen', color: '#1f2430', width: 2.2, eraserMode: 'stroke', eraserSize: 12 };

export class InkEngine {
  private readonly base: HTMLCanvasElement;
  private readonly live: HTMLCanvasElement;
  private readonly highlightLayer = document.createElement('canvas');
  private readonly resizeObserver: ResizeObserver;

  private pages: Page[] = [];
  private strokes = new Map<Id, Stroke[]>();
  private mode: LayoutMode = 'paged';
  private pageIndex = 0;
  private layout: DocLayout = { placements: [], bounds: { x: 0, y: 0, width: 0, height: 0 } };
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private view: Size = { width: 1, height: 1 };
  private dpr = 1;
  private fitted = false;

  private tool: ToolState = DEFAULT_TOOL;
  private penOnly = true;
  private audioStamp: (() => StrokeAudioLink | null) | null = null;
  private background: BackgroundProvider | undefined;
  private opacity: ((s: Stroke) => number) | undefined;

  private readonly pointers = new Map<number, PointerInfo>();
  private active: ActiveTool | null = null;
  private nav: NavGesture | null = null;
  private penDownCount = 0;
  private penSeen = false;
  private lastPenUp = -Infinity;
  private tap: { fingers: number; start: number; maxMove: number } | null = null;
  private inertia: { vx: number; vy: number; last: number } | null = null;
  private eraserCursor: Point | null = null;

  private selection: { pageId: Id; ids: Set<Id> } | null = null;
  private readonly history = new History();

  private frame = 0;
  private baseDirty = true;
  private liveDirty = true;
  private lastState = '';

  constructor(
    private readonly host: HTMLElement,
    private readonly opts: EngineOptions,
  ) {
    host.classList.add('ink-host');
    this.base = document.createElement('canvas');
    this.live = document.createElement('canvas');
    this.base.className = 'ink-canvas';
    this.live.className = 'ink-canvas ink-canvas--live';
    host.append(this.base, this.live);

    host.addEventListener('pointerdown', this.onPointerDown);
    host.addEventListener('pointermove', this.onPointerMove);
    host.addEventListener('pointerup', this.onPointerUp);
    host.addEventListener('pointercancel', this.onPointerCancel);
    host.addEventListener('lostpointercapture', this.onPointerCancel);
    host.addEventListener('wheel', this.onWheel, { passive: false });
    // Belt and braces against iOS Safari's own gestures (scroll, double-tap zoom,
    // text selection magnifier) on top of `touch-action: none`.
    host.addEventListener('touchstart', preventDefault, { passive: false });
    host.addEventListener('touchmove', preventDefault, { passive: false });
    host.addEventListener('gesturestart', preventDefault);
    host.addEventListener('contextmenu', preventDefault);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.host.removeEventListener('pointerdown', this.onPointerDown);
    this.host.removeEventListener('pointermove', this.onPointerMove);
    this.host.removeEventListener('pointerup', this.onPointerUp);
    this.host.removeEventListener('pointercancel', this.onPointerCancel);
    this.host.removeEventListener('lostpointercapture', this.onPointerCancel);
    this.host.removeEventListener('wheel', this.onWheel);
    this.host.removeEventListener('touchstart', preventDefault);
    this.host.removeEventListener('touchmove', preventDefault);
    this.host.removeEventListener('gesturestart', preventDefault);
    this.host.removeEventListener('contextmenu', preventDefault);
    this.base.remove();
    this.live.remove();
    this.host.classList.remove('ink-host');
  }

  // =========================================================================
  // Public API
  // =========================================================================

  /** Replaces the page list (after add/delete/reorder). Strokes of removed pages are dropped. */
  /**
   * Sets the pages on screen. Ink (and undo history) is forgotten for pages no
   * longer listed, except those in `keepInkFor`: pages of the notebook that are
   * just in another section.
   */
  setPages(pages: Page[], keepInkFor?: Iterable<Id>): void {
    const ids = new Set(pages.map((p) => p.id));
    if (keepInkFor) for (const id of keepInkFor) ids.add(id);
    for (const id of this.strokes.keys()) {
      if (!ids.has(id)) {
        this.strokes.delete(id);
        this.history.dropPage(id);
        if (this.selection?.pageId === id) this.selection = null;
      }
    }
    const currentId = this.pages[this.pageIndex]?.id;
    this.pages = pages;
    const keep = currentId ? pages.findIndex((p) => p.id === currentId) : -1;
    this.pageIndex = clampIndex(keep >= 0 ? keep : this.pageIndex, pages.length);
    this.relayout();
    if (!this.fitted && pages.length && this.view.width > 1) this.fit();
    this.invalidate();
  }

  setPageStrokes(pageId: Id, strokes: Stroke[]): void {
    this.strokes.set(pageId, [...strokes].sort((a, b) => a.createdAt - b.createdAt));
    this.invalidate();
  }

  hasStrokesFor(pageId: Id): boolean {
    return this.strokes.has(pageId);
  }

  getStrokes(pageId: Id): readonly Stroke[] {
    return this.strokes.get(pageId) ?? [];
  }

  /** Every loaded stroke, page by page in document order. */
  getAllStrokes(): Stroke[] {
    return this.pages.flatMap((p) => this.strokes.get(p.id) ?? []);
  }

  setLayoutMode(mode: LayoutMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.relayout();
    this.fit();
    if (mode === 'continuous') this.goToPage(this.pageIndex);
  }

  setTool(tool: ToolState): void {
    if (tool.tool !== this.tool.tool && tool.tool !== 'lasso') this.clearSelection();
    this.tool = tool;
    this.eraserCursor = null;
    this.invalidateLive();
  }

  setPenOnly(penOnly: boolean): void {
    this.penOnly = penOnly;
  }

  /** While recording audio, returns where in the clip "now" is; new strokes are stamped with it. */
  setAudioStamp(fn: (() => StrokeAudioLink | null) | null): void {
    this.audioStamp = fn;
  }

  /** Redraws everything, e.g. when a sharper PDF page bitmap has arrived. */
  redraw(): void {
    this.invalidate();
  }

  setBackgroundProvider(fn: BackgroundProvider | undefined): void {
    this.background = fn;
    this.invalidate();
  }

  /** Per-stroke opacity for audio replay/highlighting (undefined = all opaque). */
  setStrokeOpacity(fn: ((s: Stroke) => number) | undefined): void {
    this.opacity = fn;
    this.invalidate();
  }

  goToPage(index: number): void {
    const i = clampIndex(index, this.pages.length);
    if (this.mode === 'paged') {
      if (i !== this.pageIndex) this.clearSelection();
      this.pageIndex = i;
      this.relayout();
      this.fit();
    } else {
      const page = this.pages[i];
      if (!page) return;
      this.pageIndex = i;
      this.setCamera(cameraForPage(this.camera, this.layout, page.id, this.view));
    }
  }

  zoomBy(factor: number): void {
    this.zoomTo(this.camera.zoom * factor, { x: this.view.width / 2, y: this.view.height / 2 });
  }

  fit(): void {
    if (!this.pages.length) return;
    this.fitted = true;
    if (this.mode === 'continuous') {
      const page = this.pages[this.pageIndex];
      const cam = fitCamera(this.layout, this.mode, this.view);
      this.setCamera(page ? cameraForPage(cam, this.layout, page.id, this.view) : cam);
    } else {
      this.setCamera(fitCamera(this.layout, this.mode, this.view));
    }
  }

  undo(): void {
    this.cancelActive();
    const step = this.history.undo();
    if (step) this.applyHistoryStep(step);
  }

  redo(): void {
    this.cancelActive();
    const step = this.history.redo();
    if (step) this.applyHistoryStep(step);
  }

  deleteSelection(): void {
    const sel = this.selection;
    if (!sel) return;
    this.selection = null;
    this.commit(sel.pageId, { remove: [...sel.ids] });
  }

  recolorSelection(color: string): void {
    const sel = this.selection;
    if (!sel) return;
    const put = this.getStrokes(sel.pageId)
      .filter((s) => sel.ids.has(s.id))
      .map((s) => ({ ...s, color }));
    this.commit(sel.pageId, { put });
  }

  clearSelection(): void {
    if (!this.selection) return;
    this.selection = null;
    this.invalidate();
  }

  // =========================================================================
  // Pointer input
  // =========================================================================

  private readonly onPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.inertia = null;
    const p = this.local(e);
    const otherTouches = [...this.pointers.values()].filter((x) => x.type === 'touch' && x.role !== 'ignore').length;

    if (e.pointerType === 'pen') {
      this.penDownCount++;
      if (!this.penSeen) {
        this.penSeen = true;
        this.opts.onPenDetected?.();
      }
      // Palm rejection: a palm that touched down first must not pan or draw.
      this.dropTouches();
    }

    const role = pointerRole({
      pointerType: e.pointerType,
      button: e.button,
      penOnly: this.penOnly,
      penDown: this.penDownCount > (e.pointerType === 'pen' ? 1 : 0),
      msSincePenUp: e.timeStamp - this.lastPenUp,
      otherTouches,
    });
    const info: PointerInfo = { id: e.pointerId, type: e.pointerType, role, x: p.x, y: p.y, startX: p.x, startY: p.y };
    this.pointers.set(e.pointerId, info);
    if (role === 'ignore') return;
    try {
      this.host.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-released pointers can't be captured; harmless.
    }

    if (e.pointerType === 'touch') this.trackTap(e.timeStamp);

    if (role === 'navigate') {
      // A second finger in finger-draw mode turns the gesture into navigation.
      if (this.active && this.pointers.get(this.active.pointerId)?.type === 'touch') {
        const drawing = this.pointers.get(this.active.pointerId);
        this.cancelActive();
        if (drawing) drawing.role = 'navigate';
      }
      this.beginNav();
      return;
    }

    if (this.active) return; // one tool pointer at a time
    this.beginTool(e, p);
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    if (!info || info.role === 'ignore') {
      if (this.tool.tool === 'eraser' && e.pointerType !== 'touch' && !info) {
        // Show the eraser footprint while a pen/mouse hovers.
        this.eraserCursor = this.local(e);
        this.invalidateLive();
      }
      return;
    }
    e.preventDefault();
    const p = this.local(e);
    info.x = p.x;
    info.y = p.y;
    if (this.tap) this.tap.maxMove = Math.max(this.tap.maxMove, Math.hypot(p.x - info.startX, p.y - info.startY));

    if (info.role === 'navigate') {
      this.moveNav(e.timeStamp);
      return;
    }
    if (this.active?.pointerId !== e.pointerId) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    this.moveTool(events.length ? events : [e]);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (e.pointerType === 'pen') {
      this.penDownCount = Math.max(0, this.penDownCount - 1);
      this.lastPenUp = e.timeStamp;
    }
    if (!info || info.role === 'ignore') return;
    if (info.role === 'navigate') {
      this.endNav(e.timeStamp);
    } else if (this.active?.pointerId === e.pointerId) {
      this.endTool();
    }
    if (e.pointerType === 'touch') this.finishTap(e.timeStamp);
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    const info = this.pointers.get(e.pointerId);
    if (!info) return;
    this.pointers.delete(e.pointerId);
    if (e.pointerType === 'pen') this.penDownCount = Math.max(0, this.penDownCount - 1);
    if (this.active?.pointerId === e.pointerId) this.cancelActive();
    if (info.role === 'navigate') this.endNav(e.timeStamp, false);
    this.tap = null;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.inertia = null;
    const p = this.local(e);
    if (e.ctrlKey || e.metaKey) {
      // Trackpad pinch arrives as ctrl+wheel.
      this.zoomTo(this.camera.zoom * Math.exp(-e.deltaY * 0.01), p);
    } else {
      const scale = e.deltaMode === 1 ? 16 : 1;
      this.setCamera({
        ...this.camera,
        x: this.camera.x + (e.deltaX * scale) / this.camera.zoom,
        y: this.camera.y + (e.deltaY * scale) / this.camera.zoom,
      });
    }
  };

  /** Stops touch gestures and touch drawing when the pen arrives (palm rejection). */
  private dropTouches(): void {
    for (const info of this.pointers.values()) {
      if (info.type !== 'touch') continue;
      if (this.active?.pointerId === info.id) this.cancelActive();
      info.role = 'ignore';
    }
    this.nav = null;
    this.tap = null;
  }

  // ---- multi-finger tap shortcuts -------------------------------------------

  private trackTap(time: number): void {
    const fingers = [...this.pointers.values()].filter((p) => p.type === 'touch' && p.role !== 'ignore').length;
    if (!this.tap) this.tap = { fingers, start: time, maxMove: 0 };
    else this.tap.fingers = Math.max(this.tap.fingers, fingers);
  }

  private finishTap(time: number): void {
    if (!this.tap) return;
    const touchesLeft = [...this.pointers.values()].some((p) => p.type === 'touch');
    if (touchesLeft) return;
    const shortcut = tapShortcut(this.tap.fingers, time - this.tap.start, this.tap.maxMove);
    this.tap = null;
    if (shortcut === 'undo') this.undo();
    else if (shortcut === 'redo') this.redo();
  }

  // ---- navigation (pan / pinch) ---------------------------------------------

  private navPointers(): PointerInfo[] {
    return [...this.pointers.values()].filter((p) => p.role === 'navigate');
  }

  private beginNav(): void {
    const ps = this.navPointers();
    if (!ps.length) {
      this.nav = null;
      return;
    }
    const c = centroid(ps);
    this.nav = {
      ids: ps.map((p) => p.id),
      startCam: { ...this.camera },
      anchorDoc: screenToDoc(c, this.camera),
      startCentroid: c,
      startDist: spread(ps),
      totalStart: this.nav?.totalStart ?? c,
      samples: [{ ...c, t: performance.now() }],
    };
  }

  private moveNav(time: number): void {
    const ps = this.navPointers();
    if (!this.nav || ps.length === 0) return;
    if (ps.length !== this.nav.ids.length) this.beginNav();
    const nav = this.nav;
    if (!nav) return;
    const c = centroid(ps);
    let zoom = nav.startCam.zoom;
    if (ps.length >= 2 && nav.startDist > 0) {
      const { min, max } = zoomLimits(this.layout, this.mode, this.view);
      zoom = Math.min(max, Math.max(min, nav.startCam.zoom * (spread(ps) / nav.startDist)));
    }
    this.setCamera({ zoom, x: nav.anchorDoc.x - c.x / zoom, y: nav.anchorDoc.y - c.y / zoom });
    nav.samples.push({ ...c, t: time });
    if (nav.samples.length > 8) nav.samples.shift();
  }

  private endNav(time: number, allowFling = true): void {
    const nav = this.nav;
    const remaining = this.navPointers();
    if (remaining.length) {
      // A finger lifted mid-pinch: continue with the rest without a jump.
      this.beginNav();
      return;
    }
    this.nav = null;
    if (!nav || !allowFling) return;

    const last = nav.samples[nav.samples.length - 1];
    const first = nav.samples.find((s) => time - s.t < 100) ?? nav.samples[0];
    if (!last || !first) return;

    // Paged mode: a horizontal swipe at fit zoom flips the page.
    const dx = last.x - nav.totalStart.x;
    const dy = last.y - nav.totalStart.y;
    const fitZoom = this.fitZoom();
    if (this.mode === 'paged' && this.camera.zoom <= fitZoom * 1.05 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      this.goToPage(this.pageIndex + (dx < 0 ? 1 : -1));
      return;
    }

    const dt = Math.max(1, last.t - first.t);
    const vx = (last.x - first.x) / dt;
    const vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) > 0.25) {
      this.inertia = { vx, vy, last: performance.now() };
      this.requestFrame();
    }
  }

  private stepInertia(now: number): void {
    const it = this.inertia;
    if (!it) return;
    const dt = Math.min(48, now - it.last);
    it.last = now;
    const before = this.camera;
    this.setCamera({
      ...before,
      x: before.x - (it.vx * dt) / before.zoom,
      y: before.y - (it.vy * dt) / before.zoom,
    });
    const decay = Math.pow(0.94, dt / 16);
    it.vx *= decay;
    it.vy *= decay;
    const stuck = this.camera.x === before.x && this.camera.y === before.y;
    if (Math.hypot(it.vx, it.vy) < 0.02 || stuck) this.inertia = null;
  }

  // ---- tools ----------------------------------------------------------------

  private beginTool(e: PointerEvent, p: Point): void {
    const doc = screenToDoc(p, this.camera);
    const placement = placementAt(this.layout, doc);
    if (!placement) {
      if (this.tool.tool === 'lasso') this.clearSelection();
      return;
    }
    const pagePt = screenToPage(p, this.camera, placement);
    const t = this.tool;

    if (t.tool === 'seek') {
      this.active = { kind: 'tap', pointerId: e.pointerId, placement, screen: p, page: pagePt, moved: false };
      return;
    }

    if (t.tool === 'pen' || t.tool === 'monoline' || t.tool === 'highlighter') {
      this.clearSelection();
      this.active = {
        kind: 'draw',
        pointerId: e.pointerId,
        placement,
        tool: t.tool,
        color: t.color,
        width: t.width,
        startTime: e.timeStamp,
        points: [],
        pressure: 0.5,
        last: { x: p.x, y: p.y, time: e.timeStamp },
        audio: this.audioStamp?.() ?? null,
      };
      this.addDrawPoint(e);
    } else if (t.tool === 'eraser') {
      this.clearSelection();
      this.active = {
        kind: 'erase',
        pointerId: e.pointerId,
        placement,
        snapshot: [...this.getStrokes(placement.page.id)],
        last: pagePt,
      };
      this.eraserCursor = p;
      this.eraseTo(pagePt);
    } else {
      const sel = this.selection;
      if (sel && sel.pageId === placement.page.id && this.insideSelection(pagePt, sel)) {
        this.active = { kind: 'move', pointerId: e.pointerId, placement, start: pagePt, dx: 0, dy: 0 };
      } else {
        this.clearSelection();
        this.active = { kind: 'lasso', pointerId: e.pointerId, placement, points: [pagePt] };
      }
    }
    this.invalidateLive();
  }

  private moveTool(events: PointerEvent[]): void {
    const a = this.active;
    if (!a) return;
    for (const ev of events) {
      if (a.kind === 'draw') {
        this.addDrawPoint(ev);
      } else if (a.kind === 'tap') {
        const p = this.local(ev);
        if (Math.hypot(p.x - a.screen.x, p.y - a.screen.y) > 10) a.moved = true;
      } else {
        const p = this.local(ev);
        const pagePt = screenToPage(p, this.camera, a.placement);
        if (a.kind === 'erase') {
          this.eraserCursor = p;
          this.eraseTo(pagePt);
        } else if (a.kind === 'lasso') {
          const last = a.points[a.points.length - 1];
          if (!last || Math.hypot(pagePt.x - last.x, pagePt.y - last.y) * this.camera.zoom > 2) a.points.push(pagePt);
        } else {
          a.dx = pagePt.x - a.start.x;
          a.dy = pagePt.y - a.start.y;
        }
      }
    }
    if (a.kind === 'move') this.baseDirty = true;
    this.invalidateLive();
  }

  private addDrawPoint(ev: PointerEvent): void {
    const a = this.active;
    if (a?.kind !== 'draw') return;
    const p = this.local(ev);
    const dt = Math.max(1, ev.timeStamp - a.last.time);
    const dist = Math.hypot(p.x - a.last.x, p.y - a.last.y);
    if (a.points.length > 0 && dist < 0.35) return;
    if (ev.pointerType === 'pen') {
      a.pressure = ev.pressure > 0 ? ev.pressure : 0.5;
    } else {
      a.pressure = a.points.length === 0 ? 0.55 : syntheticPressure(a.pressure, dist / dt);
    }
    a.last = { x: p.x, y: p.y, time: ev.timeStamp };
    const pagePt = screenToPage(p, this.camera, a.placement);
    const raw: StrokePoint = {
      x: pagePt.x,
      y: pagePt.y,
      pressure: a.pressure,
      t: Math.max(0, Math.round(ev.timeStamp - a.startTime)),
    };
    a.points.push(smoothInput(a.points[a.points.length - 1], raw, a.tool === 'pen' ? 0.2 : 0.3));
  }

  private eraseTo(pagePt: Point): void {
    const a = this.active;
    if (a?.kind !== 'erase') return;
    const pageId = a.placement.page.id;
    const radius = this.tool.eraserSize / this.camera.zoom;
    const current = this.getStrokes(pageId);
    let next: Stroke[];
    if (this.tool.eraserMode === 'stroke') {
      next = current.filter((s) => !strokeHitBySweep(s, a.last, pagePt, radius));
    } else {
      next = [];
      for (const s of current) {
        const pieces = eraseFromStroke(s, a.last, pagePt, radius);
        if (pieces === null) next.push(s);
        else for (const piece of pieces) next.push(piece);
      }
    }
    a.last = pagePt;
    if (next.length !== current.length || next.some((s, i) => s !== current[i])) {
      this.strokes.set(pageId, next);
      this.baseDirty = true;
    }
  }

  private endTool(): void {
    const a = this.active;
    this.active = null;
    this.eraserCursor = null;
    if (!a) return;
    const pageId = a.placement.page.id;

    if (a.kind === 'draw') {
      if (a.points.length > 0) {
        const stroke: Stroke = {
          id: newId(),
          pageId,
          documentId: this.opts.documentId,
          tool: a.tool,
          color: a.color,
          width: a.width,
          points: dedupePoints(a.points, 0.4 / this.camera.zoom),
          audio: a.audio,
          createdAt: Date.now(),
        };
        this.commit(pageId, { put: [stroke] });
      }
    } else if (a.kind === 'tap') {
      if (!a.moved) this.opts.onInkTap?.(pageId, a.page, 14 / this.camera.zoom);
    } else if (a.kind === 'erase') {
      const after = this.getStrokes(pageId);
      const change = diffStrokes(a.snapshot, after);
      this.strokes.set(pageId, a.snapshot);
      if (!isEmptyChange(change)) this.commit(pageId, change);
    } else if (a.kind === 'lasso') {
      const ids = strokesInLasso(this.getStrokes(pageId), a.points);
      this.selection = ids.length ? { pageId, ids: new Set(ids) } : null;
    } else if (a.kind === 'move' && this.selection && Math.hypot(a.dx, a.dy) > 0.25) {
      const sel = this.selection;
      const put = this.getStrokes(pageId)
        .filter((s) => sel.ids.has(s.id))
        .map((s) => translateStroke(s, a.dx, a.dy));
      this.commit(pageId, { put });
    }
    this.invalidate();
  }

  /** Abandons the in-progress tool action, restoring any strokes it touched. */
  private cancelActive(): void {
    const a = this.active;
    this.active = null;
    this.eraserCursor = null;
    if (a?.kind === 'erase') this.strokes.set(a.placement.page.id, a.snapshot);
    this.invalidate();
  }

  private insideSelection(p: Point, sel: { pageId: Id; ids: Set<Id> }): boolean {
    const b = strokesBounds(this.getStrokes(sel.pageId).filter((s) => sel.ids.has(s.id)));
    if (!b) return false;
    const pad = 14 / this.camera.zoom;
    return p.x >= b.x - pad && p.x <= b.x + b.width + pad && p.y >= b.y - pad && p.y <= b.y + b.height + pad;
  }

  // ---- commits & history ------------------------------------------------------

  private commit(pageId: Id, change: StrokeChange, record = true): void {
    const before = this.getStrokes(pageId);
    if (record) this.history.record(pageId, change, inverseChange(before, change));
    this.strokes.set(pageId, applyChange(before, change));
    this.opts.onCommit({ pageId, change });
    this.invalidate();
  }

  private applyHistoryStep(step: PageChange): void {
    if (this.selection?.pageId === step.pageId) this.selection = null;
    this.commit(step.pageId, step.change, false);
    // Paged mode: show the page that changed so the undo is visible.
    const index = this.pages.findIndex((p) => p.id === step.pageId);
    if (this.mode === 'paged' && index >= 0 && index !== this.pageIndex) this.goToPage(index);
  }

  // =========================================================================
  // Camera, layout, rendering
  // =========================================================================

  private relayout(): void {
    this.layout = layoutPages(this.pages, this.mode, this.pageIndex);
    this.setCamera(this.camera);
  }

  private fitZoom(): number {
    return fitCamera(this.layout, this.mode, this.view).zoom;
  }

  private zoomTo(zoom: number, anchor: Point): void {
    const { min, max } = zoomLimits(this.layout, this.mode, this.view);
    this.setCamera(zoomAround(this.camera, anchor, Math.min(max, Math.max(min, zoom))));
  }

  private setCamera(cam: Camera): void {
    this.camera = clampCamera(cam, this.layout, this.view);
    if (this.mode === 'continuous' && this.layout.placements.length) {
      this.pageIndex = pageIndexAtCenter(this.camera, this.layout, this.view);
    }
    this.invalidate();
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    // Keep the doc point at the centre of the view fixed across resizes/rotation.
    const centre = screenToDoc({ x: this.view.width / 2, y: this.view.height / 2 }, this.camera);
    // If the user was at "fit", stay at fit for the new size (e.g. rotating the iPad).
    const wasFit = this.fitted && Math.abs(this.camera.zoom / this.fitZoom() - 1) < 0.02;
    this.view = { width, height };
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const c of [this.base, this.live]) {
      c.width = Math.round(width * this.dpr);
      c.height = Math.round(height * this.dpr);
      c.style.width = `${width}px`;
      c.style.height = `${height}px`;
    }
    if (!this.fitted && this.pages.length) {
      this.fit();
    } else {
      const zoom = wasFit ? this.fitZoom() : this.camera.zoom;
      this.setCamera({ zoom, x: centre.x - width / 2 / zoom, y: centre.y - height / 2 / zoom });
    }
    this.invalidate();
  }

  private invalidate(): void {
    this.baseDirty = true;
    this.liveDirty = true;
    this.requestFrame();
  }

  private invalidateLive(): void {
    this.liveDirty = true;
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      this.stepInertia(now);
      this.draw();
      if (this.inertia) this.requestFrame();
    });
  }

  private hiddenIds(): Set<Id> | undefined {
    if (this.active?.kind === 'move' && this.selection) return this.selection.ids;
    return undefined;
  }

  private draw(): void {
    if (this.baseDirty) {
      this.baseDirty = false;
      const ctx = this.base.getContext('2d');
      const hidden = this.hiddenIds();
      if (ctx) {
        try {
          drawScene(ctx, {
          camera: this.camera,
          view: this.view,
          dpr: this.dpr,
          layout: this.layout,
          strokesByPage: this.strokes,
          highlightLayer: this.highlightLayer,
          ...(hidden ? { hidden } : {}),
          ...(this.opacity ? { opacity: this.opacity } : {}),
          ...(this.background ? { background: this.background } : {}),
          });
        } catch (e) {
          reportOnce('scene', e);
        }
      }
    }
    if (this.liveDirty) {
      this.liveDirty = false;
      try {
        this.drawLive();
      } catch (e) {
        reportOnce('live', e);
      }
    }
    this.emitState();
  }

  private drawLive(): void {
    const ctx = this.live.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.live.width, this.live.height);
    const a = this.active;
    const cam = this.camera;
    const dpr = this.dpr;

    if (a?.kind === 'draw' && a.points.length) {
      const preview: Stroke = {
        id: 'live',
        pageId: a.placement.page.id,
        documentId: this.opts.documentId,
        tool: a.tool,
        color: a.color,
        width: a.width,
        points: a.points,
        audio: null,
        createdAt: 0,
      };
      drawLiveStrokes(ctx, cam, dpr, a.placement.rect, [preview]);
    }

    if (a?.kind === 'lasso' && a.points.length > 1) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      a.points.forEach((pt, i) => {
        const s = docToScreen({ x: pt.x + a.placement.rect.x, y: pt.y + a.placement.rect.y }, cam);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(59, 110, 245, 0.06)';
      ctx.fill();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#3b6ef5';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const sel = this.selection;
    if (sel) {
      const placement = this.layout.placements.find((pl) => pl.page.id === sel.pageId);
      if (placement) {
        let strokes = this.getStrokes(sel.pageId).filter((s) => sel.ids.has(s.id));
        if (a?.kind === 'move') {
          strokes = strokes.map((s) => translateStroke(s, a.dx, a.dy));
          drawLiveStrokes(ctx, cam, dpr, placement.rect, strokes);
        }
        const b = strokesBounds(strokes);
        if (b) {
          const tl = docToScreen({ x: b.x + placement.rect.x, y: b.y + placement.rect.y }, cam);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = '#3b6ef5';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(tl.x - 8, tl.y - 8, b.width * cam.zoom + 16, b.height * cam.zoom + 16);
          ctx.setLineDash([]);
        }
      }
    }

    if (this.eraserCursor && this.tool.tool === 'eraser') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.arc(this.eraserCursor.x, this.eraserCursor.y, this.tool.eraserSize, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(31, 36, 48, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private emitState(): void {
    let selection: SelectionInfo | null = null;
    const sel = this.selection;
    if (sel && this.active?.kind !== 'move') {
      const placement = this.layout.placements.find((pl) => pl.page.id === sel.pageId);
      const b = strokesBounds(this.getStrokes(sel.pageId).filter((s) => sel.ids.has(s.id)));
      if (placement && b) {
        const tl = docToScreen({ x: b.x + placement.rect.x, y: b.y + placement.rect.y }, this.camera);
        selection = {
          pageId: sel.pageId,
          ids: [...sel.ids],
          count: sel.ids.size,
          screenRect: { x: tl.x, y: tl.y, width: b.width * this.camera.zoom, height: b.height * this.camera.zoom },
        };
      }
    }
    const state: EngineState = {
      pageIndex: this.pageIndex,
      pageCount: this.pages.length,
      zoom: this.camera.zoom,
      fitZoom: this.fitZoom(),
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      selection,
    };
    const key = JSON.stringify(state);
    if (key === this.lastState) return;
    this.lastState = key;
    this.opts.onState(state);
  }

  private local(e: { clientX: number; clientY: number }): Point {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
}

function preventDefault(e: Event): void {
  e.preventDefault();
}

function centroid(ps: readonly { x: number; y: number }[]): Point {
  const n = ps.length || 1;
  return { x: ps.reduce((s, p) => s + p.x, 0) / n, y: ps.reduce((s, p) => s + p.y, 0) / n };
}

function spread(ps: readonly { x: number; y: number }[]): number {
  const a = ps[0];
  const b = ps[1];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
