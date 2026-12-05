// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioRecorder, RecorderError } from './AudioRecorder';

/** Minimal MediaRecorder stand-in: emits a chunk whenever requestData() or stop() is called. */
class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = (t: string) => t === 'audio/webm;codecs=opus';
  state: RecordingState = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  private n = 0;
  static lastOptions: MediaRecorderOptions | undefined;
  constructor(_stream: MediaStream, opts?: MediaRecorderOptions) {
    super();
    FakeMediaRecorder.lastOptions = opts;
    this.mimeType = opts?.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
  }
  pause() {
    this.state = 'paused';
  }
  resume() {
    this.state = 'recording';
  }
  requestData() {
    this.ondataavailable?.({ data: new Blob([`chunk${this.n++}`]) });
  }
  stop() {
    this.requestData();
    this.state = 'inactive';
    queueMicrotask(() => this.dispatchEvent(new Event('stop')));
  }
}

let now = 0;
const stopTrack = vi.fn();

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AudioRecorder', () => {
  it('records with the detected MIME type and reports each chunk with order and elapsed time', async () => {
    const chunks: [number, number][] = [];
    const rec = new AudioRecorder({ onChunk: (_b, seq, elapsed) => chunks.push([seq, elapsed]) });
    await rec.start();
    expect(rec.mimeType).toBe('audio/webm;codecs=opus');
    expect(rec.state).toBe('recording');
    // Speech-quality bitrate and a mono microphone keep recordings small.
    expect(FakeMediaRecorder.lastOptions).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 48_000 });
    const constraints = (navigator.mediaDevices.getUserMedia as unknown as { mock: { calls: [MediaStreamConstraints][] } })
      .mock.calls[0]![0];
    expect(constraints.audio).toMatchObject({ channelCount: { ideal: 1 } });

    now = 2000;
    rec.flush();
    rec.pause();
    now = 9000; // paused time is not recorded
    rec.resume();
    now = 9500;
    const result = await rec.stop();

    expect(chunks).toEqual([
      [0, 1000],
      [1, 1500],
    ]);
    expect(result.durationMs).toBe(1500);
    expect(result.mimeType).toBe('audio/webm;codecs=opus');
    expect(await result.blob.text()).toBe('chunk0chunk1');
    expect(stopTrack).toHaveBeenCalled(); // microphone released
  });

  it('reports denied microphone access as a typed error', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => {
          throw new DOMException('no', 'NotAllowedError');
        }),
      },
    });
    const err = await new AudioRecorder().start().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RecorderError);
    expect((err as RecorderError).reason).toBe('denied');
  });
});
