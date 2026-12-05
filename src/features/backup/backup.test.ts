import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Storage } from '../../storage';
import { makeStroke, testStorage } from '../../test/helpers';
import {
  BACKUP_REMINDER_DAYS,
  BACKUP_VERSION,
  BackupError,
  backupFileName,
  decodeBackup,
  describeBackupSet,
  encodeBackup,
  needsBackupReminder,
  readManifest,
  type BackupManifest,
} from './backupFile';

const bytes = (...n: number[]) => new Uint8Array(n).buffer;

/** A library with a bit of everything: folder, notebook with audio-linked ink, PDF, photo, recording. */
async function seed(s: Storage) {
  const folder = await s.folders.create({ name: 'Biology' });
  const notebook = await s.documents.createNotebook({ title: 'Lecture 1', folderId: folder.id, tags: ['bio'] });
  const clip = await s.audio.save({ documentId: notebook.id, mimeType: 'audio/mp4', durationMs: 4000, data: bytes(1, 2, 3, 4) });
  const pageId = notebook.pageIds[0]!;
  const strokes = [
    makeStroke(pageId, notebook.id, { createdAt: 1, audio: { clipId: clip.id, offsetMs: 1500 } }),
    makeStroke(pageId, notebook.id, { createdAt: 2, tool: 'highlighter', color: '#ffd60a', width: 14 }, [
      { x: 1.25, y: 2.5, pressure: 0.33, t: 0 },
      { x: 100.125, y: 2.5, pressure: 0.66, t: 250 },
      { x: 200.5, y: 3.75, pressure: 1, t: 510 },
    ]),
  ];
  await s.strokes.apply({ put: strokes });
  const pdfDoc = await s.files.createDocument({
    kind: 'pdf',
    fileName: 'slides.pdf',
    data: new TextEncoder().encode('%PDF-1.7 slides').buffer,
    pages: [{ width: 612, height: 792 }],
  });
  const photo = await s.files.createDocument({
    kind: 'image',
    fileName: 'board.jpg',
    mimeType: 'image/jpeg',
    data: bytes(9, 9, 9),
    pixelWidth: 4000,
    pixelHeight: 3000,
  });
  return { folder, notebook, clip, strokes, pdfDoc, photo };
}

describe('backup round trip', () => {
  it('restores an identical library on another device', async () => {
    const source = testStorage();
    const seeded = await seed(source);
    const file = encodeBackup(await source.backup.snapshot(), 1_765_000_000_000);

    const { manifest, snapshot } = decodeBackup(file);
    expect(manifest).toMatchObject({ format: 'noteforge-backup', version: BACKUP_VERSION, createdAt: 1_765_000_000_000 });
    expect(manifest.counts).toMatchObject({ notebooks: 1, files: 2, recordings: 1, folders: 1, strokes: 2 });

    const target = testStorage();
    const summary = await target.backup.restore(snapshot, 'replace');
    expect(summary).toEqual({ notebooks: 1, files: 2, recordings: 1, folders: 1 });

    // Library structure.
    expect((await target.folders.listAll()).map((f) => f.name)).toEqual(['Biology']);
    expect((await target.documents.listAll()).map((d) => d.title).sort()).toEqual(['Lecture 1', 'board', 'slides']);
    expect(await target.documents.get(seeded.notebook.id)).toEqual(await source.documents.get(seeded.notebook.id));
    expect(await target.pages.listForDocument(seeded.photo.id)).toEqual(await source.pages.listForDocument(seeded.photo.id));

    // Ink, exactly (points are stored as packed float32 in both places).
    expect(await target.strokes.listForDocument(seeded.notebook.id)).toEqual(
      await source.strokes.listForDocument(seeded.notebook.id),
    );
    // Audio sync survives: the stroke still points at the restored recording.
    expect((await target.strokes.listForClip(seeded.clip.id)).map((x) => x.id)).toEqual([seeded.strokes[0]!.id]);

    // Original bytes of the recording, PDF and photo.
    const blobText = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
    expect(await blobText(await target.audio.getBlob(seeded.clip.id))).toEqual(new Uint8Array([1, 2, 3, 4]));
    const [pdfFile] = await target.files.listForDocument(seeded.pdfDoc.id);
    expect(new TextDecoder().decode(await target.pdfs.getData(pdfFile!.id))).toBe('%PDF-1.7 slides');
    const [photoFile] = await target.files.listForDocument(seeded.photo.id);
    expect(await blobText((await target.files.getOriginal('image', photoFile!.id)).blob)).toEqual(new Uint8Array([9, 9, 9]));
  });

  it('stores media uncompressed and ink packed in the zip', async () => {
    const s = testStorage();
    const { clip } = await seed(s);
    const entries = unzipSync(encodeBackup(await s.backup.snapshot()));
    expect(Object.keys(entries)).toEqual(
      expect.arrayContaining(['manifest.json', 'library.json', 'ink.f32', `audio/${clip.id}`]),
    );
    expect(entries['ink.f32']!.byteLength).toBe((2 + 3) * 4 * 4); // 5 points x 4 floats x 4 bytes
  });

  it('merge keeps what is on the device and resets shared notes to the backup', async () => {
    const source = testStorage();
    const { notebook } = await seed(source);
    const backup = decodeBackup(encodeBackup(await source.backup.snapshot())).snapshot;

    // The device has its own extra notebook, and has renamed the shared one since the backup.
    const device = testStorage();
    await device.backup.restore(backup, 'replace');
    const extra = await device.documents.createNotebook({ title: 'Made later' });
    await device.documents.rename(notebook.id, 'Renamed after backup');

    await device.backup.restore(backup, 'merge');
    expect((await device.documents.get(extra.id)).title).toBe('Made later');
    expect((await device.documents.get(notebook.id)).title).toBe('Lecture 1');
  });

  it('replace removes everything that is not in the backup', async () => {
    const source = testStorage();
    await seed(source);
    const backup = decodeBackup(encodeBackup(await source.backup.snapshot())).snapshot;
    const device = testStorage();
    const local = await device.documents.createNotebook({ title: 'Only here' });
    await device.audio.appendChunk({ clipId: 'x', documentId: local.id, pageId: null, mimeType: 'audio/mp4', seq: 0, elapsedMs: 1, data: bytes(1) });

    await device.backup.restore(backup, 'replace');
    expect((await device.documents.listAll()).some((d) => d.id === local.id)).toBe(false);
    expect(await device.db.audioChunks.count()).toBe(0);
  });

  it('backs up and restores an empty library', async () => {
    const empty = decodeBackup(encodeBackup(await testStorage().backup.snapshot()));
    expect(empty.manifest.counts.notebooks).toBe(0);
    const device = testStorage();
    await device.documents.createNotebook();
    await device.backup.restore(empty.snapshot, 'replace');
    expect(await device.documents.listAll()).toEqual([]);
  });
});

