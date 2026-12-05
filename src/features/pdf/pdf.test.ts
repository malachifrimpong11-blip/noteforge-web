import { degrees, PDFDict, PDFDocument, PDFName, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Page, Stroke, StrokePoint } from '../../models/types';
import { safeFileName } from './download';
import { exportDocumentPdf, hexToRgb, strokeOps } from './exportPdf';
import { hasPdfHeader, MAX_PDF_BYTES, pdfImportError, precheckPdf, reasonForPdfJsError } from './importPdf';
import { MAX_BITMAP_PIXELS, renderScale } from './PdfPageRenderer';
import { apply, invert, viewportTransform, viewSize, viewToUser, type Matrix } from './viewport';

const enc = (s: string) => new TextEncoder().encode(s);

describe('PDF validation', () => {
  it('recognises the %PDF- header, even after a little leading junk', () => {
    expect(hasPdfHeader(enc('%PDF-1.7\n...'))).toBe(true);
    expect(hasPdfHeader(enc('\r\n  junk %PDF-1.4'))).toBe(true);
    expect(hasPdfHeader(enc('PK\u0003\u0004 a zip file'))).toBe(false);
    expect(hasPdfHeader(enc('%PD'))).toBe(false);
  });

  it('rejects non-PDFs and oversized files before pdf.js sees them', () => {
    expect(precheckPdf(enc('%PDF-1.7 tiny but plausible').buffer)).toBeNull();
    expect(precheckPdf(enc('hello').buffer)).toBe('not-pdf');
    expect(precheckPdf({ byteLength: MAX_PDF_BYTES + 1 } as ArrayBuffer)).toBe('too-large');
  });

  it('has a distinct message for when the PDF viewer itself can’t load', () => {
    expect(pdfImportError('viewer').message).toMatch(/PDF viewer couldn’t load/);
  });

  it('maps pdf.js failures to user-facing reasons', () => {
    expect(reasonForPdfJsError({ name: 'PasswordException' })).toBe('password');
    expect(reasonForPdfJsError({ name: 'InvalidPDFException' })).toBe('corrupt');
    expect(reasonForPdfJsError(new Error('?'))).toBe('corrupt');
  });
});

const close = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 6);
  expect(p.y).toBeCloseTo(y, 6);
};

describe('page geometry (pdf.js-compatible viewport)', () => {
  const box: [number, number, number, number] = [36, 36, 576, 756]; // offset crop box, 540 x 720

  it('maps the view’s top-left corner to the right user-space corner for every rotation', () => {
    // View space is the page as displayed: origin top-left, y down.
    close(apply(viewToUser(box, 0), 0, 0), 36, 756); // top-left of the crop box
    close(apply(viewToUser(box, 0), 540, 720), 576, 36);
    // Rotated 90° clockwise: the user bottom-left corner is shown top-left.
    close(apply(viewToUser(box, 90), 0, 0), 36, 36);
    close(apply(viewToUser(box, 90), 720, 540), 576, 756);
    close(apply(viewToUser(box, 180), 0, 0), 576, 36);
    close(apply(viewToUser(box, 270), 0, 0), 576, 756);
  });

  it('swaps the displayed size for quarter turns, and normalises odd angles', () => {
    expect(viewSize(box, 0)).toEqual({ width: 540, height: 720 });
    expect(viewSize(box, 90)).toEqual({ width: 720, height: 540 });
    expect(viewSize(box, -90)).toEqual({ width: 720, height: 540 });
    expect(viewportTransform(box, 450)).toEqual(viewportTransform(box, 90));
  });

  it('inverts transforms exactly', () => {
    for (const rot of [0, 90, 180, 270]) {
      const m = viewportTransform(box, rot);
      const back = apply(invert(m), ...(Object.values(apply(m, 123, 456)) as [number, number]));
      close(back, 123, 456);
    }
    expect(() => invert([0, 0, 0, 0, 1, 1] as Matrix)).toThrow();
  });
});

describe('render scale', () => {
  it('snaps to steps at or above the device resolution', () => {
    expect(renderScale(0.3, 612, 792)).toBe(0.5);
    expect(renderScale(2, 612, 792)).toBe(2);
    expect(renderScale(2.1, 612, 792)).toBe(3);
  });

  it('never exceeds the per-canvas pixel cap', () => {
    const s = renderScale(8, 612, 792);
    expect(612 * s * 792 * s).toBeLessThanOrEqual(MAX_BITMAP_PIXELS);
    expect(s).toBeLessThan(8);
  });
});

