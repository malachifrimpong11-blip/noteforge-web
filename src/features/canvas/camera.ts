import type { Id, LayoutMode, Page, Rect } from '../../models/types';

/**
 * Coordinate spaces
 *  - page space:   PDF points relative to a page's top-left. Strokes live here.
 *  - doc space:    points; pages are stacked vertically and centred on x = 0.
 *  - screen space: CSS pixels relative to the canvas host's top-left.
 *
 * The camera maps doc -> screen:  screen = (doc - camera.origin) * camera.zoom
 */
export interface Camera {
  /** Doc-space point shown at the screen's top-left corner. */
  x: number;
  y: number;
  /** CSS pixels per point. */
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface PagePlacement {
  page: Page;
  /** Index in the document's page order. */
  index: number;
  /** The page's rectangle in doc space. */
  rect: Rect;
}

export interface DocLayout {
  placements: PagePlacement[];
  /** Union of all page rects. */
  bounds: Rect;
}

export const PAGE_GAP = 24;
/** Screen-space padding kept around content when fitting and clamping. */
export const VIEW_PADDING = 24;
export const MAX_ZOOM = 8;

/**
 * Paged mode lays out only the current page; continuous mode stacks every page
 * vertically with a gap. Pages are centred horizontally on x = 0.
 */
export function layoutPages(pages: readonly Page[], mode: LayoutMode, currentIndex: number): DocLayout {
  let visible: { page: Page; index: number }[];
  if (mode === 'paged') {
    const index = clampIndex(currentIndex, pages.length);
    const page = pages[index];
    visible = page ? [{ page, index }] : [];
  } else {
    visible = pages.map((page, index) => ({ page, index }));
  }

  let y = 0;
  const placements = visible.map(({ page, index }) => {
    const rect = { x: -page.width / 2, y, width: page.width, height: page.height };
    y += page.height + PAGE_GAP;
    return { page, index, rect };
  });
  const maxW = Math.max(0, ...placements.map((p) => p.rect.width));
  const height = placements.length ? y - PAGE_GAP : 0;
  return { placements, bounds: { x: -maxW / 2, y: 0, width: maxW, height } };
}

export function clampIndex(i: number, length: number): number {
  return Math.max(0, Math.min(length - 1, Math.round(i)));
}

export function docToScreen(p: Point, cam: Camera): Point {
  return { x: (p.x - cam.x) * cam.zoom, y: (p.y - cam.y) * cam.zoom };
}

export function screenToDoc(p: Point, cam: Camera): Point {
  return { x: p.x / cam.zoom + cam.x, y: p.y / cam.zoom + cam.y };
}

export function docToPage(p: Point, placement: PagePlacement): Point {
  return { x: p.x - placement.rect.x, y: p.y - placement.rect.y };
}

export function pageToDoc(p: Point, placement: PagePlacement): Point {
  return { x: p.x + placement.rect.x, y: p.y + placement.rect.y };
}

export function screenToPage(p: Point, cam: Camera, placement: PagePlacement): Point {
  return docToPage(screenToDoc(p, cam), placement);
}

export function pageToScreen(p: Point, cam: Camera, placement: PagePlacement): Point {
  return docToScreen(pageToDoc(p, placement), cam);
}

/** Page placement under a doc-space point, optionally with a tolerance margin in points. */
export function placementAt(layout: DocLayout, p: Point, margin = 0): PagePlacement | null {
  for (const pl of layout.placements) {
    const r = pl.rect;
    if (p.x >= r.x - margin && p.x <= r.x + r.width + margin && p.y >= r.y - margin && p.y <= r.y + r.height + margin) {
      return pl;
    }
  }
  return null;
}

/** The doc-space rectangle visible through a viewport of `view` CSS pixels. */
export function visibleDocRect(cam: Camera, view: Size): Rect {
  return { x: cam.x, y: cam.y, width: view.width / cam.zoom, height: view.height / cam.zoom };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Zoom at which the widest page fills the viewport width (minus padding). */
export function fitWidthZoom(layout: DocLayout, view: Size): number {
  const w = layout.bounds.width || 1;
  return Math.max(0.05, (view.width - 2 * VIEW_PADDING) / w);
}

/** Zoom at which one whole page fits in the viewport. */
export function fitPageZoom(page: Page | undefined, view: Size): number {
  if (!page) return 1;
  return Math.max(
    0.05,
    Math.min((view.width - 2 * VIEW_PADDING) / page.width, (view.height - 2 * VIEW_PADDING) / page.height),
  );
}

export function zoomLimits(layout: DocLayout, mode: LayoutMode, view: Size): { min: number; max: number } {
  const fit = mode === 'paged' ? fitPageZoom(layout.placements[0]?.page, view) : fitWidthZoom(layout, view);
  return { min: fit * 0.5, max: Math.max(MAX_ZOOM, fit * 2) };
}

/** Changes zoom while keeping the doc point under `anchor` (screen px) fixed on screen. */
export function zoomAround(cam: Camera, anchor: Point, nextZoom: number): Camera {
  const docAnchor = screenToDoc(anchor, cam);
  return { zoom: nextZoom, x: docAnchor.x - anchor.x / nextZoom, y: docAnchor.y - anchor.y / nextZoom };
}

/**
 * Keeps content on screen. On each axis, content smaller than the viewport is
 * centred; larger content can be scrolled until its edge meets the padding.
 */
export function clampCamera(cam: Camera, layout: DocLayout, view: Size): Camera {
  const b = layout.bounds;
  const pad = VIEW_PADDING / cam.zoom;
  const viewW = view.width / cam.zoom;
  const viewH = view.height / cam.zoom;
  const axis = (pos: number, start: number, size: number, viewSize: number, centreIfSmall: boolean) => {
    if (size + 2 * pad <= viewSize) return centreIfSmall ? start + size / 2 - viewSize / 2 : start - pad;
    return Math.min(Math.max(pos, start - pad), start + size + pad - viewSize);
  };
  // A single page is centred when it fits; a short stack of pages sits at the top.
  const singlePage = layout.placements.length <= 1;
  return {
    zoom: cam.zoom,
    x: axis(cam.x, b.x, b.width, viewW, true),
    y: axis(cam.y, b.y, b.height, viewH, singlePage),
  };
}

/** Camera that fits the layout: whole page in paged mode, page width in continuous mode. */
export function fitCamera(layout: DocLayout, mode: LayoutMode, view: Size): Camera {
  const zoom = mode === 'paged' ? fitPageZoom(layout.placements[0]?.page, view) : fitWidthZoom(layout, view);
  return clampCamera({ zoom, x: 0, y: layout.bounds.y - VIEW_PADDING / zoom }, layout, view);
}

/** Camera scrolled so the given page's top is at the top of the viewport (continuous mode). */
export function cameraForPage(cam: Camera, layout: DocLayout, pageId: Id, view: Size): Camera {
  const pl = layout.placements.find((p) => p.page.id === pageId);
  if (!pl) return cam;
  return clampCamera({ ...cam, y: pl.rect.y - VIEW_PADDING / cam.zoom }, layout, view);
}

/** Index of the page that occupies the middle of the viewport (continuous mode). */
export function pageIndexAtCenter(cam: Camera, layout: DocLayout, view: Size): number {
  const centerY = cam.y + view.height / cam.zoom / 2;
  let best = layout.placements[0];
  let bestDist = Infinity;
  for (const pl of layout.placements) {
    const r = pl.rect;
    const dist = centerY < r.y ? r.y - centerY : centerY > r.y + r.height ? centerY - (r.y + r.height) : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = pl;
    }
  }
  return best?.index ?? 0;
}
