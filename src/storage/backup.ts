import type { AudioClip, Folder, Id, ImageAsset, NoteDocument, Page, PdfAsset } from '../models/types';
import type { StrokeRecord } from '../models/strokeCodec';
import type { RepoContext } from './context';
import { guard } from './errors';

/** A stroke without its points; points live in one packed array, in stroke order. */
export type BackupStroke = Omit<StrokeRecord, 'points'> & { pointCount: number };

/**
 * Everything needed to rebuild a library: metadata, all ink (packed points),
 * and the raw bytes of every recording, PDF and image, keyed "audio/<id>",
 * "pdf/<id>" and "image/<id>". Device settings and in-progress recording
 * chunks are not included.
 */
export interface LibrarySnapshot {
  folders: Folder[];
  documents: NoteDocument[];
  pages: Page[];
  strokes: BackupStroke[];
  /** All stroke points, [x, y, pressure, t] per point, strokes back to back. */
  points: Float32Array;
  audioClips: AudioClip[];
  pdfs: PdfAsset[];
  images: ImageAsset[];
  blobs: Map<string, ArrayBuffer>;
}

export type RestoreMode = 'merge' | 'replace';

export interface BackupPart {
  documentIds: Id[];
  /** Estimated size in bytes. */
  bytes: number;
}

export interface BackupPlan {
  parts: BackupPart[];
  totalBytes: number;
}

/** Target size of one backup file; keeps memory use bounded while it is built on an iPad. */
export const BACKUP_PART_BYTES = 100 * 1024 * 1024;
const DOCUMENT_OVERHEAD_BYTES = 4 * 1024;
const STROKE_OVERHEAD_BYTES = 200;

export interface RestoreSummary {
  notebooks: number;
  files: number;
  recordings: number;
  folders: number;
}

export const blobKey = {
  audio: (id: Id) => `audio/${id}`,
  pdf: (id: Id) => `pdf/${id}`,
  image: (id: Id) => `image/${id}`,
};

export class BackupRepo {
  constructor(private readonly ctx: RepoContext) {}