describe('export helpers', () => {
  it('parses hex colours', () => {
    expect(hexToRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb('#0f0')).toEqual([0, 1, 0]);
    expect(hexToRgb('not a colour')).toEqual([0, 0, 0]);
  });

  it('makes safe file names', () => {
    expect(safeFileName('Bio: cells / mitosis?', 'pdf')).toBe('Bio cells mitosis .pdf'.replace(' .', '.'));
    expect(safeFileName('   ', 'png')).toBe('NoteForge.png');
  });

  it('emits filled outlines for pen and stroked lines for other tools', () => {
    const pts: StrokePoint[] = [
      { x: 0, y: 0, pressure: 0.5, t: 0 },
      { x: 30, y: 10, pressure: 0.8, t: 16 },
    ];
    const names = (s: Stroke) => strokeOps(s).map((o) => o.toString().trim().split(/\s+/).pop());
    // Pen: compact variable-width centre line (stroked runs), not filled outlines.
    const pen = names(stroke('a', pts, 'pen'));
    expect(pen).toContain('S'); // stroke
    expect(pen).toContain('w'); // line width follows pressure
    expect(pen).not.toContain('c');
    // A single tap of the pen is a filled dot.
    expect(names(stroke('dot', [pts[0]!], 'pen'))).toContain('f');
    const marker = names(stroke('b', pts, 'monoline'));
    expect(marker).toContain('S'); // stroke
    expect(marker).toContain('J'); // round cap
    expect(strokeOps(stroke('c', [], 'pen'))).toEqual([]);
  });
});

function stroke(id: string, points: StrokePoint[], tool: Stroke['tool'] = 'pen', pageId = 'p1'): Stroke {
  return { id, pageId, documentId: 'd', tool, color: '#1f2430', width: 2, points, audio: null, createdAt: 0 };
}

const line: StrokePoint[] = Array.from({ length: 10 }, (_, i) => ({ x: 50 + i * 20, y: 100, pressure: 0.5, t: i * 10 }));

