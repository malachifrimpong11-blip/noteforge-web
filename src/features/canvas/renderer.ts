import { strokeBounds } from '../../models/strokeCodec';
import type { Id, Page, Rect, Stroke } from '../../models/types';
import type { Camera, DocLayout, Point, Size } from './camera';
import { rectsIntersect, visibleDocRect } from './camera';
import { capsuleHull, penCircles, smoothPoints } from './strokeGeometry';
import { templateGeometry, TEMPLATE_STYLE } from './templates';

const reported = new Set<string>();
/** Logs a rendering problem once instead of every frame. */
export function reportOnce(key: string, e: unknown): void {
  if (reported.has(key)) return;
  reported.add(key);
  console.error(`NoteForge rendering problem (${key}):`, e);
}

/** Opacity used when compositing the highlighter layer over the page. */
export const HIGHLIGHTER_ALPHA = 0.38;

interface StrokeShape {
  path: Path2D;
  /** Pen strokes are filled outlines; other tools are stroked centre lines. */
  mode: 'fill' | 'stroke';
  bounds: Rect;
}

// Stroke objects are immutable (edits replace them), so they make safe cache keys.
const shapeCache = new WeakMap<Stroke, StrokeShape>();

export function strokeShape(stroke: Stroke): StrokeShape {
  const cached = shapeCache.get(stroke);
  if (cached) return cached;
  const shape = buildShape(stroke);
  shapeCache.set(stroke, shape);
  return shape;
}

function buildShape(stroke: Stroke): StrokeShape {
  const path = new Path2D();
  const pts = stroke.points;
  const pad = stroke.tool === 'pen' ? stroke.width * 0.9 : stroke.width / 2;
  const bounds = strokeBounds(pts, pad * 2);

  if (stroke.tool === 'pen') {
    const circles = penCircles(pts, stroke.width);
    for (const c of circles) {
      path.moveTo(c.x + c.r, c.y);
      path.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    }
    for (let i = 0; i < circles.length - 1; i++) {
      const hull = capsuleHull(circles[i]!, circles[i + 1]!);
      if (!hull) continue;
      path.moveTo(hull[0]!.x, hull[0]!.y);
      for (let k = 1; k < hull.length; k++) path.lineTo(hull[k]!.x, hull[k]!.y);
      path.closePath();
    }
    return { path, mode: 'fill', bounds };
  }

  if (pts.length === 1) {
    const p = pts[0]!;
    path.arc(p.x, p.y, stroke.width / 2, 0, Math.PI * 2);
    return { path, mode: 'fill', bounds };
  }
  const dense = smoothPoints(pts, 1.5);
  path.moveTo(dense[0]!.x, dense[0]!.y);
  for (let i = 1; i < dense.length; i++) path.lineTo(dense[i]!.x, dense[i]!.y);
  return { path, mode: 'stroke', bounds };
}

/** Draws one stroke into a context already transformed to page space. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, shape = strokeShape(stroke)): void {
  if (shape.mode === 'fill') {
    ctx.fillStyle = stroke.color;
    ctx.fill(shape.path);
  } else {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(shape.path);
  }
}

// ---------------------------------------------------------------------------
// Page background
// ---------------------------------------------------------------------------

const templatePathCache = new Map<string, { lines: Path2D; accent: Path2D; dots: Path2D; grid: boolean }>();

function templatePaths(page: Page) {
  if (page.background.kind !== 'template') return null;
  const key = `${page.background.template}:${page.width}x${page.height}`;
  let entry = templatePathCache.get(key);
  if (!entry) {
    const g = templateGeometry(page.background.template, page.width, page.height);
    const lines = new Path2D();
    const accent = new Path2D();
    const dots = new Path2D();
    for (const [x1, y1, x2, y2] of g.lines) {
      lines.moveTo(x1, y1);
      lines.lineTo(x2, y2);
    }
    for (const [x1, y1, x2, y2] of g.accentLines) {
      accent.moveTo(x1, y1);
      accent.lineTo(x2, y2);
    }
    for (const d of g.dots) {
      dots.moveTo(d.x + TEMPLATE_STYLE.dot.radius, d.y);
      dots.arc(d.x, d.y, TEMPLATE_STYLE.dot.radius, 0, Math.PI * 2);
    }
    entry = { lines, accent, dots, grid: page.background.template === 'grid' };
    templatePathCache.set(key, entry);
  }
  return entry;
}

/**
 * Supplies a rendered bitmap for PDF-backed pages. `pixelsPerPoint` is the
 * device resolution the page is being drawn at, so the provider can render a
 * sharper bitmap when zoomed in. Returning null leaves the page blank for now.
 */
export type BackgroundProvider = (page: Page, pixelsPerPoint: number) => CanvasImageSource | null;

/** Draws paper, template rules or PDF bitmap. Context must be in page space. */
export function drawPageBackground(
  ctx: CanvasRenderingContext2D,
  page: Page,
  background?: BackgroundProvider,
  pixelsPerPoint = 1,
): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, page.width, page.height);
  if (page.background.kind === 'pdf' || page.background.kind === 'image') {
    // A broken or not-yet-ready background must never stop the ink being drawn.
    try {
      const img = background?.(page, pixelsPerPoint);
      if (img) ctx.drawImage(img, 0, 0, page.width, page.height);
    } catch (e) {
      reportOnce('background', e);
    }
    return;
  }
  const t = templatePaths(page);
  if (!t) return;
  ctx.lineCap = 'butt';
  const style = t.grid ? TEMPLATE_STYLE.grid : TEMPLATE_STYLE.line;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.width;
  ctx.stroke(t.lines);
  ctx.strokeStyle = TEMPLATE_STYLE.accent.color;
  ctx.lineWidth = TEMPLATE_STYLE.accent.width;
  ctx.stroke(t.accent);
  ctx.fillStyle = TEMPLATE_STYLE.dot.color;
  ctx.fill(t.dots);
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

