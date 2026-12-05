import type { InkTool, StrokePoint } from '../../models/types';
import type { Point } from './camera';

export interface Circle {
  x: number;
  y: number;
  r: number;
}

/**
 * Radius for a pen point. `width` is the nominal width at medium pressure, so a
 * light touch draws ~0.3x and a hard press ~1.7x. Other tools ignore pressure.
 */
export function radiusAt(tool: InkTool, width: number, pressure: number): number {
  if (tool !== 'pen') return width / 2;
  const p = Math.min(1, Math.max(0, pressure));
  return (width / 2) * (0.3 + 1.4 * p);
}

/**
 * Fingers and mice report no real pressure, so fake a pen feel from speed:
 * slow strokes are heavier, fast ones lighter. Smoothed to avoid jitter.
 */
export function syntheticPressure(previous: number, speedPxPerMs: number): number {
  const target = Math.min(0.7, Math.max(0.3, 0.7 - speedPxPerMs * 0.12));
  return previous + (target - previous) * 0.3;
}

/** Light exponential smoothing for incoming pen positions (removes hand jitter, adds little lag). */
export function smoothInput(prev: StrokePoint | undefined, next: StrokePoint, amount = 0.25): StrokePoint {
  if (!prev) return next;
  return {
    ...next,
    x: prev.x + (next.x - prev.x) * (1 - amount),
    y: prev.y + (next.y - prev.y) * (1 - amount),
  };
}

/** Drops points closer than `minDistance` to the previously kept one. Always keeps the last point. */
export function dedupePoints(points: readonly StrokePoint[], minDistance: number): StrokePoint[] {
  if (points.length <= 2) return [...points];
  const out: StrokePoint[] = [points[0]!];
  const min2 = minDistance * minDistance;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const last = out[out.length - 1]!;
    if ((p.x - last.x) ** 2 + (p.y - last.y) ** 2 >= min2) out.push(p);
  }
  out.push(points[points.length - 1]!);
  return out;
}

/**
 * Catmull-Rom subdivision so sparse input (a mouse at 60Hz, a fast finger)
 * still renders as a smooth curve. Segments longer than `maxSegment` get
 * interpolated points; pressure and time are interpolated linearly.
 */
export function smoothPoints(points: readonly StrokePoint[], maxSegment: number): StrokePoint[] {
  if (points.length < 3) return [...points];
  const out: StrokePoint[] = [points[0]!];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.min(32, Math.ceil(len / maxSegment));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({
        x: cr(p0.x, p1.x, p2.x, p3.x),
        y: cr(p0.y, p1.y, p2.y, p3.y),
        pressure: p1.pressure + (p2.pressure - p1.pressure) * t,
        t: p1.t + (p2.t - p1.t) * t,
      });
    }
    out.push(p2);
  }
  return out;
}

/**
 * Outer tangent hull of two circles, as a quad wound clockwise on screen (positive
 * shoelace area with y pointing down). Returns null when one circle contains the
 * other, in which case the circles alone cover the segment.
 *
 * Pen strokes are drawn as the union of a circle at every point plus these
 * hulls. Every sub-path shares the same winding, so a nonzero fill unions them
 * without gaps or holes, however sharply the stroke turns or changes width.
 */
export function capsuleHull(a: Circle, b: Circle): Point[] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d <= Math.abs(a.r - b.r) || d === 0) return null;
  const theta = Math.atan2(dy, dx);
  const phi = Math.acos((a.r - b.r) / d);
  const quad: Point[] = [
    { x: a.x + a.r * Math.cos(theta + phi), y: a.y + a.r * Math.sin(theta + phi) },
    { x: b.x + b.r * Math.cos(theta + phi), y: b.y + b.r * Math.sin(theta + phi) },
    { x: b.x + b.r * Math.cos(theta - phi), y: b.y + b.r * Math.sin(theta - phi) },
    { x: a.x + a.r * Math.cos(theta - phi), y: a.y + a.r * Math.sin(theta - phi) },
  ];
  return signedArea(quad) < 0 ? quad.reverse() : quad;
}

/** Shoelace area; positive = clockwise on a y-down screen. */
export function signedArea(poly: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    sum += p.x * q.y - q.x * p.y;
  }
  return sum / 2;
}

/** Dense circles describing a pen stroke's outline, ready for rendering. */
export function penCircles(points: readonly StrokePoint[], width: number): Circle[] {
  const dense = smoothPoints(points, Math.max(0.75, width * 0.35));
  return dense.map((p) => ({ x: p.x, y: p.y, r: radiusAt('pen', width, p.pressure) }));
}
