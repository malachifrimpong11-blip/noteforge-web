import { newId } from '../models/ids';
import type { AudioClip, Id } from '../models/types';
import type { AudioChunkRecord } from './db';
import { cleanName, must, type RepoContext } from './context';
import { guard } from './errors';

export interface SaveClipInput {
  /**
   * Pre-allocated id. The recorder creates the id when recording starts so
   * strokes written during the recording can be stamped with it before the
   * audio is saved.
   */
  id?: Id;
  documentId: Id;
  pageId?: Id | null;
  title?: string;
  mimeType: string;
  durationMs: number;
  data: ArrayBuffer;
}

export class AudioRepo {
  constructor(private readonly ctx: RepoContext) {}

  get(id: Id): Promise<AudioClip> {
    return guard(async () => must(await this.ctx.db.audioClips.get(id), 'Audio clip', id));
  }

  /** Clips for a document, oldest first (timeline order). */
  listForDocument(documentId: Id): Promise<AudioClip[]> {
    return guard(async () => {
      const clips = await this.ctx.db.audioClips.where('documentId').equals(documentId).toArray();
      return clips.sort((a, b) => a.createdAt - b.createdAt);
    });
  }

  save(input: SaveClipInput): Promise<AudioClip> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.audioClips, db.audioData, db.audioChunks], async () => {
        must(await db.documents.get(input.documentId), 'Document', input.documentId);
        const t = this.ctx.now();
        const existing = await db.audioClips.where('documentId').equals(input.documentId).count();
        const clip: AudioClip = {
          id: input.id ?? newId(),
          documentId: input.documentId,
          pageId: input.pageId ?? null,
          title: input.title?.trim() || `Recording ${existing + 1}`,
          mimeType: input.mimeType,
          durationMs: Math.max(0, Math.round(input.durationMs)),
          sizeBytes: input.data.byteLength,
          createdAt: t,
        };
        await db.audioClips.add(clip);
        await db.audioData.add({ clipId: clip.id, data: input.data });
        // The finished file supersedes the crash-safety chunks.
        await db.audioChunks.where('clipId').equals(clip.id).delete();
        await db.documents.update(input.documentId, { updatedAt: t });
        return clip;
      }),
    );
  }

  /** Returns the clip's audio as a Blob ready for an <audio> element or decodeAudioData. */
  getBlob(id: Id): Promise<Blob> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('r', [db.audioClips, db.audioData], async () => {
        const clip = must(await db.audioClips.get(id), 'Audio clip', id);
        const data = must(await db.audioData.get(id), 'Audio data', id);
        return new Blob([data.data], { type: clip.mimeType });
      }),
    );
  }

  rename(id: Id, title: string): Promise<void> {
    return guard(async () => {
      const n = await this.ctx.db.audioClips.update(id, { title: cleanName(title, 'Recording') });
      if (n === 0) must(undefined, 'Audio clip', id);
    });
  }

  /** Saves one piece of an in-progress recording (crash safety). */
  appendChunk(chunk: Omit<AudioChunkRecord, 'id' | 'createdAt'>): Promise<void> {
    return guard(async () => {
      await this.ctx.db.audioChunks.add({ ...chunk, createdAt: this.ctx.now() });
    });
  }

  /** Drops the chunks of a recording that is being thrown away. */
  discardChunks(clipId: Id): Promise<void> {
    return guard(async () => {
      await this.ctx.db.audioChunks.where('clipId').equals(clipId).delete();
    });
  }

  /**
   * Rebuilds recordings that were interrupted before they could be saved (tab
   * killed, crash, battery). Chunks concatenated in order form a valid file,
   * because MediaRecorder's timeslice output is one continuous stream. Strokes
   * were already stamped with the clip id, so they link up again automatically.
   * Returns the recovered clips.
   */
  recoverOrphans(): Promise<AudioClip[]> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.audioClips, db.audioData, db.audioChunks], async () => {
        const chunks = await db.audioChunks.toArray();
        const byClip = new Map<Id, AudioChunkRecord[]>();
        for (const c of chunks) byClip.set(c.clipId, [...(byClip.get(c.clipId) ?? []), c]);
        const recovered: AudioClip[] = [];
        for (const [clipId, parts] of byClip) {
          const already = await db.audioClips.get(clipId);
          const doc = await db.documents.get(parts[0]!.documentId);
          if (!already && doc) {
            parts.sort((a, b) => a.seq - b.seq);
            const size = parts.reduce((n, p) => n + p.data.byteLength, 0);
            const data = new Uint8Array(size);
            let offset = 0;
            for (const p of parts) {
              data.set(new Uint8Array(p.data), offset);
              offset += p.data.byteLength;
            }
            const existing = await db.audioClips.where('documentId').equals(doc.id).count();
            const first = parts[0]!;
            const clip: AudioClip = {
              id: clipId,
              documentId: doc.id,
              pageId: first.pageId,
              title: `Recording ${existing + 1} (recovered)`,
              mimeType: first.mimeType,
              // reduce, not Math.max(...): one chunk per second means tens of thousands for long recordings.
              durationMs: parts.reduce((m, p) => Math.max(m, p.elapsedMs), 0),
              sizeBytes: size,
              createdAt: first.createdAt,
            };
            await db.audioClips.add(clip);
            await db.audioData.add({ clipId, data: data.buffer });
            recovered.push(clip);
          }
          await db.audioChunks.where('clipId').equals(clipId).delete();
        }
        return recovered;
      }),
    );
  }

  /** Deletes the clip and its audio. Strokes keep their ink but lose the audio link. */
  delete(id: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.audioClips, db.audioData, db.strokes], async () => {
        must(await db.audioClips.get(id), 'Audio clip', id);
        await db.strokes
          .where('audioClipId')
          .equals(id)
          .modify({ audioClipId: null, audioOffsetMs: null });
        await db.audioData.delete(id);
        await db.audioClips.delete(id);
      }),
    );
  }
}