export interface SceneOptions {
  camera: Camera;
  view: Size;
  dpr: number;
  layout: DocLayout;
  strokesByPage: ReadonlyMap<Id, readonly Stroke[]>;
  /** Strokes not to draw (e.g. a selection being dragged on the live layer). */
  hidden?: ReadonlySet<Id>;
  /** Per-stroke opacity, 0 hides. Used by audio replay/highlighting. */
  opacity?: (stroke: Stroke) => number;
  background?: BackgroundProvider;
  /** Scratch canvas for the non-stacking highlighter pass; resized as needed. */
  highlightLayer: HTMLCanvasElement;
}

/**
 * Renders every visible page. Highlighter strokes are painted opaque into a
 * scratch layer and composited once at HIGHLIGHTER_ALPHA, so overlapping
 * highlights don't darken each other, and they sit under the pen ink.
 */
export function drawScene(ctx: CanvasRenderingContext2D, o: SceneOptions): void {
  const { camera: cam, dpr, view } = o;
  const canvas = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const visible = visibleDocRect(cam, view);
  const pages = o.layout.placements.filter((pl) => rectsIntersect(pl.rect, visible));
  const s = cam.zoom * dpr;
  const toPage = (c: CanvasRenderingContext2D, rect: Rect) =>
    c.setTransform(s, 0, 0, s, (rect.x - cam.x) * s, (rect.y - cam.y) * s);

  const visibleStrokes = (pageRect: Rect, strokes: readonly Stroke[]) => {
    const local = { x: visible.x - pageRect.x, y: visible.y - pageRect.y, width: visible.width, height: visible.height };
    return strokes.filter((st) => !o.hidden?.has(st.id) && rectsIntersect(strokeShape(st).bounds, local));
  };

  // 1. Paper.
  for (const pl of pages) {
    toPage(ctx, pl.rect);
    ctx.fillStyle = 'rgba(31, 36, 48, 0.10)';
    ctx.fillRect(-0.5, 1, pl.page.width + 1, pl.page.height + 1);
    drawPageBackground(ctx, pl.page, o.background, s);
  }

  // 2. Highlighters (non-stacking layer).
  const layer = o.highlightLayer;
  if (layer.width !== canvas.width || layer.height !== canvas.height) {
    layer.width = canvas.width;
    layer.height = canvas.height;
  }
  const lctx = layer.getContext('2d');
  let anyHighlight = false;
  if (lctx) {
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, layer.width, layer.height);
    for (const pl of pages) {
      const hs = visibleStrokes(pl.rect, o.strokesByPage.get(pl.page.id) ?? []).filter((st) => st.tool === 'highlighter');
      if (!hs.length) continue;
      anyHighlight = true;
      toPage(lctx, pl.rect);
      lctx.save();
      lctx.beginPath();
      lctx.rect(0, 0, pl.page.width, pl.page.height);
      lctx.clip();
      for (const st of hs) {
        lctx.globalAlpha = o.opacity ? o.opacity(st) : 1;
        if (lctx.globalAlpha > 0) drawStroke(lctx, st);
      }
      lctx.restore();
    }
    if (anyHighlight) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = HIGHLIGHTER_ALPHA;
      ctx.drawImage(layer, 0, 0);
      ctx.globalAlpha = 1;
    }
  }

  // 3. Ink.
  for (const pl of pages) {
    const ink = visibleStrokes(pl.rect, o.strokesByPage.get(pl.page.id) ?? []).filter((st) => st.tool !== 'highlighter');
    if (!ink.length) continue;
    toPage(ctx, pl.rect);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, pl.page.width, pl.page.height);
    ctx.clip();
    for (const st of ink) {
      ctx.globalAlpha = o.opacity ? o.opacity(st) : 1;
      if (ctx.globalAlpha > 0) drawStroke(ctx, st);
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/** Live-layer drawing of in-progress or dragged strokes, in page space at `origin` (doc space). */
export function drawLiveStrokes(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  dpr: number,
  origin: Point,
  strokes: readonly Stroke[],
): void {
  const s = cam.zoom * dpr;
  ctx.setTransform(s, 0, 0, s, (origin.x - cam.x) * s, (origin.y - cam.y) * s);
  for (const st of strokes) {
    ctx.globalAlpha = st.tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1;
    // In-progress strokes change every frame, so build their shape uncached.
    drawStroke(ctx, st, buildShape(st));
  }
  ctx.globalAlpha = 1;
}

/** Renders a page thumbnail into `canvas` at the given CSS width. */
export function renderThumbnail(
  canvas: HTMLCanvasElement,
  page: Page,
  strokes: readonly Stroke[],
  cssWidth: number,
  dpr: number,
  background?: BackgroundProvider,
): void {
  const scale = cssWidth / page.width;
  const w = Math.max(1, Math.round(page.width * scale * dpr));
  const h = Math.max(1, Math.round(page.height * scale * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cam = { x: 0, y: 0, zoom: scale };
  const layer = document.createElement('canvas');
  drawScene(ctx, {
    camera: cam,
    view: { width: w / dpr, height: h / dpr },
    dpr,
    layout: { placements: [{ page, index: 0, rect: { x: 0, y: 0, width: page.width, height: page.height } }], bounds: { x: 0, y: 0, width: page.width, height: page.height } },
    strokesByPage: new Map([[page.id, strokes]]),
    highlightLayer: layer,
    ...(background ? { background } : {}),
  });
}
