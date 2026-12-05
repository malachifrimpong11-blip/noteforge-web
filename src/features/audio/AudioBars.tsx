import { useEffect, useRef } from 'react';
import type { Id } from '../../models/types';
import { Icon } from '../../ui/Icon';
import { PLAYBACK_RATES } from './AudioPlayer';
import { formatClock, type SyncMode } from './sync';
import type { AudioSession } from './useAudioSession';
import './audio.css';

const METER_BARS = 12;

/** Live level meter. Reads `level()` every frame and updates the DOM directly (no React re-renders). */
export function LevelMeter({ level, active, label }: { level: () => number; active: boolean; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const bars = [...el.children] as HTMLElement[];
    if (!active) {
      bars.forEach((b) => b.classList.remove('meter__bar--on'));
      return;
    }
    let frame = 0;
    let smoothed = 0;
    const tick = () => {
      const v = level();
      smoothed = v > smoothed ? v : smoothed * 0.85 + v * 0.15;
      const lit = Math.round(smoothed * METER_BARS);
      bars.forEach((b, i) => b.classList.toggle('meter__bar--on', i < lit));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [level, active]);
  return (
    <div className="meter" ref={ref} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={1}>
      {Array.from({ length: METER_BARS }, (_, i) => (
        <span key={i} className={i >= METER_BARS - 2 ? 'meter__bar meter__bar--hot' : 'meter__bar'} />
      ))}
    </div>
  );
}

export function RecordingBar({ audio }: { audio: AudioSession }) {
  const s = audio.recordStatus;
  const paused = s === 'paused';
  return (
    <div className={paused ? 'rec-bar rec-bar--paused' : 'rec-bar'} role="region" aria-label="Recording">
      <span className="rec-bar__dot" aria-hidden="true" />
      <span className="rec-bar__label">
        {s === 'starting' ? 'Starting…' : s === 'saving' ? 'Saving…' : paused ? 'Paused' : 'Recording'}
      </span>
      <span className="rec-bar__time" aria-label="Elapsed time">
        {formatClock(audio.recordElapsedMs)}
      </span>
      <LevelMeter level={audio.recorderLevel} active={s === 'recording'} label="Microphone level" />
      <span className="rec-bar__hint">Ink you write now is linked to this moment</span>
      <div className="rec-bar__actions">
        {(s === 'recording' || s === 'paused') && (
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={paused ? audio.resumeRecording : audio.pauseRecording}
            >
              <Icon name={paused ? 'mic' : 'pause'} size={18} />
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="btn btn--danger" onClick={audio.stopRecording}>
              <Icon name="stop" size={18} />
              Stop
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const SYNC_LABELS: Record<SyncMode, string> = {
  dim: 'Fade upcoming ink',
  hide: 'Replay ink',
  off: 'Show all ink',
};

export function PlaybackBar({ audio, onClose }: { audio: AudioSession; onClose: () => void }) {
  const clip = audio.activeClip;
  const duration = audio.durationMs;
  const progress = duration > 0 ? Math.min(1, audio.currentMs / duration) : 0;

  return (
    <div className="play-bar" role="region" aria-label="Recordings">
      <div className="play-bar__row">
        <select
          className="play-bar__select"
          aria-label="Recording"
          value={clip?.id ?? ''}
          onChange={(e) => audio.selectClip(e.target.value as Id)}
        >
          {!clip && <option value="">Choose a recording</option>}
          {audio.clips.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} · {formatClock(c.durationMs)}
            </option>
          ))}
        </select>
        <button type="button" className="icon-btn" aria-label="Back 15 seconds" disabled={!clip} onClick={() => audio.skip(-15_000)}>
          <Icon name="skip-back" />
        </button>
        <button
          type="button"
          className="play-btn"
          aria-label={audio.playing ? 'Pause' : 'Play'}
          disabled={!clip}
          onClick={audio.togglePlay}
        >
          <Icon name={audio.playing ? 'pause' : 'play'} size={20} />
        </button>
        <button type="button" className="icon-btn" aria-label="Forward 15 seconds" disabled={!clip} onClick={() => audio.skip(15_000)}>
          <Icon name="skip-forward" />
        </button>
        <span className="play-bar__time">{formatClock(audio.currentMs)}</span>
        <div className="scrubber">
          <div className="scrubber__track">
            <div className="scrubber__fill" style={{ width: `${progress * 100}%` }} />
            {audio.markers.map((m) => (
              <span key={m} className="scrubber__tick" style={{ left: `${m * 100}%` }} />
            ))}
            <span className="scrubber__knob" style={{ left: `${progress * 100}%` }} />
          </div>
          <input
            type="range"
            aria-label="Playback position"
            min={0}
            max={Math.max(1, duration)}
            step={100}
            value={Math.min(audio.currentMs, duration)}
            disabled={!clip}
            onChange={(e) => audio.seek(Number(e.target.value))}
          />
        </div>
        <span className="play-bar__time">{formatClock(duration)}</span>
        <LevelMeter level={audio.playerLevel} active={audio.playing} label="Playback level" />
        <button type="button" className="icon-btn" aria-label="Close recordings" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="play-bar__row play-bar__row--options">
        <label className="play-bar__opt">
          Speed
          <select aria-label="Playback speed" value={audio.rate} onChange={(e) => audio.setRate(Number(e.target.value))}>
            {PLAYBACK_RATES.map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>
        </label>
        <label className="play-bar__opt">
          Ink
          <select aria-label="Ink sync" value={audio.syncMode} onChange={(e) => audio.setSyncMode(e.target.value as SyncMode)}>
            {(Object.keys(SYNC_LABELS) as SyncMode[]).map((m) => (
              <option key={m} value={m}>
                {SYNC_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="play-bar__opt">
          <input type="checkbox" checked={audio.tapToSeek} onChange={(e) => audio.setTapToSeek(e.target.checked)} />
          Tap ink to jump
        </label>
        <label className="play-bar__opt">
          <input type="checkbox" checked={audio.follow} onChange={(e) => audio.setFollow(e.target.checked)} />
          Follow pages
        </label>
        {clip && (
          <button type="button" className="btn btn--ghost play-bar__delete" onClick={() => audio.deleteClip(clip.id)}>
            <Icon name="trash" size={18} />
            Delete recording
          </button>
        )}
      </div>
    </div>
  );
}
