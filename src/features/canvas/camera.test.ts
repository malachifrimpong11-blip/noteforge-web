import { describe, expect, it } from 'vitest';
import type { Page } from '../../models/types';
import {
  cameraForPage,
  clampCamera,
  docToScreen,
  fitCamera,
  fitPageZoom,
  layoutPages,
  PAGE_GAP,
  pageIndexAtCenter,
  pageToScreen,
  placementAt,
  screenToDoc,
  screenToPage,
  VIEW_PADDING,
  zoomAround,
  type Camera,
} from './camera';

const page = (id: string, width = 600, height = 800): Page => ({
  id,
  documentId: 'd',
  width,
  height,
  background: { kind: 'template', template: 'blank' },
  createdAt: 0,
  updatedAt: 0,
});

const pages = [page('a'), page('b'), page('c', 800, 600)];
const view = { width: 1000, height: 700 };

describe('layout', () => {
  it('stacks pages centred on x = 0 with a gap in continuous mode', () => {
    const l = layoutPages(pages, 'continuous', 0);
    expect(l.placements.map((p) => p.rect)).toEqual([
      { x: -300, y: 0, width: 600, height: 800 },
      { x: -300, y: 800 + PAGE_GAP, width: 600, height: 800 },
      { x: -400, y: 1600 + 2 * PAGE_GAP, width: 800, height: 600 },
    ]);
    expect(l.bounds).toEqual({ x: -400, y: 0, width: 800, height: 2200 + 2 * PAGE_GAP });
  });

  it('lays out only the current page in paged mode, clamping the index', () => {
    expect(layoutPages(pages, 'paged', 1).placements.map((p) => [p.page.id, p.index])).toEqual([['b', 1]]);
    expect(layoutPages(pages, 'paged', 99).placements[0]?.page.id).toBe('c');
    expect(layoutPages([], 'paged', 0).placements).toEqual([]);
  });

  it('finds the page under a doc point', () => {
    const l = layoutPages(pages, 'continuous', 0);
    expect(placementAt(l, { x: 0, y: 900 })?.page.id).toBe('b');
    expect(placementAt(l, { x: 0, y: 810 })).toBeNull(); // in the gap
    expect(placementAt(l, { x: 0, y: 810 }, 20)?.page.id).toBe('a');
  });
});

describe('coordinate transforms', () => {
  const cam: Camera = { x: -320, y: 100, zoom: 2 };
  const l = layoutPages(pages, 'continuous', 0);
  const b = l.placements[1]!;

  it('round-trips screen <-> doc <-> page', () => {
    const s = { x: 137, y: 412 };
    const d = screenToDoc(s, cam);
    expect(docToScreen(d, cam)).toEqual(s);
    const p = screenToPage(s, cam, b);
    const back = pageToScreen(p, cam, b);
    expect(back.x).toBeCloseTo(s.x);
    expect(back.y).toBeCloseTo(s.y);
  });

  it('maps a page point to the same place on screen at any zoom', () => {
    // Strokes are stored in page space; zooming must keep them glued to the page.
    const ink = { x: 100, y: 50 };
    for (const zoom of [0.5, 1, 3.7]) {
      const c = { x: -400, y: 0, zoom };
      const s = pageToScreen(ink, c, b);
      expect(s.x).toBeCloseTo((b.rect.x + 100 + 400) * zoom);
      expect(s.y).toBeCloseTo((b.rect.y + 50) * zoom);
      const roundTrip = screenToPage(s, c, b);
      expect(roundTrip.x).toBeCloseTo(100);
      expect(roundTrip.y).toBeCloseTo(50);
    }
  });

  it('zooms around an anchor, keeping that point fixed on screen', () => {
    const anchor = { x: 300, y: 200 };
    const before = screenToDoc(anchor, cam);
    const next = zoomAround(cam, anchor, 5);
    const after = docToScreen(before, next);
    expect(after.x).toBeCloseTo(anchor.x);
    expect(after.y).toBeCloseTo(anchor.y);
  });
});

describe('fitting and clamping', () => {
  it('fits a whole page in paged mode, centred', () => {
    const l = layoutPages(pages, 'paged', 0);
    const cam = fitCamera(l, 'paged', view);
    expect(cam.zoom).toBeCloseTo(fitPageZoom(pages[0], view));
    expect(cam.zoom).toBeCloseTo((700 - 2 * VIEW_PADDING) / 800);
    const centre = screenToDoc({ x: view.width / 2, y: view.height / 2 }, cam);
    expect(centre.x).toBeCloseTo(0);
    expect(centre.y).toBeCloseTo(400);
  });

  it('fits the widest page to the width in continuous mode, starting at the top', () => {
    const l = layoutPages(pages, 'continuous', 0);
    const cam = fitCamera(l, 'continuous', view);
    expect(cam.zoom).toBeCloseTo((1000 - 2 * VIEW_PADDING) / 800);
    expect(docToScreen({ x: 0, y: 0 }, cam).y).toBeCloseTo(VIEW_PADDING);
  });

  it('keeps content on screen', () => {
    const l = layoutPages(pages, 'continuous', 0);
    const far = clampCamera({ x: 5000, y: -5000, zoom: 2 }, l, view);
    // Scrolled past the top: clamped so the first page starts at the padding.
    expect(docToScreen({ x: 0, y: 0 }, far).y).toBeCloseTo(VIEW_PADDING);
    // Scrolled past the right edge: the content's right edge meets the padding.
    expect(docToScreen({ x: 400, y: 0 }, far).x).toBeCloseTo(view.width - VIEW_PADDING);
    const bottom = clampCamera({ x: 0, y: 1e6, zoom: 2 }, l, view);
    expect(docToScreen({ x: 0, y: l.bounds.height }, bottom).y).toBeCloseTo(view.height - VIEW_PADDING);
  });

  it('scrolls to a page and reports the page in the middle of the view', () => {
    const l = layoutPages(pages, 'continuous', 0);
    const cam = cameraForPage(fitCamera(l, 'continuous', view), l, 'b', view);
    expect(docToScreen({ x: 0, y: l.placements[1]!.rect.y }, cam).y).toBeCloseTo(VIEW_PADDING);
    expect(pageIndexAtCenter(cam, l, view)).toBe(1);
  });
});
