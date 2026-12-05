import type { Id, Stroke } from '../../models/types';
import type { Point } from '../canvas/camera';
import { strokeHitBySweep } from '../canvas/hitTest';

/**
 * Stroke <-> audio synchronisation.
 *
 * A stroke written while recording has `audio = { clipId, offsetMs }` (the clip
 * position when the pen touched down) and per-point `t` (ms since touch-down).
 * So the stroke spans [offsetMs, offsetMs + lastPoint.t] in its clip.
 */
export interface StrokeTiming {
  id: Id;
  pageId: Id;
  clipId: Id;
  start: number;
  end: number;
}

export type SyncMode = 'dim' | 'hide' | 'off';

/** Opacity of ink not yet written at the current playback time, per mode. */
export const UPCOMING_OPACITY: Record<SyncMode, number> = { dim: 0.18, hide: 0, off: 1 };

/** Jumping to ink starts playback a little earlier so you hear the lead-in. */
export const SEEK_LEAD_MS = 1500;

export function strokeTiming(stroke: Stroke): StrokeTiming | null {
  if (!stroke.audio) return null;
  const last = stroke.points[stroke.points.length - 1];
  const start = stroke.audio.offsetMs;
  return { id: stroke.id, pageId: stroke.pageId, clipId: stroke.audio.clipId, start, end: start + (last?.t ?? 0) };
}

/** Timings of every stroke written during `clipId`, ordered by when they were written. */
export function buildTimeline(strokes: readonly Stroke[], clipId: Id): StrokeTiming[] {
  return strokes
    .map(strokeTiming)
    .filter((t): t is StrokeTiming => t !== null && t.clipId === clipId)
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Per-stroke opacity at playback time `currentMs`. Ink already written (or being
 * written) is fully visible; later ink is dimmed or hidden; ink from other
 * clips or with no audio is untouched.
 */
export function opacityAt(timing: StrokeTiming | undefined, currentMs: number, mode: SyncMode): number {
  if (!timing || mode === 'off') return 1;
  return timing.start <= currentMs ? 1 : UPCOMING_OPACITY[mode];
}

export function makeOpacityFn(
  timeline: readonly StrokeTiming[],
  currentMs: number,
  mode: SyncMode,
): (stroke: Stroke) => number {
  const byId = new Map(timeline.map((t) => [t.id, t]));
  return (stroke) => opacityAt(byId.get(stroke.id), currentMs, mode);
}

/** Page of the most recent stroke started at or before `currentMs` (for follow-along), or null. */
export function pageAt(timeline: readonly StrokeTiming[], currentMs: number): Id | null {
  let lo = 0;
  let hi = timeline.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid]!.start <= currentMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found >= 0 ? timeline[found]!.pageId : null;
}

/** Where to start playback for these strokes: the earliest one with audio, minus the lead-in. */
export function seekTarget(strokes: readonly Stroke[], preferClipId?: Id | null): { clipId: Id; offsetMs: number } | null {
  const timed = strokes.map(strokeTiming).filter((t): t is StrokeTiming => t !== null);
  if (!timed.length) return null;
  const preferred = preferClipId ? timed.filter((t) => t.clipId === preferClipId) : [];
  const pool = preferred.length ? preferred : timed;
  const first = pool.reduce((a, b) => (b.start < a.start ? b : a));
  return { clipId: first.clipId, offsetMs: Math.max(0, first.start - SEEK_LEAD_MS) };
}

/** Audio-linked stroke under a page point (most recently drawn wins), or null. */
export function audioStrokeAt(strokes: readonly Stroke[], p: Point, radius: number): Stroke | null {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i]!;
    if (s.audio && strokeHitBySweep(s, p, p, radius)) return s;
  }
  return null;
}

/** Scrubber tick positions (0..1) where ink was written, merged into at most `buckets` ticks. */
export function timelineMarkers(timeline: readonly StrokeTiming[], durationMs: number, buckets = 120): number[] {
  if (durationMs <= 0) return [];
  const set = new Set<number>();
  for (const t of timeline) set.add(Math.min(buckets, Math.max(0, Math.round((t.start / durationMs) * buckets))));
  return [...set].sort((a, b) => a - b).map((b) => b / buckets);
}

/** "m:ss", or "h:mm:ss" from an hour. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
