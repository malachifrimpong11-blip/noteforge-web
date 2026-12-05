import { describe, expect, it } from 'vitest';
import type { Stroke, StrokePoint } from '../../models/types';
import { applyChange, diffStrokes, History, inverseChange } from './history';
import { pointerRole, PALM_GRACE_MS, tapShortcut, type PolicyInput } from './inputPolicy';
import {
  capsuleHull,
  dedupePoints,
  penCircles,
  radiusAt,
  signedArea,
  smoothPoints,
  syntheticPressure,
} from './strokeGeometry';
import { templateGeometry } from './templates';

const pt = (x: number, y: number, pressure = 0.5, t = 0): StrokePoint => ({ x, y, pressure, t });

describe('stroke geometry', () => {
  it('maps pressure to pen width, nominal width at medium pressure', () => {
    expect(radiusAt('pen', 2, 0.5)).toBeCloseTo(1);
    expect(radiusAt('pen', 2, 0)).toBeCloseTo(0.3);
    expect(radiusAt('pen', 2, 1)).toBeCloseTo(1.7);
    expect(radiusAt('pen', 2, 5)).toBeCloseTo(1.7); // clamped
    expect(radiusAt('monoline', 3, 0.1)).toBe(1.5);
    expect(radiusAt('highlighter', 14, 1)).toBe(7);
  });

  it('fakes lighter pressure for faster finger/mouse strokes', () => {
    let slow = 0.5;
    let fast = 0.5;
    for (let i = 0; i < 30; i++) {
      slow = syntheticPressure(slow, 0.05);
      fast = syntheticPressure(fast, 3);
    }
    expect(slow).toBeGreaterThan(fast);
    expect(fast).toBeGreaterThanOrEqual(0.3);
    expect(slow).toBeLessThanOrEqual(0.7);
  });

  it('dedupes near-duplicate points but keeps both ends', () => {
    const pts = [pt(0, 0), pt(0.1, 0), pt(0.2, 0), pt(5, 0), pt(5.05, 0)];
    expect(dedupePoints(pts, 1).map((p) => p.x)).toEqual([0, 5, 5.05]);
  });

  it('subdivides sparse input with Catmull-Rom, passing through the input points', () => {
    const pts = [pt(0, 0, 0.2, 0), pt(10, 0, 0.4, 10), pt(20, 10, 0.6, 20)];
    const dense = smoothPoints(pts, 2);
    expect(dense.length).toBeGreaterThan(pts.length);
    for (const p of pts) expect(dense).toContainEqual(p);
    for (let i = 1; i < dense.length; i++) {
      expect(Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y)).toBeLessThan(3);
    }
    // Times stay monotonic so audio sync still works on the rendered curve.
    expect(dense.every((p, i) => i === 0 || p.t >= dense[i - 1]!.t)).toBe(true);
  });

  it('builds capsule hulls with one consistent winding, whatever the direction', () => {
    const dirs = [
      [10, 0],
      [-10, 0],
      [0, 10],
      [7, -7],
    ];
    for (const [dx, dy] of dirs) {
      const hull = capsuleHull({ x: 0, y: 0, r: 2 }, { x: dx!, y: dy!, r: 4 })!;
      expect(hull).toHaveLength(4);
      expect(signedArea(hull)).toBeGreaterThan(0);
    }
    // A circle swallowed by its neighbour needs no hull.
    expect(capsuleHull({ x: 0, y: 0, r: 5 }, { x: 1, y: 0, r: 1 })).toBeNull();
  });

  it('produces dense circles sized by pressure for the pen outline', () => {
    const circles = penCircles([pt(0, 0, 0), pt(30, 0, 1)], 2);
    expect(circles.length).toBeGreaterThanOrEqual(2);
    expect(circles[0]!.r).toBeLessThan(circles[circles.length - 1]!.r);
  });
});

describe('templates', () => {
  it('rules lined paper below the header with a margin line', () => {
    const g = templateGeometry('lined', 612, 792);
    expect(g.lines[0]).toEqual([0, 72, 612, 72]);
    expect(g.lines.every(([, y]) => y < 792)).toBe(true);
    expect(g.accentLines).toHaveLength(1);
  });

  it('centres grids and dot grids on the page', () => {
    const grid = templateGeometry('grid', 612, 792);
    const xs = grid.lines.filter(([x1, , x2]) => x1 === x2).map(([x]) => x);
    expect(xs[0]).toBeCloseTo(612 - xs[xs.length - 1]!);
    const dots = templateGeometry('dot-grid', 612, 792).dots;
    expect(dots.length).toBeGreaterThan(1000);
    expect(templateGeometry('blank', 612, 792)).toEqual({ lines: [], accentLines: [], dots: [] });
  });
});

