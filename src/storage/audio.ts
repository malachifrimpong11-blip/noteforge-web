import { newId } from '../models/ids';
import type { AudioClip, Id } from '../models/types';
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
      db.transaction('rw', [db.documents, db.audioClips, db.audioData], async () => {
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