describe('bad backup files', () => {
  const reasonOf = (file: Uint8Array) => {
    try {
      decodeBackup(file);
      return 'ok';
    } catch (e) {
      expect(e).toBeInstanceOf(BackupError);
      return (e as BackupError).reason;
    }
  };
  const manifest = (over: object = {}) =>
    strToU8(JSON.stringify({ format: 'noteforge-backup', version: 1, createdAt: 0, app: 'x', counts: {}, ...over }));

  it('rejects files that are not backups', () => {
    expect(reasonOf(strToU8('%PDF-1.7 not a zip'))).toBe('not-backup');
    expect(reasonOf(zipSync({ 'readme.txt': strToU8('hi') }))).toBe('not-backup');
    expect(reasonOf(zipSync({ 'manifest.json': manifest({ format: 'other-app' }) }))).toBe('not-backup');
  });

  it('asks for an update for backups from a newer version', () => {
    expect(reasonOf(zipSync({ 'manifest.json': manifest({ version: BACKUP_VERSION + 1 }) }))).toBe('newer');
  });

  it('refuses incomplete backups instead of half-restoring them', async () => {
    const s = testStorage();
    const { clip } = await seed(s);
    const entries = unzipSync(encodeBackup(await s.backup.snapshot()));
    const without = (key: string) => {
      const copy = { ...entries };
      delete copy[key];
      return zipSync(copy);
    };
    expect(reasonOf(without(`audio/${clip.id}`))).toBe('damaged');
    expect(reasonOf(without('ink.f32'))).toBe('damaged');
    expect(reasonOf(zipSync({ ...entries, 'ink.f32': new Uint8Array(16) }))).toBe('damaged'); // point count mismatch
    expect(reasonOf(zipSync({ ...entries, 'library.json': strToU8('{not json') }))).toBe('damaged');
  });
});

describe('backup reminder and file name', () => {
  const day = 24 * 60 * 60 * 1000;
  it('reminds when there are notes and no recent backup', () => {
    const now = 100 * day;
    expect(needsBackupReminder(null, 0, now)).toBe(false); // nothing to lose
    expect(needsBackupReminder(null, 3, now)).toBe(true);
    expect(needsBackupReminder(now - 2 * day, 3, now)).toBe(false);
    expect(needsBackupReminder(now - (BACKUP_REMINDER_DAYS + 1) * day, 3, now)).toBe(true);
  });

  it('names backups by date, and numbers parts', () => {
    expect(backupFileName(new Date(2026, 11, 4))).toBe('NoteForge backup 2026-12-04.noteforge');
    expect(backupFileName(new Date(2026, 11, 4), 2, 3)).toBe('NoteForge backup 2026-12-04 (part 2 of 3).noteforge');
  });
});

