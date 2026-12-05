/**
 * Recording position in milliseconds, excluding paused time.
 *
 * MediaRecorder drops paused time from the file, so this clock must too: it is
 * what strokes are stamped with, and the stamps have to line up with the
 * audio. Times come from `performance.now()` (the same clock as
 * `PointerEvent.timeStamp`).
 */
export class RecordingClock {
  private startedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedTotal = 0;
  private stoppedAt: number | null = null;

  start(now: number): void {
    this.startedAt = now;
    this.pausedAt = null;
    this.pausedTotal = 0;
    this.stoppedAt = null;
  }

  pause(now: number): void {
    if (this.startedAt === null || this.pausedAt !== null || this.stoppedAt !== null) return;
    this.pausedAt = now;
  }

  resume(now: number): void {
    if (this.pausedAt === null) return;
    this.pausedTotal += now - this.pausedAt;
    this.pausedAt = null;
  }

  stop(now: number): void {
    if (this.startedAt === null || this.stoppedAt !== null) return;
    this.resume(now);
    this.stoppedAt = now;
  }

  get running(): boolean {
    return this.startedAt !== null && this.stoppedAt === null;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  /** Recorded milliseconds at `now`. Frozen while paused and after stop. */
  elapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.stoppedAt ?? this.pausedAt ?? now;
    return Math.max(0, end - this.startedAt - this.pausedTotal);
  }
}
