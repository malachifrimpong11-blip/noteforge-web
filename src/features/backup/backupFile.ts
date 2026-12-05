import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { blobKey, type LibrarySnapshot } from '../../storage/backup';

/**
 * The .noteforge backup file: a zip containing
 *   manifest.json   format, version, counts
 *   library.json    folders, documents, pages, strokes (without points), asset metadata
 *   ink.f32         every stroke point, packed little-endian float32 [x, y, pressure, t]
 *   audio/<id>, pdf/<id>, image/<id>   original bytes, stored uncompressed
 */
export const BACKUP_FORMAT = 'noteforge-backup';
/** v2 added multi-part backups (backupId, part, partCount). v1 files still restore. */
export const BACKUP_VERSION = 2;
export const BACKUP_EXTENSION = 'noteforge';

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  app: string;
  counts: { notebooks: number; files: number; recordings: number; folders: number; pages: number; strokes: number };
  /** Shared by every part of one backup. */
  backupId: string;
  /** 1-based part number and total parts; a small library is part 1 of 1. */
  part: number;
  partCount: number;
}

export interface EncodeOptions {
  createdAt?: number;
  backupId?: string;
  part?: number;
  partCount?: number;
}

export type BackupErrorReason = 'not-backup' | 'newer' | 'damaged' | 'mixed';

export class BackupError extends Error {
  constructor(
    readonly reason: BackupErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

const MESSAGES: Record<BackupErrorReason, string> = {
  'not-backup': 'That file isn’t a NoteForge backup. Choose a file ending in .noteforge.',
  newer: 'That backup was made by a newer version of NoteForge. Reload the app to update it, then try again.',
  damaged: 'That backup is damaged or incomplete, so nothing was restored.',
  mixed: 'Those files come from different backups. Restore one backup at a time.',
};

const backupError = (reason: BackupErrorReason) => new BackupError(reason, MESSAGES[reason]);

export function manifestFor(snap: LibrarySnapshot, opts: Required<EncodeOptions>): BackupManifest {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: opts.createdAt,
    app: 'NoteForge Web',
    backupId: opts.backupId,
    part: opts.part,
    partCount: opts.partCount,
    counts: {
      notebooks: snap.documents.filter((d) => d.kind === 'notebook').length,
      files: snap.documents.filter((d) => d.kind !== 'notebook').length,
      recordings: snap.audioClips.length,
      folders: snap.folders.length,
      pages: snap.pages.length,
      strokes: snap.strokes.length,
    },
  };
}

/** Packs a library snapshot (or one part of it) into backup file bytes. */
export function encodeBackup(snap: LibrarySnapshot, options: EncodeOptions | number = {}): Uint8Array {
  const o = typeof options === 'number' ? { createdAt: options } : options;
  const createdAt = o.createdAt ?? Date.now();
  const opts: Required<EncodeOptions> = {
    createdAt,
    backupId: o.backupId ?? `b${createdAt.toString(36)}`,
    part: o.part ?? 1,
    partCount: o.partCount ?? 1,
  };
  const { blobs, points, ...rest } = snap;
  const files: Zippable = {
    'manifest.json': strToU8(JSON.stringify(manifestFor(snap, opts), null, 2)),
    'library.json': strToU8(JSON.stringify(rest)),
    'ink.f32': new Uint8Array(points.buffer, points.byteOffset, points.byteLength),
  };
  // Audio, PDFs and photos are already compressed; storing them avoids slow, useless work.
  for (const [key, data] of blobs) files[key] = [new Uint8Array(data), { level: 0 }];
  return zipSync(files, { level: 6 });
}

function copyToArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.slice().buffer;
}

function parseManifest(manifestBytes: Uint8Array | undefined): BackupManifest {
  if (!manifestBytes) throw backupError('not-backup');
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes)) as BackupManifest;
  } catch {
    throw backupError('not-backup');
  }
  if (manifest?.format !== BACKUP_FORMAT) throw backupError('not-backup');
  if (typeof manifest.version !== 'number' || manifest.version > BACKUP_VERSION) throw backupError('newer');
  // v1 backups were always a single file.
  return {
    ...manifest,
    backupId: manifest.backupId ?? `v1-${manifest.createdAt}`,
    part: manifest.part ?? 1,
    partCount: manifest.partCount ?? 1,
  };
}

