import { describe, expect, it } from 'vitest';
import type { Stroke, StrokePoint } from '../../models/types';
import {
  distToSegment,
  eraseFromStroke,
  pointInPolygon,
  resample,
  segmentDistance,
  strokeHitBySweep,
  strokesBounds,
  strokesInLasso,
  translateStroke,
} from './hitTest';

const pt = (x: number, y: number, t = 0): StrokePoint => ({ x, y, pressure: 0.5, t });

const stroke = (id: string, points: StrokePoint[], over: Partial<Stroke> = {}): Stroke => ({
  id,
  pageId: 'p',
  documentId: 'd',
  tool: 'monoline',
  color: '#000',
  width: 2,
  points,
  audio: null,
  createdAt: 0,
  ...over,
});

/** Horizontal line from (0, y) to (100, y), one point every 10pt, t = x * 10ms. */
const line = (id: string, y = 0, over: Partial<Stroke> = {}) =>
  stroke(id, Array.from({ length: 11 }, (_, i) => pt(i * 10, y, i * 100)), over);

describe('distances', () => {
  it('measures point-to-segment distance, clamping to the ends', () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
    expect(distToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5);
  });

  it('is zero for crossing segments', () => {
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(0);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBe(5);
  });
});

describe('stroke eraser', () => {
  it('hits strokes the eraser sweeps across, including fast sweeps that skip over the line', () => {
    const s = line('a', 50);
    // One move event jumps from above to below the line: still a hit.
    expect(strokeHitBySweep(s, { x: 40, y: 0 }, { x: 40, y: 100 }, 4)).toBe(true);
    expect(strokeHitBySweep(s, { x: 40, y: 0 }, { x: 40, y: 40 }, 4)).toBe(false);
    expect(strokeHitBySweep(s, { x: 40, y: 0 }, { x: 40, y: 46 }, 4)).toBe(true); // within radius + half width
  });
});

describe('pixel eraser', () => {
  it('splits a stroke in two around the eraser and keeps timestamps and audio link', () => {
    const s = line('a', 0, { audio: { clipId: 'c', offsetMs: 5000 } });
    let n = 0;
    const pieces = eraseFromStroke(s, { x: 50, y: -10 }, { x: 50, y: 10 }, 5, () => `new-${++n}`)!;
    expect(pieces).toHaveLength(2);
    const [left, right] = pieces;
    expect(left!.id).toBe('new-1');
    expect(Math.max(...left!.points.map((p) => p.x))).toBeLessThan(50 - 5);
    expect(Math.min(...right!.points.map((p) => p.x))).toBeGreaterThan(50 + 5);
    // A point's time still maps to the same moment in the recording.
    const p = right!.points.find((q) => q.x === 80)!;
    expect(p.t).toBe(800);
    expect(right!.audio).toEqual({ clipId: 'c', offsetMs: 5000 });
  });

  it('returns null on a miss and an empty list when the whole stroke is covered', () => {
    const s = line('a');
    expect(eraseFromStroke(s, { x: 0, y: 50 }, { x: 100, y: 50 }, 5)).toBeNull();
    expect(eraseFromStroke(s, { x: -10, y: 0 }, { x: 110, y: 0 }, 5)).toEqual([]);
  });

  it('erasing an end trims the stroke', () => {
    const pieces = eraseFromStroke(line('a'), { x: 100, y: -10 }, { x: 100, y: 10 }, 8)!;
    expect(pieces).toHaveLength(1);
    expect(Math.max(...pieces[0]!.points.map((p) => p.x))).toBeLessThan(92);
  });

  it('resamples long segments so erasing can cut between input points', () => {
    const dense = resample([pt(0, 0, 0), pt(10, 0, 100)], 2.5);
    expect(dense.map((p) => p.x)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(dense.map((p) => p.t)).toEqual([0, 25, 50, 75, 100]);
  });
});

describe('lasso', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];

  it('tests points against a polygon', () => {
    expect(pointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 50 }, square)).toBe(false);
  });

  it('selects strokes with at least half their points inside', () => {
    const inside = stroke('in', [pt(10, 10), pt(20, 20), pt(30, 30)]);
    const mostly = stroke('mostly', [pt(80, 50), pt(90, 50), pt(120, 50)]);
    const outside = stroke('out', [pt(150, 50), pt(160, 50), pt(90, 50)]);
    expect(strokesInLasso([inside, mostly, outside], square)).toEqual(['in', 'mostly']);
    expect(strokesInLasso([inside], square.slice(0, 2))).toEqual([]);
  });

  it('selects a stroke inside a many-point freehand loop', () => {
    const spiral = stroke(
      'spiral',
      Array.from({ length: 80 }, (_, i) => {
        const a = (i / 80) * Math.PI * 4;
        return pt(200 + Math.cos(a) * (5 + i * 0.5), 200 + Math.sin(a) * (5 + i * 0.5));
      }),
    );
    const loop = Array.from({ length: 60 }, (_, i) => {
      const a = (i / 60) * Math.PI * 2;
      return { x: 200 + Math.cos(a) * 80, y: 200 + Math.sin(a) * 60 };
    });
    expect(strokesInLasso([spiral], loop)).toEqual(['spiral']);
  });

  it('translates strokes and measures selection bounds', () => {
    const moved = translateStroke(line('a'), 5, -3);
    expect(moved.points[0]).toMatchObject({ x: 5, y: -3 });
    expect(strokesBounds([moved])).toEqual({ x: 4, y: -4, width: 102, height: 2 });
    expect(strokesBounds([])).toBeNull();
  });
});
