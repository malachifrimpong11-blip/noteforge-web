import type { Id } from '../models/types';
import type { NoteForgeDB } from './db';
import { InvalidOperationError, EntityNotFoundError } from './errors';

export interface RepoContext {
  db: NoteForgeDB;
  /** Injectable clock so tests get deterministic timestamps. */
  now: () => number;
}

export function cleanName(name: string, what: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new InvalidOperationError(`${what} name cannot be empty`);
  return trimmed.slice(0, 200);
}

export function must<T>(value: T | undefined, entity: string, id: Id): T {
  if (value === undefined) throw new EntityNotFoundError(entity, id);
  return value;
}

/** Deletes documents and everything that belongs to them. Call inside a rw transaction over all tables. */
export async function deleteDocumentsCascade(db: NoteForgeDB, documentIds: Id[]): Promise<void> {
  if (documentIds.length === 0) return;
  const clipIds = await db.audioClips.where('documentId').anyOf(documentIds).primaryKeys();
  const pdfIds = await db.pdfs.where('documentId').anyOf(documentIds).primaryKeys();
  await db.strokes.where('documentId').anyOf(documentIds).delete();
  await db.pages.where('documentId').anyOf(documentIds).delete();
  await db.audioData.bulkDelete(clipIds);
  await db.audioChunks.where('documentId').anyOf(documentIds).delete();
  await db.audioClips.bulkDelete(clipIds);
  await db.pdfData.bulkDelete(pdfIds);
  await db.pdfs.bulkDelete(pdfIds);
  const imageIds = await db.images.where('documentId').anyOf(documentIds).primaryKeys();
  await db.imageData.bulkDelete(imageIds);
  await db.images.bulkDelete(imageIds);
  await db.documents.bulkDelete(documentIds);
}

/** Every table, for transactions that touch a whole document tree. */
export function allTables(db: NoteForgeDB) {
  return [
    db.folders,
    db.documents,
    db.pages,
    db.strokes,
    db.audioClips,
    db.audioData,
    db.pdfs,
    db.pdfData,
    db.audioChunks,
    db.images,
    db.imageData,
  ];
}
