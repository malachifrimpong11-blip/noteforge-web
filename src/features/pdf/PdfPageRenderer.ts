import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Id, Page } from '../../models/types';
import type { BackgroundProvider } from '../canvas/renderer';
import { openPdf, PdfViewerUnavailableError } from './pdfjs';

/** Safari refuses canvases above ~16.7M pixels. */
export const MAX_BITMAP_PIXELS = 16_000_000;
/** Total cached bitmap pixels (~4 bytes each) before least-recently-used pages are dropped. */
export const CACHE_PIXEL_BUDGET = 48_000_000;
/** Render scales are snapped to these steps so pinch-zooming doesn't re-render every frame. */
export const SCALE_STEPS = [0.5, 1, 1.5, 2, 3, 4, 6, 8];

/** Smallest step at or above `pixelsPerPoint`, limited so the bitmap stays under the pixel cap. */
export function renderScale(pixelsPerPoint: number, width: number, height: number): number {
  const cap = Math.sqrt(MAX_BITMAP_PIXELS / Math.max(1, width * height));
  const wanted = SCALE_STEPS.find((s) => s >= pixelsPerPoint) ?? SCALE_STEPS[SCALE_STEPS.length - 1]!;
  return Math.max(0.25, Math.min(wanted, cap));
}

interface Bitmap {
  canvas: HTMLCanvasElement;
  scale: number;
  pixels: number;
  lastUsed: number;
}

/**
 * Renders PDF pages to bitmaps on demand and serves them to the ink engine as
 * page backgrounds. Strokes are drawn in page points on top, so ink stays
 * aligned at any zoom; only the bitmap's resolution changes.
 */
export class PdfPageRenderer {
  private readonly docs = new Map<Id, Promise<PDFDocumentProxy>>();
  private readonly bitmaps = new Map<string, Bitmap>();
  private readonly wanted = new Map<string, { page: Page; scale: number }>();
  /** PDFs (by id) that failed to open; not retried until the editor is reopened. */
  private readonly failed = new Set<Id>();
  private timer = 0;
  private busy = false;
  private disposed = false;

  constructor(
    private readonly loadPdfBytes: (pdfId: Id) => Promise<ArrayBuffer>,
    /** Called when a better bitmap is ready, so the canvas redraws. */
    private readonly onUpdate: () => void,
    private readonly onError: (message: string) => void = () => undefined,
  ) {}

  /** The engine's background provider: returns the best bitmap now and schedules a sharper one if needed. */
  readonly provider: BackgroundProvider = (page, pixelsPerPoint) => {
    if (page.background.kind !== 'pdf') return null;
    if (this.failed.has(page.background.pdfId)) return null;
    const key = keyFor(page);
    const scale = renderScale(pixelsPerPoint, page.width, page.height);
    const bmp = this.bitmaps.get(key);
    if (bmp) bmp.lastUsed = performance.now();
    if (!bmp || bmp.scale < scale * 0.95) {
      this.wanted.set(key, { page, scale });
      this.schedule();
    }
    return bmp?.canvas ?? null;
  };

  /** Renders a page at an exact scale (used for PNG export); not cached. */
  async renderPage(page: Page, scale: number): Promise<HTMLCanvasElement> {
    if (page.background.kind !== 'pdf') throw new Error('Not a PDF page');
    const doc = await this.doc(page.background.pdfId);
    return this.renderToCanvas(doc, page.background.pdfPageIndex, scale);
  }

  dispose(): void {
    this.disposed = true;
    window.clearTimeout(this.timer);
    for (const d of this.docs.values()) void d.then((doc) => doc.loadingTask.destroy()).catch(() => undefined);
    this.docs.clear();
    for (const b of this.bitmaps.values()) {
      b.canvas.width = 0;
      b.canvas.height = 0;
    }
    this.bitmaps.clear();
  }

  private schedule(): void {
    if (this.busy) return;
    window.clearTimeout(this.timer);
    // Wait for zoom gestures to settle before rendering at a new resolution.
    this.timer = window.setTimeout(() => void this.drain(), 120);
  }

  private async drain(): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      while (this.wanted.size && !this.disposed) {
        // Highest resolution first: that's the page on screen. Thumbnails ask for tiny
        // scales and can wait. Ties go to the most recent request.
        const [key, job] = [...this.wanted.entries()].reduce((best, e) => (e[1].scale >= best[1].scale ? e : best));
        this.wanted.delete(key);
        const existing = this.bitmaps.get(key);
        if (existing && existing.scale >= job.scale * 0.95) continue;
        if (job.page.background.kind !== 'pdf') continue;
        try {
          const doc = await this.doc(job.page.background.pdfId);
          const canvas = await this.renderToCanvas(doc, job.page.background.pdfPageIndex, job.scale);
          if (this.disposed) return;
          if (existing) existing.canvas.width = 0; // release old pixels promptly on iOS
          this.bitmaps.set(key, { canvas, scale: job.scale, pixels: canvas.width * canvas.height, lastUsed: performance.now() });
          this.evict(key);
          this.onUpdate();
        } catch (e) {
          console.error(e);
          const pdfId = job.page.background.pdfId;
          if (!this.failed.has(pdfId)) {
            this.failed.add(pdfId);
            // Drop queued pages of the same PDF; one message is enough.
            for (const [k, j] of this.wanted) if (j.page.background.kind === 'pdf' && j.page.background.pdfId === pdfId) this.wanted.delete(k);
            this.onError(
              e instanceof PdfViewerUnavailableError
                ? e.message
                : 'This PDF couldn’t be displayed on this device. You can still write on its pages.',
            );
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private evict(keep: string): void {
    let total = [...this.bitmaps.values()].reduce((sum, b) => sum + b.pixels, 0);
    const byAge = [...this.bitmaps.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, b] of byAge) {
      if (total <= CACHE_PIXEL_BUDGET) break;
      if (key === keep) continue;
      b.canvas.width = 0;
      this.bitmaps.delete(key);
      total -= b.pixels;
    }
  }

  private doc(pdfId: Id): Promise<PDFDocumentProxy> {
    let d = this.docs.get(pdfId);
    if (!d) {
      d = this.loadPdfBytes(pdfId).then(openPdf);
      d.catch(() => this.docs.delete(pdfId));
      this.docs.set(pdfId, d);
    }
    return d;
  }

  private async renderToCanvas(doc: PDFDocumentProxy, pageIndex: number, scale: number): Promise<HTMLCanvasElement> {
    const page = await doc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    page.cleanup();
    return canvas;
  }
}

function keyFor(page: Page): string {
  return page.background.kind === 'pdf' ? `${page.background.pdfId}:${page.background.pdfPageIndex}` : page.id;
}
