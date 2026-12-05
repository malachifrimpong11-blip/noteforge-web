import { describe, expect, it } from 'vitest';
import type { Stroke, StrokePoint } from '../../models/types';
import { reasonForMediaError, recordingUnavailableReason } from './AudioRecorder';
import { RecordingClock } from './clock';
import { baseMimeType, fileExtension, pickRecorderMimeType } from './mime';
import {
  audioStrokeAt,
  buildTimeline,
  formatClock,
  makeOpacityFn,
  opacityAt,
  pageAt,
  SEEK_LEAD_MS,
  seekTarget,
  strokeTiming,
  timelineMarkers,
  UPCOMING_OPACITY,
} from './sync';

describe('MIME type detection', () => {
  it('prefers MP4/AAC, then WebM/Opus, then the browser default', () => {
    const safari = (t: string) => t.startsWith('audio/mp4');
    const chrome = (t: string) => t.startsWith('audio/webm');
    const firefox = (t: string) => t === 'audio/ogg;codecs=opus';
    expect(pickRecorderMimeType(safari)).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(pickRecorderMimeType(chrome)).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMimeType(firefox)).toBe('audio/ogg;codecs=opus');
    expect(pickRecorderMimeType(() => false)).toBe('');
  });

  it('survives engines that throw for unknown types', () => {
    expect(
      pickRecorderMimeType((t) => {
        if (t.startsWith('audio/mp4')) throw new Error('nope');
        return t === 'audio/webm';
      }),
    ).toBe('audio/webm');
  });

  it('derives base types and file extensions', () => {
    expect(baseMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(fileExtension('audio/mp4;codecs=mp4a.40.2')).toBe('m4a');
    expect(fileExtension('audio/webm')).toBe('webm');
    expect(fileExtension('application/x-unknown')).toBe('audio');
  });
});

describe('recording clock', () => {
  it('counts recorded time and excludes pauses, like MediaRecorder', () => {
    const c = new RecordingClock();
    expect(c.elapsed(0)).toBe(0);
    c.start(1000);
    expect(c.elapsed(3000)).toBe(2000);
    c.pause(3000);
    expect(c.paused).toBe(true);
    expect(c.elapsed(9000)).toBe(2000); // frozen while paused
    c.resume(9000);
    expect(c.elapsed(10_000)).toBe(3000);
    c.pause(10_000);
    c.pause(11_000); // double pause is ignored
    c.resume(12_000);
    expect(c.elapsed(13_000)).toBe(4000);
  });

  it('freezes on stop, including when stopped while paused', () => {
    const c = new RecordingClock();
    c.start(0);
    c.pause(5000);
    c.stop(8000);
    expect(c.running).toBe(false);
    expect(c.elapsed(60_000)).toBe(5000);
  });
});

describe('recorder errors', () => {
  it('explains why recording is unavailable before asking for the mic', () => {
    expect(recordingUnavailableReason({ isSecureContext: false, hasGetUserMedia: true, hasMediaRecorder: true })).toBe('insecure');
    expect(recordingUnavailableReason({ isSecureContext: true, hasGetUserMedia: false, hasMediaRecorder: true })).toBe('unsupported');
    expect(recordingUnavailableReason({ isSecureContext: true, hasGetUserMedia: true, hasMediaRecorder: false })).toBe('unsupported');
    expect(recordingUnavailableReason({ isSecureContext: true, hasGetUserMedia: true, hasMediaRecorder: true })).toBeNull();
  });

  it('maps getUserMedia failures to reasons', () => {
    expect(reasonForMediaError(new DOMException('x', 'NotAllowedError'))).toBe('denied');
    expect(reasonForMediaError(new DOMException('x', 'NotFoundError'))).toBe('no-device');
    expect(reasonForMediaError(new DOMException('x', 'NotReadableError'))).toBe('busy');
    expect(reasonForMediaError(new Error('?'))).toBe('failed');
    expect(reasonForMediaError(null)).toBe('failed');
  });
});

const pts = (...ts: number[]): StrokePoint[] => ts.map((t, i) => ({ x: i * 10, y: 0, pressure: 0.5, t }));