const stroke = (id: string, createdAt: number, color = '#000'): Stroke => ({
  id,
  pageId: 'p',
  documentId: 'd',
  tool: 'pen',
  color,
  width: 2,
  points: [pt(0, 0)],
  audio: null,
  createdAt,
});

describe('history', () => {
  const a = stroke('a', 1);
  const b = stroke('b', 2);
  const c = stroke('c', 3);

  it('applies changes in drawing order', () => {
    expect(applyChange([a, c], { put: [b] }).map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(applyChange([a, b, c], { remove: ['b'], put: [{ ...a, color: 'red' }] })).toEqual([
      { ...a, color: 'red' },
      c,
    ]);
  });

  it('applies very large edits (e.g. a lasso over a whole dense page) without overflowing the stack', () => {
    const many = Array.from({ length: 100_000 }, (_, i) => stroke(`m${i}`, i));
    expect(applyChange([], { put: many })).toHaveLength(100_000);
  });

  it('inverts adds, removes and replacements', () => {
    const before = [a, b];
    const change = { put: [c, { ...a, color: 'red' }], remove: ['b'] };
    const after = applyChange(before, change);
    const undo = inverseChange(before, change);
    expect(applyChange(after, undo)).toEqual(before);
  });

  it('diffs two versions of a page (used for erase gestures)', () => {
    const pieces = [stroke('b1', 2), stroke('b2', 2)];
    const diff = diffStrokes([a, b], [a, ...pieces]);
    expect(diff.remove).toEqual(['b']);
    expect(diff.put?.map((s) => s.id)).toEqual(['b1', 'b2']);
  });

  it('undoes and redoes in order, and a new edit clears redo', () => {
    const h = new History();
    h.record('p', { put: [a] }, { remove: ['a'] });
    h.record('p', { put: [b] }, { remove: ['b'] });
    expect(h.undo()).toEqual({ pageId: 'p', change: { remove: ['b'] } });
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toEqual({ pageId: 'p', change: { put: [b] } });
    h.undo();
    h.record('p', { put: [c] }, { remove: ['c'] });
    expect(h.canRedo).toBe(false);
    expect(h.undo()?.change).toEqual({ remove: ['c'] });
    expect(h.undo()?.change).toEqual({ remove: ['a'] });
    expect(h.undo()).toBeNull();
  });

  it('ignores empty edits, caps its size and forgets deleted pages', () => {
    const h = new History(2);
    h.record('p', {}, {});
    expect(h.canUndo).toBe(false);
    h.record('p', { put: [a] }, { remove: ['a'] });
    h.record('q', { put: [b] }, { remove: ['b'] });
    h.record('p', { put: [c] }, { remove: ['c'] });
    h.dropPage('p');
    expect(h.undo()?.pageId).toBe('q');
    expect(h.undo()).toBeNull();
  });
});

describe('input policy', () => {
  const base: PolicyInput = {
    pointerType: 'touch',
    button: 0,
    penOnly: true,
    penDown: false,
    msSincePenUp: Infinity,
    otherTouches: 0,
  };

  it('always draws with the pen', () => {
    expect(pointerRole({ ...base, pointerType: 'pen' })).toBe('tool');
    expect(pointerRole({ ...base, pointerType: 'pen', penOnly: false })).toBe('tool');
  });

  it('uses fingers to navigate in pen-only mode', () => {
    expect(pointerRole(base)).toBe('navigate');
  });

  it('lets one finger draw in finger mode, and a second finger navigate', () => {
    expect(pointerRole({ ...base, penOnly: false })).toBe('tool');
    expect(pointerRole({ ...base, penOnly: false, otherTouches: 1 })).toBe('navigate');
  });

  it('rejects palms while the pen is down or just lifted', () => {
    expect(pointerRole({ ...base, penDown: true })).toBe('ignore');
    expect(pointerRole({ ...base, penOnly: false, penDown: true })).toBe('ignore');
    expect(pointerRole({ ...base, msSincePenUp: PALM_GRACE_MS - 1 })).toBe('ignore');
    expect(pointerRole({ ...base, msSincePenUp: PALM_GRACE_MS + 1 })).toBe('navigate');
  });

  it('draws with the left mouse button and pans with the others', () => {
    expect(pointerRole({ ...base, pointerType: 'mouse' })).toBe('tool');
    expect(pointerRole({ ...base, pointerType: 'mouse', button: 1 })).toBe('navigate');
  });

  it('recognises quick two- and three-finger taps only', () => {
    expect(tapShortcut(2, 120, 3)).toBe('undo');
    expect(tapShortcut(3, 200, 0)).toBe('redo');
    expect(tapShortcut(1, 100, 0)).toBeNull();
    expect(tapShortcut(2, 500, 0)).toBeNull(); // too slow: a hold, not a tap
    expect(tapShortcut(2, 100, 40)).toBeNull(); // moved: a pan or pinch
  });
});
