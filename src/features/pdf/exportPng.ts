import type { Page, Stroke } from '../../models/types';
import { drawScene } from '../canvas/renderer';
import { MAX_BITMAP_PIXELS } from './PdfPageRenderer';

/**
 * Renders one page (paper or PDF background + ink) to a PNG. `background` is a
 * pre-rendered PDF bitmap at `scale` for PDF pages, or null for notebook pages.
 */
export async function renderPagePng(
  page: Page,
  strokes: readonly Stroke[],
  scale: number,
  background: HTMLCanvasElement | null,
): Promise<Blob> {
  const s = Math.min(scale, Math.sqrt(MAX_BITMAP_PIXELS / (page.width * page.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.width * s);
  canvas.height = Math.round(page.height * s);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  const rect = { x: 0, y: 0, width: page.width, height: page.height };
  drawScene(ctx, {
    camera: { x: 0, y: 0, zoom: s },
    view: { width: canvas.width / s, height: canvas.height / s },
    dpr: 1,
    layout: { placements: [{ page, index: 0, rect }], bounds: rect },
    strokesByPage: new Map([[page.id, strokes]]),
    highlightLayer: document.createElement('canvas'),
    ...(background ? { background: () => background } : {}),
  });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t encode the PNG'))), 'image/png'),
  );
}
