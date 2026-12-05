import { RecordingClock } from './clock';
import { pickRecorderMimeType } from './mime';

export type RecorderErrorReason = 'insecure' | 'unsupported' | 'denied' | 'no-device' | 'busy' | 'failed';

export class RecorderError extends Error {
  constructor(
    readonly reason: RecorderErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'RecorderError';
  }
}

const MESSAGES: Record<RecorderErrorReason, string> = {
  insecure: 'Recording needs a secure connection. Open NoteForge over https (or on localhost).',
  unsupported: 'This browser can’t record audio. Try Safari 14.5+ or a current Chrome.',
  denied:
    'Microphone access was blocked. On iPad, allow it in Settings › Safari › Microphone (or the aA menu › Website Settings), then try again.',
  'no-device': 'No microphone was found.',
  busy: 'The microphone is being used by another app.',
  failed: 'Couldn’t start recording.',
};

export function recorderError(reason: RecorderErrorReason): RecorderError {
  return new RecorderError(reason, MESSAGES[reason]);
}

/** Checks the environment before asking for the microphone. Returns null when recording is possible. */
export function recordingUnavailableReason(env: {
  isSecureContext: boolean;
  hasGetUserMedia: boolean;
  hasMediaRecorder: boolean;
}): RecorderErrorReason | null {
  if (!env.isSecureContext) return 'insecure';
  if (!env.hasGetUserMedia || !env.hasMediaRecorder) return 'unsupported';
  return null;
}

/** Maps getUserMedia DOMException names to user-facing reasons. */
export function reasonForMediaError(e: unknown): RecorderErrorReason {
  const name = (e as { name?: string } | null)?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-device';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'busy';
    default:
      return 'failed';
  }
}

/**
 * Speech-quality bitrate: clear voice at roughly 20 MB per hour, about half of
 * the browsers' music-oriented defaults. Browsers that ignore it still record.
 */
export const SPEECH_BITS_PER_SECOND = 48_000;

export function recorderOptions(mimeType: string): MediaRecorderOptions {
  return {
    ...(mimeType ? { mimeType } : {}),
    audioBitsPerSecond: SPEECH_BITS_PER_SECOND,
  };
}

/** Approximate storage per hour of recording at the speech bitrate, in bytes. */
export const BYTES_PER_RECORDED_HOUR = (SPEECH_BITS_PER_SECOND / 8) * 3600;

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  /** Recorded length excluding pauses. */
  durationMs: number;
}

/**
 * Microphone capture with MediaRecorder, plus a Web Audio analyser for a live
 * level meter. One instance records one clip.
 */
export interface RecorderOptions {
  /**
   * Called for every piece of audio as it is recorded (about once a second),
   * with its order and the recorded length so far. Used to save recordings
   * incrementally so a crash can't lose them.
   */
  onChunk?: (data: Blob, seq: number, elapsedMs: number) => void;
}

export class AudioRecorder {
  readonly clock = new RecordingClock();
  mimeType = '';
  private seq = 0;

  constructor(private readonly options: RecorderOptions = {}) {}

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;

  async start(): Promise<void> {
    const reason = recordingUnavailableReason({
      isSecureContext: window.isSecureContext,
      hasGetUserMedia: typeof navigator.mediaDevices?.getUserMedia === 'function',
      hasMediaRecorder: typeof window.MediaRecorder === 'function',
    });
    if (reason) throw recorderError(reason);

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        // Mono speech: lectures don't need stereo, and it halves the data before encoding.
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 } },
      });
    } catch (e) {
      throw recorderError(reasonForMediaError(e));
    }

    try {
      const mime = pickRecorderMimeType((t) => MediaRecorder.isTypeSupported(t));
      this.recorder = new MediaRecorder(this.stream, recorderOptions(mime));
      this.mimeType = this.recorder.mimeType || mime || 'audio/webm';
      this.recorder.ondataavailable = (e) => {
        if (e.data.size === 0) return;
        this.chunks.push(e.data);
        this.options.onChunk?.(e.data, this.seq++, Math.round(this.clock.elapsed(performance.now())));
      };
      // A timeslice delivers data every second instead of all at the end.
      this.recorder.start(1000);
      this.clock.start(performance.now());
    } catch {
      this.releaseDevices();
      throw recorderError('unsupported');
    }

    this.startMeter(this.stream);
  }

  pause(): void {
    if (this.recorder?.state !== 'recording') return;
    this.recorder.pause();
    this.clock.pause(performance.now());
  }

  resume(): void {
    if (this.recorder?.state !== 'paused') return;
    this.recorder.resume();
    this.clock.resume(performance.now());
  }

  /** Asks MediaRecorder to deliver what it has now (e.g. before the app is backgrounded). */
  flush(): void {
    if (this.recorder?.state === 'recording') this.recorder.requestData();
  }

  get state(): RecordingState | 'idle' {
    return this.recorder?.state ?? 'idle';
  }

  /** Recorded milliseconds so far (excludes pauses). */
  elapsedMs(): number {
    return this.clock.elapsed(performance.now());
  }

  /** Input level 0..1 for the meter (RMS, scaled so speech fills most of the bar). */
  level(): number {
    if (!this.analyser || !this.samples || this.recorder?.state !== 'recording') return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 4);
  }

  async stop(): Promise<RecordingResult> {
    const rec = this.recorder;
    if (!rec) throw recorderError('failed');
    this.clock.stop(performance.now());
    if (rec.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        rec.addEventListener('stop', () => resolve(), { once: true });
        rec.stop();
      });
    }
    const result: RecordingResult = {
      blob: new Blob(this.chunks, { type: this.mimeType }),
      mimeType: this.mimeType,
      durationMs: Math.round(this.clock.elapsed(performance.now())),
    };
    this.dispose();
    return result;
  }

  /** Releases the microphone without producing a recording. */
  dispose(): void {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // Already stopping.
      }
    }
    this.recorder = null;
    this.chunks = [];
    this.releaseDevices();
  }

  private startMeter(stream: MediaStream): void {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      const source = this.ctx.createMediaStreamSource(stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.samples = new Float32Array(this.analyser.fftSize);
      source.connect(this.analyser);
      void this.ctx.resume().catch(() => undefined);
    } catch {
      // Metering is optional; recording works without it.
      this.analyser = null;
    }
  }

  private releaseDevices(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
    this.samples = null;
  }
}