const stroke = (id: string, pageId: string, audio: Stroke['audio'], points = pts(0, 400)): Stroke => ({
  id,
  pageId,
  documentId: 'd',
  tool: 'pen',
  color: '#000',
  width: 2,
  points,
  audio,
  createdAt: 0,
});

describe('stroke/audio sync', () => {
  const a = stroke('a', 'p1', { clipId: 'c1', offsetMs: 1000 });
  const b = stroke('b', 'p1', { clipId: 'c1', offsetMs: 5000 }, pts(0, 200, 900));
  const c = stroke('c', 'p2', { clipId: 'c1', offsetMs: 9000 });
  const other = stroke('o', 'p1', { clipId: 'c2', offsetMs: 0 });
  const plain = stroke('n', 'p1', null);

  it('derives each stroke’s span in its clip from offset + point times', () => {
    expect(strokeTiming(b)).toEqual({ id: 'b', pageId: 'p1', clipId: 'c1', start: 5000, end: 5900 });
    expect(strokeTiming(plain)).toBeNull();
  });

  it('builds a per-clip timeline in writing order', () => {
    expect(buildTimeline([c, plain, a, other, b], 'c1').map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('fades or hides ink not yet written at the playhead (audio-to-ink)', () => {
    const tl = buildTimeline([a, b, c], 'c1');
    const dim = makeOpacityFn(tl, 6000, 'dim');
    expect(dim(a)).toBe(1);
    expect(dim(b)).toBe(1); // started before the playhead
    expect(dim(c)).toBe(UPCOMING_OPACITY.dim);
    expect(dim(other)).toBe(1); // other clips untouched
    expect(dim(plain)).toBe(1);
    expect(makeOpacityFn(tl, 6000, 'hide')(c)).toBe(0);
    expect(makeOpacityFn(tl, 6000, 'off')(c)).toBe(1);
    expect(opacityAt(undefined, 0, 'hide')).toBe(1);
  });

  it('finds the page being written at the playhead (follow-along)', () => {
    const tl = buildTimeline([a, b, c], 'c1');
    expect(pageAt(tl, 500)).toBeNull();
    expect(pageAt(tl, 1000)).toBe('p1');
    expect(pageAt(tl, 8999)).toBe('p1');
    expect(pageAt(tl, 9000)).toBe('p2');
    expect(pageAt(tl, 1e9)).toBe('p2');
  });

  it('seeks to the earliest selected stroke with a lead-in (ink-to-audio)', () => {
    expect(seekTarget([c, b])).toEqual({ clipId: 'c1', offsetMs: 5000 - SEEK_LEAD_MS });
    expect(seekTarget([a])).toEqual({ clipId: 'c1', offsetMs: 0 }); // clamped at the start
    expect(seekTarget([other, c], 'c1')).toEqual({ clipId: 'c1', offsetMs: 9000 - SEEK_LEAD_MS });
    expect(seekTarget([plain])).toBeNull();
  });

  it('finds audio-linked ink under a tap, ignoring ink without audio', () => {
    const linked = stroke('l', 'p1', { clipId: 'c1', offsetMs: 0 }, pts(0, 10));
    expect(audioStrokeAt([linked, plain], { x: 5, y: 1 }, 4)?.id).toBe('l');
    expect(audioStrokeAt([plain], { x: 5, y: 1 }, 4)).toBeNull();
    expect(audioStrokeAt([linked], { x: 5, y: 40 }, 4)).toBeNull();
  });

  it('places scrubber ticks where ink was written, merging close ones', () => {
    const tl = buildTimeline([a, b, c], 'c1');
    expect(timelineMarkers(tl, 10_000, 10)).toEqual([0.1, 0.5, 0.9]);
    expect(timelineMarkers(tl, 10_000, 1)).toEqual([0, 1]);
    expect(timelineMarkers(tl, 0)).toEqual([]);
  });

  it('formats clock times', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(61_500)).toBe('1:01');
    expect(formatClock(3_725_000)).toBe('1:02:05');
    expect(formatClock(-5)).toBe('0:00');
  });
});
