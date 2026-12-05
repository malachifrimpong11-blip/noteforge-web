export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

/**
 * Plays one clip through an <audio> element routed into Web Audio
 * (MediaElementSource -> GainNode -> AnalyserNode -> speakers), giving volume
 * control and a level meter while the element handles decoding, seeking and
 * pitch-preserving speed changes.
 *
 * The audio graph is built lazily on the first play() because browsers (iOS
 * especially) only allow an AudioContext to start from a user gesture.
 */
export class AudioPlayer {
  readonly element: HTMLAudioElement;
  private url: string | null = null;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;
  private graphFailed = false;
  private knownDurationMs = 0;

  constructor() {
    this.element = new Audio();
    this.element.preload = 'auto';
    this.element.preservesPitch = true;
  }

  /** Loads a clip. `durationMs` is the recorded length, used because MediaRecorder WebM files report no duration. */
  load(blob: Blob, durationMs: number): void {
    this.pause();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.knownDurationMs = durationMs;
    const el = this.element;
    el.src = this.url;
    // Chrome's MediaRecorder WebM has no duration in its header (duration = Infinity),
    // which makes seeking unreliable. Seeking far past the end forces a scan that
    // fixes the duration; then return to the start.
    const fixDuration = () => {
      if (el.duration === Infinity || Number.isNaN(el.duration)) {
        const restore = () => {
          el.currentTime = 0;
        };
        el.addEventListener('durationchange', restore, { once: true });
        el.currentTime = 1e101;
      }
    };
    el.addEventListener('loadedmetadata', fixDuration, { once: true });
    el.load();
  }

  async play(): Promise<void> {
    this.ensureGraph();
    if (this.ctx?.state === 'suspended') await this.ctx.resume().catch(() => undefined);
    await this.element.play();
  }

  pause(): void {
    this.element.pause();
  }

  get playing(): boolean {
    return !this.element.paused && !this.element.ended;
  }

  get currentMs(): number {
    return this.element.currentTime * 1000;
  }

  get durationMs(): number {
    const d = this.element.duration;
    return Number.isFinite(d) && d > 0 ? d * 1000 : this.knownDurationMs;
  }

  seek(ms: number): void {
    const max = this.durationMs || Infinity;
    this.element.currentTime = Math.max(0, Math.min(ms, max)) / 1000;
  }

  setRate(rate: number): void {
    this.element.playbackRate = rate;
  }

  setVolume(volume: number): void {
    if (this.gain) this.gain.gain.value = volume;
    else this.element.volume = Math.max(0, Math.min(1, volume));
  }

  /** Output level 0..1 for the meter. */
  level(): number {
    if (!this.analyser || !this.samples || !this.playing) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 4);
  }

  dispose(): void {
    this.pause();
    this.element.removeAttribute('src');
    this.element.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }

  private ensureGraph(): void {
    if (this.ctx || this.graphFailed) return;
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) throw new Error('no AudioContext');
      const ctx = new Ctx();
      const source = ctx.createMediaElementSource(this.element);
      this.gain = ctx.createGain();
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.samples = new Float32Array(this.analyser.fftSize);
      source.connect(this.gain).connect(this.analyser).connect(ctx.destination);
      this.ctx = ctx;
    } catch {
      // Without Web Audio the element still plays directly; only metering is lost.
      this.graphFailed = true;
    }
  }
}
