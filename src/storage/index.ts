import { AudioRepo } from './audio';
import type { RepoContext } from './context';
import { NoteForgeDB } from './db';
import { DocumentRepo } from './documents';
import { BackupRepo } from './backup';
import { FilesRepo } from './files';
import { FolderRepo } from './folders';
import { PageRepo } from './pages';
import { PdfRepo } from './pdfs';
import { SectionRepo } from './sections';
import { SettingsRepo } from './settings';
import { StrokeRepo } from './strokes';

export interface Storage {
  db: NoteForgeDB;
  folders: FolderRepo;
  documents: DocumentRepo;
  pages: PageRepo;
  strokes: StrokeRepo;
  audio: AudioRepo;
  pdfs: PdfRepo;
  files: FilesRepo;
  backup: BackupRepo;
  sections: SectionRepo;
  settings: SettingsRepo;
}

export function createStorage(db: NoteForgeDB = new NoteForgeDB(), now: () => number = Date.now): Storage {
  const ctx: RepoContext = { db, now };
  return {
    db,
    folders: new FolderRepo(ctx),
    documents: new DocumentRepo(ctx),
    pages: new PageRepo(ctx),
    strokes: new StrokeRepo(ctx),
    audio: new AudioRepo(ctx),
    pdfs: new PdfRepo(ctx),
    files: new FilesRepo(ctx),
    backup: new BackupRepo(ctx),
    sections: new SectionRepo(ctx),
    settings: new SettingsRepo(ctx),
  };
}

/**
 * Asks the browser not to evict our data under storage pressure. Safari grants
 * this to Home Screen web apps; elsewhere it may be ignored. Returns whether
 * storage is persistent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return false;
  }
}

export { NoteForgeDB } from './db';
export * from './errors';
export type { StrokeChange } from './strokes';
export type { CreateNotebookInput, DocumentPatch, ImportPdfInput } from './documents';
export type { CreateFolderInput } from './folders';
export type { AddPageInput } from './pages';
export type { SaveClipInput } from './audio';
export type { SavePdfInput } from './pdfs';
export type { CreateFromFileOptions, UploadFile } from './files';
export type { BackupPart, BackupPlan, LibrarySnapshot, RestoreMode, RestoreSummary } from './backup';
export { BACKUP_PART_BYTES } from './backup';
export { imagePageSize, IMAGE_PAGE_LONG_SIDE, titleFromFileName } from './files';
