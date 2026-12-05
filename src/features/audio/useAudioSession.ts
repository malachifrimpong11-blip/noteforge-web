import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStorage } from '../../app/StorageContext';
import { useToast } from '../../app/toasts';
import { newId } from '../../models/ids';
import type { AudioClip, Id, Stroke } from '../../models/types';
import type { InkEngine } from '../canvas/InkEngine';
import { AudioPlayer } from './AudioPlayer';
import { AudioRecorder } from './AudioRecorder';
import { buildTimeline, makeOpacityFn, pageAt, seekTarget, timelineMarkers, type SyncMode } from './sync';

export type RecordStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'saving';

interface Options {
  documentId: Id;
  getEngine: () => InkEngine | null;
  /** Page the user is looking at, recorded as the clip's starting page. */
  getCurrentPageId: () => Id | null;
  /** Changes whenever ink changes, so the sync timeline is rebuilt. */
  inkVersion: number;
  /** Brings a page into view (switching section if needed) while following playback. */
  showPage: (pageId: Id) => void;
}

export interface AudioSession {
  clips: AudioClip[];

  recordStatus: RecordStatus;
  recordElapsedMs: number;
  recorderLevel: () => number;
  startRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => void;

  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  activeClip: AudioClip | null;
  selectClip: (id: Id) => void;
  playing: boolean;
  currentMs: number;
  durationMs: number;
  rate: number;
  setRate: (rate: number) => void;
  syncMode: SyncMode;
  setSyncMode: (mode: SyncMode) => void;
  follow: boolean;
  setFollow: (on: boolean) => void;
  tapToSeek: boolean;
  setTapToSeek: (on: boolean) => void;
  markers: number[];
  togglePlay: () => void;
  seek: (ms: number) => void;
  skip: (deltaMs: number) => void;
  /** Ink-to-audio: plays from the earliest of these strokes (with a short lead-in). */
  playFromStrokes: (strokes: readonly Stroke[]) => void;
  playerLevel: () => number;
  deleteClip: (id: Id) => void;
}