/** Reads just the manifest (cheap: the rest of the zip isn't inflated). */
export function readManifest(bytes: Uint8Array): BackupManifest {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, { filter: (f) => f.name === 'manifest.json' });
  } catch {
    throw backupError('not-backup');
  }
  return parseManifest(entries['manifest.json']);
}

/** Reads and validates backup file bytes. Throws BackupError with a user-facing message. */
export function decodeBackup(bytes: Uint8Array): { manifest: BackupManifest; snapshot: LibrarySnapshot } {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw backupError('not-backup');
  }
  const manifest = parseManifest(entries['manifest.json']);

  const libraryBytes = entries['library.json'];
  const inkBytes = entries['ink.f32'];
  if (!libraryBytes || !inkBytes || inkBytes.byteLength % 16 !== 0) throw backupError('damaged');

  let lib: Omit<LibrarySnapshot, 'points' | 'blobs'>;
  try {
    lib = JSON.parse(strFromU8(libraryBytes)) as Omit<LibrarySnapshot, 'points' | 'blobs'>;
  } catch {
    throw backupError('damaged');
  }
  const lists = ['folders', 'documents', 'pages', 'strokes', 'audioClips', 'pdfs', 'images'] as const;
  if (lists.some((k) => !Array.isArray(lib[k]))) throw backupError('damaged');

  const points = new Float32Array(copyToArrayBuffer(inkBytes));
  const expected = lib.strokes.reduce((n, s) => n + s.pointCount * 4, 0);
  if (expected !== points.length) throw backupError('damaged');

  const blobs = new Map<string, ArrayBuffer>();
  const need = [
    ...lib.audioClips.map((c) => blobKey.audio(c.id)),
    ...lib.pdfs.map((p) => blobKey.pdf(p.id)),
    ...lib.images.map((i) => blobKey.image(i.id)),
  ];
  for (const key of need) {
    const data = entries[key];
    if (!data) throw backupError('damaged');
    blobs.set(key, copyToArrayBuffer(data));
  }

  return { manifest, snapshot: { ...lib, points, blobs } };
}

/** "NoteForge backup 2026-12-04.noteforge", or "... (part 2 of 3).noteforge" for big libraries. */
export function backupFileName(date = new Date(), part = 1, partCount = 1): string {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const suffix = partCount > 1 ? ` (part ${part} of ${partCount})` : '';
  return `NoteForge backup ${d}${suffix}.${BACKUP_EXTENSION}`;
}

export interface BackupSet {
  backupId: string;
  createdAt: number;
  partCount: number;
  /** Part numbers present among the chosen files, ascending. */
  present: number[];
  missing: number[];
  counts: BackupManifest['counts'];
}

/**
 * Checks that the chosen files belong to one backup and sums what they hold.
 * Missing parts are allowed (each part restores on its own) but reported.
 */
export function describeBackupSet(manifests: readonly BackupManifest[]): BackupSet {
  const first = manifests[0];
  if (!first) throw backupError('not-backup');
  if (manifests.some((m) => m.backupId !== first.backupId)) throw backupError('mixed');
  const present = [...new Set(manifests.map((m) => m.part))].sort((a, b) => a - b);
  const missing = Array.from({ length: first.partCount }, (_, i) => i + 1).filter((n) => !present.includes(n));
  const unique = present.map((n) => manifests.find((m) => m.part === n)!);
  const sum = (k: keyof BackupManifest['counts']) => unique.reduce((acc, m) => acc + (m.counts[k] ?? 0), 0);
  return {
    backupId: first.backupId,
    createdAt: first.createdAt,
    partCount: first.partCount,
    present,
    missing,
    counts: {
      notebooks: sum('notebooks'),
      files: sum('files'),
      recordings: sum('recordings'),
      // Every part carries all folders.
      folders: unique.reduce((m, x) => Math.max(m, x.counts.folders ?? 0), 0),
      pages: sum('pages'),
      strokes: sum('strokes'),
    },
  };
}

/** Nudge to back up when there is something to lose and the last backup is old (or never happened). */
export const BACKUP_REMINDER_DAYS = 7;

export function needsBackupReminder(lastBackupAt: number | null, documentCount: number, now: number): boolean {
  if (documentCount === 0) return false;
  if (lastBackupAt === null) return true;
  return now - lastBackupAt > BACKUP_REMINDER_DAYS * 24 * 60 * 60 * 1000;
}
