import {
  appendBezierCurve,
  closePath,
  concatTransformationMatrix,
  drawObject,
  fill,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  PDFDocument,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke as strokePath,
} from 'pdf-lib';
import type { Id, Page, Stroke } from '../../models/types';
import { HIGHLIGHTER_ALPHA } from '../canvas/renderer';
import { radiusAt, smoothPoints, type Circle } from '../canvas/strokeGeometry';
import { templateGeometry, TEMPLATE_STYLE } from '../canvas/templates';
import { viewToUser, type Matrix } from './viewport';

export interface ExportInput {
  title: string;
  /** Pages in document order. */
  pages: readonly Page[];
  strokesByPage: ReadonlyMap<Id, readonly Stroke[]>;
  /** Original bytes of an imported PDF. */
  loadPdf: (pdfId: Id) => Promise<ArrayBuffer>;
  /**
   * Fallback for PDF pages pdf-lib can't copy (e.g. some encrypted files):
   * returns a PNG of the page background at the given scale.
   */
  rasterize?: (page: Page, scale: number) => Promise<Uint8Array>;
  /**
   * Bytes for an uploaded image, already decoded and re-encoded as PNG or JPEG
   * (the formats PDFs can embed; this also bakes in EXIF rotation).
   */
  loadImage?: (imageId: Id) => Promise<{ bytes: Uint8Array; format: 'png' | 'jpg' }>;
}

/**
 * Builds an ink-merged PDF. Imported PDF pages are copied as-is (text stays
 * selectable and sharp) and ink is added on top as vector paths; notebook
 * pages get their template rules drawn as vectors too.
 */
export async function exportDocumentPdf(input: ExportInput): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(input.title);
  out.setCreator('NoteForge Web');
  out.setProducer('NoteForge Web (pdf-lib)');

  const sources = new Map<Id, Promise<PDFDocument | null>>();
  const source = (pdfId: Id) => {
    let s = sources.get(pdfId);
    if (!s) {
      s = input
        .loadPdf(pdfId)
        .then((bytes) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }))
        .catch(() => null);
      sources.set(pdfId, s);
    }
    return s;
  };

  for (const page of input.pages) {
    const strokes = input.strokesByPage.get(page.id) ?? [];
    let target: PDFPage | null = null;
    let matrix: Matrix = [1, 0, 0, -1, 0, page.height];

    if (page.background.kind === 'pdf') {
      const src = await source(page.background.pdfId);
      if (src && page.background.pdfPageIndex < src.getPageCount()) {
        try {
          const [copied] = await out.copyPages(src, [page.background.pdfPageIndex]);
          target = out.addPage(copied);
          const box = target.getCropBox();
          matrix = viewToUser([box.x, box.y, box.x + box.width, box.y + box.height], target.getRotation().angle);
        } catch {
          target = null;
        }
      }
      if (!target) {
        // Couldn't copy the original page: flatten it to an image instead.
        target = out.addPage([page.width, page.height]);
        if (input.rasterize) {
          const png = await out.embedPng(await input.rasterize(page, 2));
          target.drawImage(png, { x: 0, y: 0, width: page.width, height: page.height });
        }
      }
    } else if (page.background.kind === 'image') {
      target = out.addPage([page.width, page.height]);
      if (input.loadImage) {
        const { bytes, format } = await input.loadImage(page.background.imageId);
        const img = format === 'png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        target.drawImage(img, { x: 0, y: 0, width: page.width, height: page.height });
      }
    } else {
      target = out.addPage([page.width, page.height]);
      const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...matrix)];
      append(ops, templateOps(page));
      ops.push(popGraphicsState());
      pushInBatches(target, ops);
    }

    if (strokes.length) drawInk(out, target, page, matrix, strokes);
  }

  return out.save();
}

function drawInk(doc: PDFDocument, target: PDFPage, page: Page, matrix: Matrix, strokes: readonly Stroke[]): void {
  const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...matrix)];

  const highlights = strokes.filter((s) => s.tool === 'highlighter');
  if (highlights.length) {
    // Highlighters go in one transparency group drawn at reduced opacity, so
    // overlapping strokes don't darken each other (same as on screen).
    const form = doc.context.formXObject(highlights.flatMap(strokeOps), {
      BBox: [0, 0, page.width, page.height],
      Group: { S: 'Transparency' },
    });
    const xobject = target.node.newXObject('NFHighlight', doc.context.register(form));
    const alpha = target.node.newExtGState(
      'NFHighlightAlpha',
      doc.context.obj({ Type: 'ExtGState', ca: HIGHLIGHTER_ALPHA, CA: HIGHLIGHTER_ALPHA }),
    );
    ops.push(pushGraphicsState(), setGraphicsState(alpha), drawObject(xobject), popGraphicsState());
  }

  for (const s of strokes) if (s.tool !== 'highlighter') append(ops, strokeOps(s));
  ops.push(popGraphicsState());
  pushInBatches(target, ops);
}

/**
 * A densely written page produces hundreds of thousands of PDF operators.
 * Spreading them into one call (`fn(...ops)`) overflows the call stack,
 * especially in Safari, which allows far fewer arguments than Chrome. Append
 * with loops and hand them to pdf-lib in modest batches instead.
 */
