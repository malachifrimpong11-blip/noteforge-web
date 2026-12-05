import { Dexie, type Table } from 'dexie';
import type { AppSettings, AudioClip, Folder, Id, ImageAsset, NoteDocument, Page, PdfAsset } from '../models/types';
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

/**
 * A piece of an in-progress recording, saved as MediaRecorder delivers it so a
 * crash or a killed tab loses at most about a second of audio. Removed once
 * the finished clip is saved; leftovers are reassembled on the next launch.
 */
export interface AudioChunkRecord {
  id?: number;
  clipId: Id;
  documentId: Id;
  pageId: Id | null;
  mimeType: string;
  seq: number;
  /** Recorded milliseconds at the end of this chunk. */
  elapsedMs: number;
  data: ArrayBuffer;
  createdAt: number;
}

export interface ImageDataRecord {
  imageId: Id;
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
  audioChunks!: Table<AudioChunkRecord, number>;
  images!: Table<ImageAsset, Id>;
  imageData!: Table<ImageDataRecord, Id>;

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
    // v2: crash-safe recordings.
    this.version(2).stores({
      audioChunks: '++id, clipId, documentId',
    });
    // v3: uploaded image files.
    this.version(3).stores({
      images: 'id, documentId',
      imageData: 'imageId',
    });
  }
}
