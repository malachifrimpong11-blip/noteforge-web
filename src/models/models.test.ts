import { describe, expect, it, vi } from 'vitest';
import { newId } from './ids';
import { pageDimensions } from './paper';
import {
  decodePoints,
  encodePoints,
  POINT_STRIDE,
  recordToStroke,
  strokeBounds,
  strokeToRecord,
} from './strokeCodec';
import type { Stroke, StrokePoint } from './types';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('newId', () => {
  it('returns unique v4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 200 }, newId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });

  it('falls back to getRandomValues outside secure contexts', () => {
    // Shadow the prototype method with an own property, as in an insecure context.
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    const getRandomValues = vi.spyOn(globalThis.crypto, 'getRandomValues');
    try {
      expect(newId()).toMatch(UUID_V4);
      expect(getRandomValues).toHaveBeenCalled();
    } finally {
      getRandomValues.mockRestore();
      delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
    }
    expect(typeof globalThis.crypto.randomUUID).toBe('function');
  });
});

describe('pageDimensions', () => {
  it('uses PDF points and swaps axes for landscape', () => {
    expect(pageDimensions({ size: 'letter', orientation: 'portrait' })).toEqual({ width: 612, height: 792 });
    expect(pageDimensions({ size: 'letter', orientation: 'landscape' })).toEqual({ width: 792, height: 612 });
    const a4 = pageDimensions({ size: 'a4', orientation: 'portrait' });
    expect(a4.height / a4.width).toBeCloseTo(Math.SQRT2, 3);
  });
});

describe('stroke serialization', () => {
  const points: StrokePoint[] = [
    { x: 10.5, y: 20.25, pressure: 0.3, t: 0 },
    { x: 11.125, y: 22, pressure: 0.6, t: 8 },
    { x: 15, y: 30.75, pressure: 1, t: 33 },
  ];

  it('round-trips points through the packed format', () => {
    const packed = encodePoints(points);
    expect(packed).toBeInstanceOf(Float32Array);
    expect(packed.length).toBe(points.length * POINT_STRIDE);
    const decoded = decodePoints(packed);
    decoded.forEach((p, i) => {
      const src = points[i]!;
      expect(p.x).toBeCloseTo(src.x, 4);
      expect(p.y).toBeCloseTo(src.y, 4);
      expect(p.pressure).toBeCloseTo(src.pressure, 5);
      expect(p.t).toBe(src.t);
    });
  });

  it('keeps millisecond precision for long strokes', () => {
    const t = 3_600_000 + 7; // an hour-long press still resolves to the ms
    expect(decodePoints(encodePoints([{ x: 0, y: 0, pressure: 0, t }]))[0]?.t).toBe(t);
  });

  it('rejects corrupt packed data', () => {
    expect(() => decodePoints(new Float32Array(5))).toThrow(/Corrupt stroke data/);
  });

  it('computes padded bounds', () => {
    expect(strokeBounds(points, 2)).toEqual({ x: 9.5, y: 19.25, width: 6.5, height: 12.5 });
    expect(strokeBounds([], 4)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('round-trips a stroke and its audio link through a record', () => {
    const stroke: Stroke = {
      id: 's1',
      pageId: 'p1',
      documentId: 'd1',
      tool: 'highlighter',
      color: '#ffd60a',
      width: 12,
      points,
      audio: { clipId: 'c1', offsetMs: 4250 },
      createdAt: 1,
    };
    const record = strokeToRecord(stroke);
    expect(record.audioClipId).toBe('c1');
    expect(record.audioOffsetMs).toBe(4250);
    const back = recordToStroke(record);
    expect(back.audio).toEqual({ clipId: 'c1', offsetMs: 4250 });
    expect(back.points).toHaveLength(3);
    expect(recordToStroke(strokeToRecord({ ...stroke, audio: null })).audio).toBeNull();
  });
});