describe('exportDocumentPdf', () => {
  it('exports notebook pages at their size with template rules and ink', async () => {
    const pages: Page[] = [
      { id: 'p1', documentId: 'd', width: 612, height: 792, background: { kind: 'template', template: 'lined' }, createdAt: 0, updatedAt: 0 },
      { id: 'p2', documentId: 'd', width: 842, height: 595, background: { kind: 'template', template: 'dot-grid' }, createdAt: 0, updatedAt: 0 },
    ];
    const bytes = await exportDocumentPdf({
      title: 'Notes',
      pages,
      strokesByPage: new Map([['p1', [stroke('s1', line), stroke('h1', line, 'highlighter')]]]),
      loadPdf: () => Promise.reject(new Error('no PDFs here')),
    });
    const out = await PDFDocument.load(bytes);
    expect(out.getTitle()).toBe('Notes');
    expect(out.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [612, 792],
      [842, 595],
    ]);
    // Highlighters are drawn through a transparency-group XObject at reduced opacity.
    const keysOf = (pageIndex: number, kind: string) => {
      const dict = out.getPage(pageIndex).node.Resources()?.lookup(PDFName.of(kind));
      return dict instanceof PDFDict ? dict.keys().map((k) => k.asString()) : [];
    };
    expect(keysOf(0, 'XObject').some((k) => k.startsWith('/NFHighlight'))).toBe(true);
    expect(keysOf(0, 'ExtGState').some((k) => k.startsWith('/NFHighlightAlpha'))).toBe(true);
    expect(keysOf(1, 'ExtGState')).toEqual([]); // no ink, no highlighter state
  });

  it('copies imported pages untouched (rotation, crop box) and adds ink on top', async () => {
    const src = await PDFDocument.create();
    const a = src.addPage([612, 792]);
    a.drawRectangle({ x: 72, y: 400, width: 100, height: 100, color: rgb(1, 0, 0) });
    a.setCropBox(36, 36, 540, 720);
    const b = src.addPage([612, 792]);
    b.setRotation(degrees(90));
    const srcBytes = await src.save();

    const pages: Page[] = [0, 1].map((i) => ({
      id: `p${i}`,
      documentId: 'd',
      width: i === 0 ? 540 : 792,
      height: i === 0 ? 720 : 612,
      background: { kind: 'pdf', pdfId: 'pdf1', pdfPageIndex: i },
      createdAt: 0,
      updatedAt: 0,
    }));
    const bytes = await exportDocumentPdf({
      title: 'Annotated',
      pages,
      strokesByPage: new Map([
        ['p0', [stroke('s1', line, 'pen', 'p0')]],
        ['p1', [stroke('s2', line, 'monoline', 'p1')]],
      ]),
      loadPdf: async () => srcBytes.slice().buffer,
    });
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(2);
    const crop = out.getPage(0).getCropBox();
    expect([crop.x, crop.y, crop.width, crop.height]).toEqual([36, 36, 540, 720]);
    expect(out.getPage(1).getRotation().angle).toBe(90);
  });

  it('exports pages packed with handwriting without overflowing the call stack', async () => {
    // Regression: spreading every PDF operator of a dense page into one call threw
    // "Maximum call stack size exceeded" (Safari's argument limit is lowest).
    const page: Page = { id: 'p', documentId: 'd', width: 612, height: 792, background: { kind: 'template', template: 'dot-grid' }, createdAt: 0, updatedAt: 0 };
    const dense: Stroke[] = Array.from({ length: 400 }, (_, n) =>
      stroke(
        `s${n}`,
        Array.from({ length: 150 }, (_, i) => ({ x: 40 + (i % 50) * 10 + Math.sin(i) * 3, y: 60 + n * 1.7, pressure: 0.5, t: i * 8 })),
        n % 10 === 0 ? 'highlighter' : 'pen',
        'p',
      ),
    );
    // Plus one enormous scribble: ~20,000 points in a single stroke.
    const scribble = stroke(
      'long',
      Array.from({ length: 20_000 }, (_, i) => ({ x: 306 + Math.cos(i / 40) * (i / 80), y: 396 + Math.sin(i / 40) * (i / 80), pressure: 0.6, t: i })),
      'pen',
      'p',
    );
    const bytes = await exportDocumentPdf({
      title: 'Dense',
      pages: [page],
      strokesByPage: new Map([['p', [...dense, scribble]]]),
      loadPdf: () => Promise.reject(new Error('none')),
    });
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(1);
    // Compact ink: a packed page plus a 20,000-point scribble stays well under a few MB.
    expect(bytes.length).toBeLessThan(3_000_000);
  }, 60_000);

  it('varies pen line width with pressure', () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: i * 4, y: 0, pressure: i < 20 ? 0.1 : 1, t: i * 10 }));
    const widths = strokeOps(stroke('p', pts, 'pen'))
      .map((o) => o.toString().trim())
      .filter((t) => t.endsWith(' w'))
      .map((t) => Number(t.split(/\s+/)[0]));
    expect(Math.max(...widths)).toBeGreaterThan(Math.min(...widths) * 3);
  });

  it('embeds uploaded images as full pages under the ink', async () => {
    const png = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='),
      (c) => c.charCodeAt(0),
    );
    const page: Page = { id: 'p', documentId: 'd', width: 842, height: 631.5, background: { kind: 'image', imageId: 'img' }, createdAt: 0, updatedAt: 0 };
    const requested: string[] = [];
    const bytes = await exportDocumentPdf({
      title: 'Photo',
      pages: [page],
      strokesByPage: new Map([['p', [stroke('s', line, 'pen', 'p')]]]),
      loadPdf: () => Promise.reject(new Error('none')),
      loadImage: async (id) => {
        requested.push(id);
        return { bytes: png, format: 'png' };
      },
    });
    const out = await PDFDocument.load(bytes);
    expect(requested).toEqual(['img']);
    expect([out.getPage(0).getWidth(), out.getPage(0).getHeight()]).toEqual([842, 631.5]);
    const xobjects = out.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'));
    expect(xobjects instanceof PDFDict && xobjects.keys().length).toBeGreaterThan(0);
  });

  it('falls back to a flattened page when the original PDF can’t be read', async () => {
    const png = await (async () => {
      // 1x1 white PNG.
      const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
      return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    })();
    const page: Page = { id: 'p', documentId: 'd', width: 300, height: 400, background: { kind: 'pdf', pdfId: 'x', pdfPageIndex: 0 }, createdAt: 0, updatedAt: 0 };
    let rasterized = 0;
    const bytes = await exportDocumentPdf({
      title: 'Fallback',
      pages: [page],
      strokesByPage: new Map(),
      loadPdf: async () => new ArrayBuffer(10),
      rasterize: async () => {
        rasterized++;
        return png;
      },
    });
    const out = await PDFDocument.load(bytes);
    expect(rasterized).toBe(1);
    expect([out.getPage(0).getWidth(), out.getPage(0).getHeight()]).toEqual([300, 400]);
  });
});