const OPERATOR_BATCH = 2000;

function append<T>(target: T[], items: readonly T[]): void {
  for (const item of items) target.push(item);
}

export function pushInBatches(page: PDFPage, ops: readonly PDFOperator[]): void {
  for (let i = 0; i < ops.length; i += OPERATOR_BATCH) page.pushOperators(...ops.slice(i, i + OPERATOR_BATCH));
}

/** PDF operators for one stroke, in view space (y down). */
export function strokeOps(s: Stroke): PDFOperator[] {
  const [r, g, b] = hexToRgb(s.color);
  if (s.points.length === 0) return [];

  if (s.tool === 'pen') {
    if (s.points.length === 1) {
      const p = s.points[0]!;
      const radius = radiusAt('pen', s.width, p.pressure);
      return [setFillingRgbColor(r, g, b), ...circleOps({ x: q(p.x), y: q(p.y), r: q(radius) }), fill()];
    }
    return penLineOps(s, r, g, b);
  }

  if (s.points.length === 1) {
    const p = s.points[0]!;
    return [setFillingRgbColor(r, g, b), ...circleOps({ x: p.x, y: p.y, r: s.width / 2 }), fill()];
  }
  const dense = smoothPoints(s.points, 1.5);
  const ops: PDFOperator[] = [
    setStrokingRgbColor(r, g, b),
    setLineWidth(q(s.width)),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    moveTo(q(dense[0]!.x), q(dense[0]!.y)),
  ];
  for (let i = 1; i < dense.length; i++) ops.push(lineTo(q(dense[i]!.x), q(dense[i]!.y)));
  ops.push(strokePath());
  return ops;
}

/** Rounds to 1/100 pt: invisible on paper, and keeps PDF number text short. */
function q(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Pressure-sensitive pen ink as compact PDF: the stroke's centre line, drawn
 * with round caps and joins, split into runs wherever the pressure-based width
 * changes by more than one step. Each run starts where the previous ended, and
 * the round caps hide the joins. About 1 operator per point, versus ~10 for
 * the circle-and-hull outline the screen uses, so pages stay small.
 */
function penLineOps(s: Stroke, r: number, g: number, b: number): PDFOperator[] {
  const dense = smoothPoints(s.points, Math.max(1, s.width * 0.5));
  const step = Math.max(0.05, s.width * 0.08);
  const widthAt = (pressure: number) => Math.max(step, Math.round((2 * radiusAt('pen', s.width, pressure)) / step) * step);
  const ops: PDFOperator[] = [setStrokingRgbColor(r, g, b), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round)];
  let width = widthAt(dense[0]!.pressure);
  ops.push(setLineWidth(q(width)), moveTo(q(dense[0]!.x), q(dense[0]!.y)));
  for (let i = 1; i < dense.length; i++) {
    const p = dense[i]!;
    ops.push(lineTo(q(p.x), q(p.y)));
    const next = widthAt(p.pressure);
    if (next !== width && i < dense.length - 1) {
      ops.push(strokePath(), setLineWidth(q(next)), moveTo(q(p.x), q(p.y)));
      width = next;
    }
  }
  ops.push(strokePath());
  return ops;
}

/** Circle as four cubic Béziers, wound the same way as the capsule hulls. */
function circleOps({ x, y, r }: Circle): PDFOperator[] {
  const k = 0.5522847498 * r;
  return [
    moveTo(x + r, y),
    appendBezierCurve(x + r, y + k, x + k, y + r, x, y + r),
    appendBezierCurve(x - k, y + r, x - r, y + k, x - r, y),
    appendBezierCurve(x - r, y - k, x - k, y - r, x, y - r),
    appendBezierCurve(x + k, y - r, x + r, y - k, x + r, y),
    closePath(),
  ];
}

function templateOps(page: Page): PDFOperator[] {
  if (page.background.kind !== 'template') return [];
  const g = templateGeometry(page.background.template, page.width, page.height);
  const ops: PDFOperator[] = [];
  const lineStyle = page.background.template === 'grid' ? TEMPLATE_STYLE.grid : TEMPLATE_STYLE.line;
  const rule = (lines: typeof g.lines, color: string, width: number) => {
    if (!lines.length) return;
    ops.push(setStrokingRgbColor(...hexToRgb(color)), setLineWidth(width), setLineCap(LineCapStyle.Butt));
    for (const [x1, y1, x2, y2] of lines) ops.push(moveTo(x1, y1), lineTo(x2, y2));
    ops.push(strokePath());
  };
  rule(g.lines, lineStyle.color, lineStyle.width);
  rule(g.accentLines, TEMPLATE_STYLE.accent.color, TEMPLATE_STYLE.accent.width);
  if (g.dots.length) {
    ops.push(setFillingRgbColor(...hexToRgb(TEMPLATE_STYLE.dot.color)));
    for (const d of g.dots) append(ops, circleOps({ x: d.x, y: d.y, r: TEMPLATE_STYLE.dot.radius }));
    ops.push(fill());
  }
  return ops;
}

/** "#rgb" or "#rrggbb" -> [r, g, b] in 0..1. Unknown input falls back to black. */
export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.replace(/(.)/g, '$1$1');
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0];
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