  /**
   * Splits the library into backup parts of at most `limitBytes` (estimated from
   * stored sizes, without loading any media). A notebook is never split; one
   * bigger than the limit gets a part of its own. Small libraries are one part.
   */
  planParts(limitBytes: number): Promise<BackupPlan> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('r', [db.documents, db.strokes, db.audioClips, db.pdfs, db.images], async () => {
        const docs = (await db.documents.toArray()).sort(
          (a, b) => (a.folderId ?? '').localeCompare(b.folderId ?? '') || a.createdAt - b.createdAt,
        );
        const sizes = new Map<Id, number>(docs.map((d) => [d.id, DOCUMENT_OVERHEAD_BYTES]));
        const add = (id: Id, n: number) => sizes.set(id, (sizes.get(id) ?? 0) + n);
        // Stream through ink so no more than one stroke's points are held at a time.
        await db.strokes.each((r) => add(r.documentId, r.points.byteLength + STROKE_OVERHEAD_BYTES));
        for (const c of await db.audioClips.toArray()) add(c.documentId, c.sizeBytes);
        for (const p of await db.pdfs.toArray()) add(p.documentId, p.sizeBytes);
        for (const i of await db.images.toArray()) add(i.documentId, i.sizeBytes);

        const parts: BackupPart[] = [];
        let current: BackupPart = { documentIds: [], bytes: 0 };
        for (const d of docs) {
          const size = sizes.get(d.id) ?? 0;
          if (current.documentIds.length && current.bytes + size > limitBytes) {
            parts.push(current);
            current = { documentIds: [], bytes: 0 };
          }
          current.documentIds.push(d.id);
          current.bytes += size;
        }
        if (current.documentIds.length || parts.length === 0) parts.push(current);
        return { parts, totalBytes: parts.reduce((n, p) => n + p.bytes, 0) };
      }),
    );
  }

  /**
   * Reads part of the library (the given documents, or everything) in one
   * consistent snapshot. Folders are always included so every part restores
   * into the right place on its own.
   */
  snapshot(documentIds?: readonly Id[]): Promise<LibrarySnapshot> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction(
        'r',
        [db.folders, db.documents, db.pages, db.strokes, db.audioClips, db.audioData, db.pdfs, db.pdfData, db.images, db.imageData],
        async () => {
          const ids = documentIds ? [...documentIds] : null;
          const byDoc = <T>(table: { where(k: string): { anyOf(v: Id[]): { toArray(): Promise<T[]> } }; toArray(): Promise<T[]> }) =>
            ids ? table.where('documentId').anyOf(ids).toArray() : table.toArray();

          const records = (await byDoc<StrokeRecord>(db.strokes)).sort(
            (a, b) => a.documentId.localeCompare(b.documentId) || a.createdAt - b.createdAt,
          );
          const total = records.reduce((n, r) => n + r.points.length, 0);
          const points = new Float32Array(total);
          let offset = 0;
          const strokes: BackupStroke[] = records.map(({ points: p, ...rest }) => {
            points.set(p, offset);
            offset += p.length;
            return { ...rest, pointCount: p.length / 4 };
          });

          const audioClips = await byDoc<AudioClip>(db.audioClips);
          const pdfs = await byDoc<PdfAsset>(db.pdfs);
          const images = await byDoc<ImageAsset>(db.images);
          const blobs = new Map<string, ArrayBuffer>();
          for (const a of await db.audioData.bulkGet(audioClips.map((c) => c.id))) if (a) blobs.set(blobKey.audio(a.clipId), a.data);
          for (const p of await db.pdfData.bulkGet(pdfs.map((x) => x.id))) if (p) blobs.set(blobKey.pdf(p.pdfId), p.data);
          for (const i of await db.imageData.bulkGet(images.map((x) => x.id))) if (i) blobs.set(blobKey.image(i.imageId), i.data);

          return {
            folders: await db.folders.toArray(),
            documents: ids ? (await db.documents.bulkGet(ids)).filter((d): d is NoteDocument => !!d) : await db.documents.toArray(),
            pages: await byDoc<Page>(db.pages),
            strokes,
            points,
            audioClips,
            pdfs,
            images,
            blobs,
          };
        },
      ),
    );
  }

  /**
   * Restores a snapshot. `merge` adds everything from the backup and replaces
   * items that share an id (i.e. restores older copies of the same notes);
   * `replace` first deletes the whole library on this device.
   */
  restore(snap: LibrarySnapshot, mode: RestoreMode): Promise<RestoreSummary> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction(
        'rw',
        [
          db.folders,
          db.documents,
          db.pages,
          db.strokes,
          db.audioClips,
          db.audioData,
          db.pdfs,
          db.pdfData,
          db.images,
          db.imageData,
          db.audioChunks,
        ],
        async () => {
          if (mode === 'replace') {
            await Promise.all([
              db.folders.clear(),
              db.documents.clear(),
              db.pages.clear(),
              db.strokes.clear(),
              db.audioClips.clear(),
              db.audioData.clear(),
              db.pdfs.clear(),
              db.pdfData.clear(),
              db.images.clear(),
              db.imageData.clear(),
              db.audioChunks.clear(),
            ]);
          }
          let offset = 0;
          const strokeRecords: StrokeRecord[] = snap.strokes.map(({ pointCount, ...rest }) => {
            const n = pointCount * 4;
            const points = snap.points.slice(offset, offset + n);
            offset += n;
            return { ...rest, points };
          });
          await db.folders.bulkPut(snap.folders);
          await db.documents.bulkPut(snap.documents);
          await db.pages.bulkPut(snap.pages);
          await db.strokes.bulkPut(strokeRecords);
          await db.audioClips.bulkPut(snap.audioClips);
          await db.pdfs.bulkPut(snap.pdfs);
          await db.images.bulkPut(snap.images);
          await db.audioData.bulkPut(snap.audioClips.map((c) => ({ clipId: c.id, data: snap.blobs.get(blobKey.audio(c.id))! })));
          await db.pdfData.bulkPut(snap.pdfs.map((p) => ({ pdfId: p.id, data: snap.blobs.get(blobKey.pdf(p.id))! })));
          await db.imageData.bulkPut(snap.images.map((i) => ({ imageId: i.id, data: snap.blobs.get(blobKey.image(i.id))! })));
          return {
            notebooks: snap.documents.filter((d) => d.kind === 'notebook').length,
            files: snap.documents.filter((d) => d.kind !== 'notebook').length,
            recordings: snap.audioClips.length,
            folders: snap.folders.length,
          };
        },
      ),
    );
  }
}
