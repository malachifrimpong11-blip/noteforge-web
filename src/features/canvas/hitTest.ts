import { newId } from '../../models/ids';
import { strokeBounds } from '../../models/strokeCodec';
import type { Id, Rect, Stroke, StrokePoint } from '../../models/types';
import type { Point } from './camera';
import { radiusAt } from './strokeGeometry';

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

function inflate(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by };
}

function segmentBounds(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

/** Half the drawn thickness of a stroke at a given point. */
function halfWidth(stroke: Stroke, p: StrokePoint): number {
  return radiusAt(stroke.tool, stroke.width, p.pressure);
}

/**
 * Whether an eraser swept from `a` to `b` with `radius` touches the stroke's ink.
 * Both are in page space. Uses the bounding box to skip most strokes cheaply.
 */
export function strokeHitBySweep(stroke: Stroke, a: Point, b: Point, radius: number): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  const reach = radius + stroke.width * 1.5;
  if (!overlaps(inflate(strokeBounds(pts, 0), reach), segmentBounds(a, b))) return false;
  if (pts.length === 1) return distToSegment(pts[0]!, a, b) <= radius + halfWidth(stroke, pts[0]!);
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const q = pts[i + 1]!;
    const hw = Math.max(halfWidth(stroke, p), halfWidth(stroke, q));
    if (segmentDistance(p, q, a, b) <= radius + hw) return true;
  }
  return false;
}

/** Inserts points so no segment is longer than `spacing`, so erasing can cut mid-segment. */
export function resample(points: readonly StrokePoint[], spacing: number): StrokePoint[] {
  if (points.length < 2) return [...points];
  const out: StrokePoint[] = [points[0]!];
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    const steps = Math.min(256, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / spacing));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push({
        x: p.x + (q.x - p.x) * t,
        y: p.y + (q.y - p.y) * t,
        pressure: p.pressure + (q.pressure - p.pressure) * t,
        t: p.t + (q.t - p.t) * t,
      });
    }
    out.push(q);
  }
  return out;
}

/**
 * Pixel eraser: removes the part of a stroke under an eraser swept from `a` to
 * `b`. Returns the surviving pieces as new strokes (new ids, same style, same
 * audio link and point timestamps so audio sync still works), or null if the
 * eraser missed. An empty array means the stroke was erased completely.
 */
export function eraseFromStroke(
  stroke: Stroke,
  a: Point,
  b: Point,
  radius: number,
  makeId: () => Id = newId,
): Stroke[] | null {
  if (!strokeHitBySweep(stroke, a, b, radius)) return null;
  const dense = resample(stroke.points, Math.max(0.5, radius / 2));
  const pieces: StrokePoint[][] = [];
  let run: StrokePoint[] = [];
  for (const p of dense) {
    if (distToSegment(p, a, b) <= radius + halfWidth(stroke, p) * 0.5) {
      if (run.length) pieces.push(run);
      run = [];
    } else {
      run.push(p);
    }
  }
  if (run.length) pieces.push(run);
  return pieces
    .filter((pts) => pts.length >= 2)
    .map((points) => ({ ...stroke, id: makeId(), points }));
}

/** Ray-casting point-in-polygon test. */
export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Strokes with at least half of their points inside the lasso polygon. */
export function strokesInLasso(strokes: readonly Stroke[], lasso: readonly Point[]): Id[] {
  if (lasso.length < 3) return [];
  const box = strokeBounds(lasso.map((p) => ({ ...p, pressure: 0, t: 0 })), 0);
  return strokes
    .filter((s) => {
      if (s.points.length === 0 || !overlaps(strokeBounds(s.points, 0), box)) return false;
      const inside = s.points.filter((p) => pointInPolygon(p, lasso)).length;
      return inside / s.points.length >= 0.5;
    })
    .map((s) => s.id);
}

export function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  return { ...stroke, points: stroke.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) };
}

/** Union of the strokes' ink bounds (including width), or null for no strokes. */
export function strokesBounds(strokes: readonly Stroke[]): Rect | null {
  let r: Rect | null = null;
  for (const s of strokes) {
    if (s.points.length === 0) continue;
    const b = strokeBounds(s.points, s.tool === 'pen' ? s.width * 1.7 : s.width);
    r = r ? unionRect(r, b) : b;
  }
  return r;
}

export function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
