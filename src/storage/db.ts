import { Dexie, type Table } from 'dexie';
import type { AppSettings, AudioClip, Folder, Id, NoteDocument, Page, PdfAsset } from '../models/types';
import type { StrokeRecord } from '../models/strokeCodec';

/** Raw audio bytes, kept apart from `AudioClip` so listing clips never loads audio. */
export interface AudioDataRecord {
  clipId: Id;
  data: ArrayBuffer;
}

/** Raw PDF bytes, kept apart from `PdfAsset` for the same reason. */
export interface PdfDataRecord {
  pdfId: Id;
  data: ArrayBuffer;
}

export interface SettingsRecord {
  key: 'app';
  value: AppSettings;
}

/**
 * IndexedDB schema. Binary payloads are stored as ArrayBuffer rather than Blob
 * because WebKit has a history of bugs persisting Blobs in IndexedDB.
 *
 * To change the schema, add a new `this.version(n + 1).stores(...)` block with
 * an upgrade function; never edit an existing version.
 */
export class NoteForgeDB extends Dexie {
  folders!: Table<Folder, Id>;
  documents!: Table<NoteDocument, Id>;
  pages!: Table<Page, Id>;
  strokes!: Table<StrokeRecord, Id>;
  audioClips!: Table<AudioClip, Id>;
  audioData!: Table<AudioDataRecord, Id>;
  pdfs!: Table<PdfAsset, Id>;
  pdfData!: Table<PdfDataRecord, Id>;
  settings!: Table<SettingsRecord, string>;

  constructor(name = 'noteforge') {
    super(name);
    this.version(1).stores({
      folders: 'id, parentId',
      documents: 'id, folderId, updatedAt, lastOpenedAt, *tags',
      pages: 'id, documentId',
      strokes: 'id, pageId, documentId, audioClipId',
      audioClips: 'id, documentId',
      audioData: 'clipId',
      pdfs: 'id, documentId',
      pdfData: 'pdfId',
      settings: 'key',
    });
  }
}