export function useAudioSession({ documentId, getEngine, getCurrentPageId, inkVersion, showPage }: Options): AudioSession {
  const storage = useStorage();
  const { show, run } = useToast();
  const clips = useLiveQuery(() => storage.audio.listForDocument(documentId), [storage, documentId]) ?? [];

  // ---- recording --------------------------------------------------------------

  const recorderRef = useRef<AudioRecorder | null>(null);
  const recordingClipId = useRef<Id | null>(null);
  const recordingPageId = useRef<Id | null>(null);
  const chunkWrites = useRef<Promise<void>>(Promise.resolve());
  const [recordStatus, setRecordStatus] = useState<RecordStatus>('idle');
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);

  useEffect(() => {
    if (recordStatus !== 'recording' && recordStatus !== 'paused') return;
    const id = window.setInterval(() => setRecordElapsedMs(recorderRef.current?.elapsedMs() ?? 0), 200);
    return () => window.clearInterval(id);
  }, [recordStatus]);

  const playerRef = useRef<AudioPlayer | null>(null);

  const startRecording = useCallback(() => {
    if (recordStatus !== 'idle') return;
    setRecordStatus('starting');
    playerRef.current?.pause();
    const clipId = newId();
    const pageId = getCurrentPageId();
    let warned = false;
    // Save each second of audio as it arrives, so a crash or a killed tab can't lose the recording.
    const rec = new AudioRecorder({
      onChunk: (blob, seq, elapsedMs) => {
        chunkWrites.current = chunkWrites.current
          .then(async () =>
            storage.audio.appendChunk({
              clipId,
              documentId,
              pageId,
              mimeType: rec.mimeType,
              seq,
              elapsedMs,
              data: await blob.arrayBuffer(),
            }),
          )
          .catch((e: unknown) => {
            if (warned) return;
            warned = true;
            show(`Recording is continuing, but backup to storage failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
          });
      },
    });
    rec
      .start()
      .then(() => {
        recorderRef.current = rec;
        recordingClipId.current = clipId;
        recordingPageId.current = pageId;
        // Every stroke started from now on is stamped with its position in this clip.
        getEngine()?.setAudioStamp(() =>
          rec.clock.running ? { clipId, offsetMs: Math.round(rec.clock.elapsed(performance.now())) } : null,
        );
        setRecordElapsedMs(0);
        setRecordStatus('recording');
      })
      .catch((e: unknown) => {
        rec.dispose();
        setRecordStatus('idle');
        show(e instanceof Error ? e.message : 'Couldn’t start recording', 'error');
      });
  }, [recordStatus, getEngine, getCurrentPageId, show, storage, documentId]);

  const pauseRecording = useCallback(() => {
    recorderRef.current?.pause();
    setRecordStatus('paused');
  }, []);

  const resumeRecording = useCallback(() => {
    recorderRef.current?.resume();
    setRecordStatus('recording');
  }, []);

  const [activeClipId, setActiveClipId] = useState<Id | null>(null);

  /** Stops the recorder and saves the clip. Safe to call during unmount. */
  const finishRecording = useCallback(
    async (opts: { select: boolean }) => {
      const rec = recorderRef.current;
      const clipId = recordingClipId.current;
      if (!rec || !clipId) return;
      recorderRef.current = null;
      recordingClipId.current = null;
      getEngine()?.setAudioStamp(null);
      const result = await rec.stop();
      // Let the last backup chunk land first; saving the clip then clears all of them.
      await chunkWrites.current;
      const data = await result.blob.arrayBuffer();
      if (data.byteLength === 0) throw new Error('The recording was empty, so it wasn’t saved.');
      await storage.audio.save({
        id: clipId,
        documentId,
        pageId: recordingPageId.current,
        mimeType: result.mimeType,
        durationMs: result.durationMs,
        data,
      });
      if (opts.select) setActiveClipId(clipId);
    },
    [documentId, getEngine, storage],
  );

  const stopRecording = useCallback(() => {
    if (recordStatus !== 'recording' && recordStatus !== 'paused') return;
    setRecordStatus('saving');
    void run(() => finishRecording({ select: true }), 'Recording saved').finally(() => setRecordStatus('idle'));
  }, [recordStatus, run, finishRecording]);

  // Leaving the editor mid-recording saves what was recorded.
  const finishRef = useRef(finishRecording);
  finishRef.current = finishRecording;
  useEffect(
    () => () => {
      void finishRef.current({ select: false }).catch((e: unknown) => console.error('Failed to save recording', e));
    },
    [],
  );

  // Reloading or closing the tab would cut the recording short (the backed-up part is
  // recovered on the next launch). Also flush audio when iPadOS backgrounds the app.
  useEffect(() => {
    if (recordStatus !== 'recording' && recordStatus !== 'paused') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') recorderRef.current?.flush();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [recordStatus]);

  const recorderLevel = useCallback(() => recorderRef.current?.level() ?? 0, []);

  // ---- playback ---------------------------------------------------------------

  const [panelOpen, setPanelOpenState] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [rate, setRateState] = useState(1);
  const [syncMode, setSyncMode] = useState<SyncMode>('dim');
  const [follow, setFollow] = useState(true);
  const [tapToSeek, setTapToSeek] = useState(true);
  const [loadedClipId, setLoadedClipId] = useState<Id | null>(null);
  const pendingSeek = useRef<{ ms: number; play: boolean } | null>(null);

  const activeClip = clips.find((c) => c.id === activeClipId) ?? null;

  const getPlayer = useCallback(() => {
    if (!playerRef.current) {
      const p = new AudioPlayer();
      p.element.addEventListener('play', () => setPlaying(true));
      p.element.addEventListener('pause', () => setPlaying(false));
      p.element.addEventListener('ended', () => setPlaying(false));
      p.element.addEventListener('seeked', () => setCurrentMs(p.currentMs));
      playerRef.current = p;
    }
    return playerRef.current;
  }, []);

  useEffect(() => () => playerRef.current?.dispose(), []);

  const startPlayback = useCallback(
    (player: AudioPlayer) => {
      player.play().catch((e: unknown) => {
        const name = (e as { name?: string } | null)?.name;
        if (name === 'NotAllowedError') show('Tap play to start the recording.');
        else if (name !== 'AbortError') show('Couldn’t play this recording.', 'error');
      });
    },
    [show],
  );

  // Load the active clip's audio whenever it changes.
  useEffect(() => {
    const clip = activeClip;
    if (!clip || loadedClipId === clip.id) return;
    let cancelled = false;
    storage.audio
      .getBlob(clip.id)
      .then((blob) => {
        if (cancelled) return;
        const player = getPlayer();
        player.load(blob, clip.durationMs);
        player.setRate(rate);
        setLoadedClipId(clip.id);
        const pending = pendingSeek.current;
        pendingSeek.current = null;
        setCurrentMs(pending?.ms ?? 0);
        if (pending) {
          player.seek(pending.ms);
          if (pending.play) startPlayback(player);
        }
      })
      .catch(() => show('Couldn’t load this recording.', 'error'));
    return () => {
      cancelled = true;
    };
  }, [activeClip, loadedClipId, storage, getPlayer, rate, startPlayback, show]);

  // Default to the newest clip when the panel opens.
  const latestClipId = clips[clips.length - 1]?.id ?? null;
  const setPanelOpen = useCallback(
    (open: boolean) => {
      setPanelOpenState(open);
      if (open && !activeClipId && latestClipId) setActiveClipId(latestClipId);
      if (!open) playerRef.current?.pause();
    },
    [activeClipId, latestClipId],
  );

  // Drop a selection that points at a deleted clip.
  useEffect(() => {
    if (activeClipId && !clips.some((c) => c.id === activeClipId) && recordStatus === 'idle') {
      // Recording saves set the id before the live query catches up, so only clear known-deleted ids.
      void storage.audio.get(activeClipId).catch(() => {
        setActiveClipId(null);
        setLoadedClipId(null);
        playerRef.current?.pause();
      });
    }
  }, [activeClipId, clips, recordStatus, storage]);

  // Poll the playhead every frame while playing (timeupdate is only ~4Hz).
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = -1;
    const tick = () => {
      const ms = playerRef.current?.currentMs ?? 0;
      if (Math.abs(ms - last) >= 40) {
        last = ms;
        setCurrentMs(ms);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Audio-to-ink: rebuild the clip's timeline when ink changes.
  const timeline = useMemo(
    () => (activeClipId ? buildTimeline(getEngine()?.getAllStrokes() ?? [], activeClipId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeClipId, inkVersion, getEngine],
  );

  // Dim or hide ink that hasn't been written yet at the playhead.
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return;
    if (!panelOpen || !activeClipId || syncMode === 'off' || !timeline.length) {
      engine.setStrokeOpacity(undefined);
      return;
    }
    engine.setStrokeOpacity(makeOpacityFn(timeline, currentMs, syncMode));
  }, [panelOpen, activeClipId, syncMode, timeline, currentMs, getEngine]);

  useEffect(() => () => getEngine()?.setStrokeOpacity(undefined), [getEngine]);

  // Follow along: show the page being written at the playhead.
  const followedPage = useRef<Id | null>(null);
  useEffect(() => {
    if (!panelOpen || !follow || !playing) {
      followedPage.current = null;
      return;
    }
    const pageId = pageAt(timeline, currentMs);
    if (!pageId || pageId === followedPage.current) return;
    followedPage.current = pageId;
    if (pageId !== getCurrentPageId()) showPage(pageId);
  }, [panelOpen, follow, playing, timeline, currentMs, showPage, getCurrentPageId]);

  const durationMs = activeClip?.durationMs ?? 0;

  const seek = useCallback(
    (ms: number) => {
      const clamped = Math.max(0, Math.min(ms, durationMs || ms));
      playerRef.current?.seek(clamped);
      setCurrentMs(clamped);
    },
    [durationMs],
  );

  const togglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player || loadedClipId !== activeClipId) return;
    if (player.playing) player.pause();
    else startPlayback(player);
  }, [loadedClipId, activeClipId, startPlayback]);

  const playFromStrokes = useCallback(
    (strokes: readonly Stroke[]) => {
      const target = seekTarget(strokes, activeClipId);
      if (!target) {
        show('That ink wasn’t written during a recording.');
        return;
      }
      setPanelOpenState(true);
      const player = playerRef.current;
      if (target.clipId === activeClipId && loadedClipId === activeClipId && player) {
        player.seek(target.offsetMs);
        setCurrentMs(target.offsetMs);
        startPlayback(player);
      } else {
        pendingSeek.current = { ms: target.offsetMs, play: true };
        setActiveClipId(target.clipId);
      }
    },
    [activeClipId, loadedClipId, startPlayback, show],
  );

  const selectClip = useCallback((id: Id) => {
    playerRef.current?.pause();
    setActiveClipId(id);
  }, []);

  const setRate = useCallback((r: number) => {
    setRateState(r);
    playerRef.current?.setRate(r);
  }, []);

  const deleteClip = useCallback(
    (id: Id) => {
      if (id === activeClipId) {
        playerRef.current?.pause();
        setActiveClipId(null);
        setLoadedClipId(null);
      }
      void run(() => storage.audio.delete(id), 'Recording deleted');
    },
    [activeClipId, run, storage],
  );

  return {
    clips,
    recordStatus,
    recordElapsedMs,
    recorderLevel,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    panelOpen,
    setPanelOpen,
    activeClip,
    selectClip,
    playing,
    currentMs,
    durationMs,
    rate,
    setRate,
    syncMode,
    setSyncMode,
    follow,
    setFollow,
    tapToSeek,
    setTapToSeek,
    markers: useMemo(() => timelineMarkers(timeline, durationMs), [timeline, durationMs]),
    togglePlay,
    seek,
    skip: (delta: number) => seek(currentMs + delta),
    playFromStrokes,
    playerLevel: () => playerRef.current?.level() ?? 0,
    deleteClip,
  };
}