describe('multi-part backups', () => {
  it('fits a small library in one part and splits a big one without splitting notebooks', async () => {
    const s = testStorage();
    const { notebook, pdfDoc, photo } = await seed(s);
    const one = await s.backup.planParts(100 * 1024 * 1024);
    expect(one.parts).toHaveLength(1);
    expect(one.parts[0]!.documentIds.sort()).toEqual([notebook.id, pdfDoc.id, photo.id].sort());
    expect(one.totalBytes).toBeGreaterThan(0);

    // A limit smaller than any notebook: every notebook gets a part of its own.
    const tiny = await s.backup.planParts(1);
    expect(tiny.parts.map((p) => p.documentIds.length)).toEqual([1, 1, 1]);
    expect(new Set(tiny.parts.flatMap((p) => p.documentIds)).size).toBe(3);

    expect((await testStorage().backup.planParts(1)).parts).toEqual([{ documentIds: [], bytes: 0 }]);
  });

  it('restores the same library from its parts as from a single file', async () => {
    const source = testStorage();
    const seeded = await seed(source);
    const plan = await source.backup.planParts(1);
    const files: Uint8Array[] = [];
    for (const [i, part] of plan.parts.entries()) {
      files.push(
        encodeBackup(await source.backup.snapshot(part.documentIds), {
          createdAt: 1000,
          backupId: 'same-backup',
          part: i + 1,
          partCount: plan.parts.length,
        }),
      );
    }
    const set = describeBackupSet(files.map(readManifest));
    expect(set).toMatchObject({ backupId: 'same-backup', partCount: 3, present: [1, 2, 3], missing: [] });
    expect(set.counts).toMatchObject({ notebooks: 1, files: 2, recordings: 1, folders: 1 });

    const fromParts = testStorage();
    for (const [i, f] of files.entries()) await fromParts.backup.restore(decodeBackup(f).snapshot, i === 0 ? 'replace' : 'merge');
    const fromSingle = testStorage();
    await fromSingle.backup.restore(decodeBackup(encodeBackup(await source.backup.snapshot())).snapshot, 'replace');

    const sorted = async (st: Storage) => (await st.documents.listAll()).sort((a, b) => a.id.localeCompare(b.id));
    expect(await sorted(fromParts)).toEqual(await sorted(fromSingle));
    expect(await fromParts.strokes.listForDocument(seeded.notebook.id)).toEqual(
      await source.strokes.listForDocument(seeded.notebook.id),
    );
    expect(await fromParts.db.audioData.count()).toBe(1);
    expect(await fromParts.db.imageData.count()).toBe(1);
    expect(await fromParts.db.pdfData.count()).toBe(1);
    // Every part carries the folders, so a notebook's folder exists whichever part arrives first.
    for (const f of files) expect(decodeBackup(f).snapshot.folders).toHaveLength(1);
  });

  it('reports missing parts and refuses files from different backups', () => {
    const m = (backupId: string, part: number, partCount = 3): BackupManifest => ({
      format: 'noteforge-backup',
      version: 2,
      createdAt: 0,
      app: 'x',
      backupId,
      part,
      partCount,
      counts: { notebooks: 1, files: 0, recordings: 0, folders: 2, pages: 1, strokes: 0 },
    });
    expect(describeBackupSet([m('a', 3), m('a', 1)])).toMatchObject({ present: [1, 3], missing: [2] });
    expect(describeBackupSet([m('a', 1), m('a', 1)]).counts.notebooks).toBe(1); // same part chosen twice
    expect(() => describeBackupSet([m('a', 1), m('b', 2)])).toThrow(/different backups/);
  });

  it('still restores version-1 backups made before multi-part support', async () => {
    const s = testStorage();
    await seed(s);
    const entries = unzipSync(encodeBackup(await s.backup.snapshot(), 5000));
    const v1 = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
    delete v1.backupId;
    delete v1.part;
    delete v1.partCount;
    v1.version = 1;
    const file = zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(v1)) });
    expect(readManifest(file)).toMatchObject({ version: 1, part: 1, partCount: 1, backupId: 'v1-5000' });
    const target = testStorage();
    await target.backup.restore(decodeBackup(file).snapshot, 'replace');
    expect(await target.documents.listAll()).toHaveLength(3);
  });
});
