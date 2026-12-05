import { recordToStroke, strokeToRecord } from '../models/strokeCodec';
import type { Id, Stroke } from '../models/types';
import type { RepoContext } from './context';
import { guard } from './errors';

/**
 * One atomic ink edit. Drawing puts strokes, erasing removes them, and lasso
 * move/recolor puts replacements with the same ids. Undo/redo replays the
 * inverse change, so every edit maps to exactly one transaction.
 */
export interface StrokeChange {
  put?: Stroke[];
  remove?: Id[];
}

export class StrokeRepo {
  constructor(private readonly ctx: RepoContext) {}

  /** Strokes on a page in the order they were drawn. */
  listForPage(pageId: Id): Promise<Stroke[]> {
    return guard(async () => {
      const records = await this.ctx.db.strokes.where('pageId').equals(pageId).toArray();
      return records.sort((a, b) => a.createdAt - b.createdAt).map(recordToStroke);
    });
  }

  listForDocument(documentId: Id): Promise<Stroke[]> {
    return guard(async () => {
      const records = await this.ctx.db.strokes.where('documentId').equals(documentId).toArray();
      return records.sort((a, b) => a.createdAt - b.createdAt).map(recordToStroke);
    });
  }

  /** Strokes written while `clipId` was recording, ordered by their position in the clip. */
  listForClip(clipId: Id): Promise<Stroke[]> {
    return guard(async () => {
      const records = await this.ctx.db.strokes.where('audioClipId').equals(clipId).toArray();
      return records.sort((a, b) => (a.audioOffsetMs ?? 0) - (b.audioOffsetMs ?? 0)).map(recordToStroke);
    });
  }

  apply(change: StrokeChange): Promise<void> {
    const { db } = this.ctx;
    const put = change.put ?? [];
    const remove = change.remove ?? [];
    if (put.length === 0 && remove.length === 0) return Promise.resolve();
    return guard(() =>
      db.transaction('rw', [db.strokes, db.documents], async () => {
        const docIds = new Set(put.map((s) => s.documentId));
        if (remove.length) {
          const removed = await db.strokes.bulkGet(remove);
          for (const r of removed) if (r) docIds.add(r.documentId);
          await db.strokes.bulkDelete(remove);
        }
        if (put.length) await db.strokes.bulkPut(put.map(strokeToRecord));
        const t = this.ctx.now();
        for (const id of docIds) await db.documents.update(id, { updatedAt: t });
      }),
    );
  }
}
