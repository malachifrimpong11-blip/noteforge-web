import type { Id, Page } from '../../models/types';
import type { BackgroundProvider } from '../canvas/renderer';

/** Longest side kept in memory; enough for sharp zoom on iPad without huge bitmaps. */
export const MAX_IMAGE_SIDE = 4096;
/** Decoded pixels kept before least-recently-used images are dropped. */
export const IMAGE_PIXEL_BUDGET = 64_000_000;

/** Size to decode an image at: the original, or scaled down so the longest side is `max`. */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

interface Entry {
  canvas: HTMLCanvasElement;
  pixels: number;
  lastUsed: number;
}

/** Decodes a Blob to a canvas (EXIF orientation applied), scaled to fit MAX_IMAGE_SIDE. */
export async function decodeToCanvas(blob: Blob, max = MAX_IMAGE_SIDE): Promise<HTMLCanvasElement> {
  let source: CanvasImageSource & { width: number; height: number };
  let cleanup = () => {};
  try {
    const bmp = await createImageBitmap(blob);
    source = bmp;
    cleanup = () => bmp.close();
  } catch {
    // Safari decodes HEIC only through <img>.
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    await img.decode();
    URL.revokeObjectURL(url);
    source = Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
  }
  const size = fitWithin(source.width, source.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, size.width, size.height);
  cleanup();
  return canvas;
}

/**
 * Decoded uploaded images, served as page backgrounds. Ink is stored in page
 * points on top, so it stays aligned whatever resolution the image has.
 */
export class ImageCache {
  private readonly entries = new Map<Id, Entry>();
  private readonly loading = new Map<Id, Promise<HTMLCanvasElement>>();
  private disposed = false;

  constructor(
    private readonly loadBlob: (imageId: Id) => Promise<Blob>,
    private readonly onUpdate: () => void,
    private readonly onError: (message: string) => void = () => undefined,
  ) {}

  readonly provider: BackgroundProvider = (page: Page) => {
    if (page.background.kind !== 'image') return null;
    const id = page.background.imageId;
    const entry = this.entries.get(id);
    if (entry) {
      entry.lastUsed = performance.now();
      return entry.canvas;
    }
    void this.get(id)
      .then(() => this.onUpdate())
      .catch(() => this.onError('Couldn’t show an uploaded image.'));
    return null;
  };

  /** The decoded image (loading it if needed). Used by export too. */
  get(imageId: Id): Promise<HTMLCanvasElement> {
    const hit = this.entries.get(imageId);
    if (hit) return Promise.resolve(hit.canvas);
    let p = this.loading.get(imageId);
    if (!p) {
      p = this.loadBlob(imageId)
        .then((blob) => decodeToCanvas(blob))
        .then((canvas) => {
          if (!this.disposed) {
            this.entries.set(imageId, { canvas, pixels: canvas.width * canvas.height, lastUsed: performance.now() });
            this.evict(imageId);
          }
          return canvas;
        })
        .finally(() => this.loading.delete(imageId));
      this.loading.set(imageId, p);
    }
    return p;
  }

  dispose(): void {
    this.disposed = true;
    for (const e of this.entries.values()) e.canvas.width = 0;
    this.entries.clear();
  }

  private evict(keep: Id): void {
    let total = [...this.entries.values()].reduce((n, e) => n + e.pixels, 0);
    for (const [id, e] of [...this.entries].sort((a, b) => a[1].lastUsed - b[1].lastUsed)) {
      if (total <= IMAGE_PIXEL_BUDGET) break;
      if (id === keep) continue;
      e.canvas.width = 0;
      this.entries.delete(id);
      total -= e.pixels;
    }
  }
}

/** One background provider for documents that mix PDF pages and image pages. */
export function combineProviders(...providers: (BackgroundProvider | undefined)[]): BackgroundProvider {
  return (page, pixelsPerPoint) => {
    for (const p of providers) {
      const img = p?.(page, pixelsPerPoint);
      if (img) return img;
    }
    return null;
  };
}
