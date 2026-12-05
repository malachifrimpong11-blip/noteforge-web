import type { Id, InkTool, Rect, Stroke, StrokePoint } from './types';

/**
 * Storage format for strokes.
 *
 * A page can hold thousands of strokes with hundreds of points each, so points
 * are packed into one Float32Array (x, y, pressure, t per point) instead of an
 * array of objects. That is ~4x smaller in IndexedDB and much faster to clone.
 * The audio link is flattened so `audioClipId` can be indexed.
 */
export interface StrokeRecord {
  id: Id;
  pageId: Id;
  documentId: Id;
  tool: InkTool;
  color: string;
  width: number;
  /** Packed points, stride POINT_STRIDE. */
  points: Float32Array;
  bbox: Rect;
  audioClipId: Id | null;
  audioOffsetMs: number | null;
  createdAt: number;
}

export const POINT_STRIDE = 4;

export function encodePoints(points: readonly StrokePoint[]): Float32Array {
  const out = new Float32Array(points.length * POINT_STRIDE);
  points.forEach((p, i) => {
    const o = i * POINT_STRIDE;
    out[o] = p.x;
    out[o + 1] = p.y;
    out[o + 2] = p.pressure;
    out[o + 3] = p.t;
  });
  return out;
}

export function decodePoints(packed: Float32Array): StrokePoint[] {
  if (packed.length % POINT_STRIDE !== 0) {
    throw new Error(`Corrupt stroke data: ${packed.length} values is not a multiple of ${POINT_STRIDE}`);
  }
  const points: StrokePoint[] = [];
  for (let o = 0; o < packed.length; o += POINT_STRIDE) {
    points.push({
      x: packed[o] ?? 0,
      y: packed[o + 1] ?? 0,
      pressure: packed[o + 2] ?? 0,
      t: packed[o + 3] ?? 0,
    });
  }
  return points;
}

/** Axis-aligned bounds of the points, padded by half the stroke width. */
export function strokeBounds(points: readonly StrokePoint[], width: number): Rect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = width / 2;
  return { x: minX - pad, y: minY - pad, width: maxX - minX + width, height: maxY - minY + width };
}

export function strokeToRecord(stroke: Stroke): StrokeRecord {
  return {
    id: stroke.id,
    pageId: stroke.pageId,
    documentId: stroke.documentId,
    tool: stroke.tool,
    color: stroke.color,
    width: stroke.width,
    points: encodePoints(stroke.points),
    bbox: strokeBounds(stroke.points, stroke.width),
    audioClipId: stroke.audio?.clipId ?? null,
    audioOffsetMs: stroke.audio?.offsetMs ?? null,
    createdAt: stroke.createdAt,
  };
}

export function recordToStroke(record: StrokeRecord): Stroke {
  return {
    id: record.id,
    pageId: record.pageId,
    documentId: record.documentId,
    tool: record.tool,
    color: record.color,
    width: record.width,
    points: decodePoints(record.points),
    audio:
      record.audioClipId !== null && record.audioOffsetMs !== null
        ? { clipId: record.audioClipId, offsetMs: record.audioOffsetMs }
        : null,
    createdAt: record.createdAt,
  };
}
