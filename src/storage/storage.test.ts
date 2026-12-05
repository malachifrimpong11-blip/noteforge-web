import { beforeEach, describe, expect, it } from 'vitest';
import { makeStroke, testStorage } from '../test/helpers';
import {
  InvalidOperationError,
  EntityNotFoundError,
  StorageQuotaError,
  toStorageError,
  type Storage,
} from './index';

let s: Storage;
beforeEach(() => {
  s = testStorage();
});

describe('folders', () => {
  it('creates nested folders and lists children by parent', async () => {
    const school = await s.folders.create({ name: '  School ' });
    const bio = await s.folders.create({ name: 'Biology', parentId: school.id });
    await s.folders.create({ name: 'art' });

    expect(school.name).toBe('School');
    expect((await s.folders.list(null)).map((f) => f.name)).toEqual(['art', 'School']);
    expect((await s.folders.list(school.id)).map((f) => f.id)).toEqual([bio.id]);
  });

  it('rejects empty names and unknown parents', async () => {
    await expect(s.folders.create({ name: '   ' })).rejects.toBeInstanceOf(InvalidOperationError);
    await expect(s.folders.create({ name: 'x', parentId: 'nope' })).rejects.toBeInstanceOf(EntityNotFoundError);
  });

  it('renames and refuses moves that would create a cycle', async () => {
    const a = await s.folders.create({ name: 'A' });
    const b = await s.folders.create({ name: 'B', parentId: a.id });
    const c = await s.folders.create({ name: 'C', parentId: b.id });

    await s.folders.rename(a.id, 'Alpha');
    expect((await s.folders.get(a.id)).name).toBe('Alpha');
    await expect(s.folders.move(a.id, c.id)).rejects.toBeInstanceOf(InvalidOperationError);
    await expect(s.folders.move(a.id, a.id)).rejects.toBeInstanceOf(InvalidOperationError);

    await s.folders.move(c.id, null);
    expect((await s.folders.get(c.id)).parentId).toBeNull();
  });

  it('deletes subfolders and every document inside them', async () => {
    const a = await s.folders.create({ name: 'A' });
    const b = await s.folders.create({ name: 'B', parentId: a.id });
    const keep = await s.documents.createNotebook({ title: 'Keep' });
    const doomed = await s.documents.createNotebook({ title: 'Doomed', folderId: b.id });
    await s.strokes.apply({ put: [makeStroke(doomed.pageIds[0]!, doomed.id)] });

    await s.folders.delete(a.id);

    expect(await s.folders.listAll()).toEqual([]);
    expect((await s.documents.listAll()).map((d) => d.id)).toEqual([keep.id]);
    expect(await s.db.pages.where('documentId').equals(doomed.id).count()).toBe(0);
    expect(await s.db.strokes.count()).toBe(0);
  });
});

describe('documents', () => {
  it('creates a notebook with one page sized from its paper', async () => {
    const doc = await s.documents.createNotebook({
      title: 'Physics',
      paper: { size: 'a4', orientation: 'landscape' },
      template: 'grid',
    });
    const pages = await s.pages.listForDocument(doc.id);

    expect(doc.kind).toBe('notebook');
    expect(doc.lastOpenedAt).toBeNull();
    expect(pages).toHaveLength(1);
    expect(pages[0]!.width).toBeGreaterThan(pages[0]!.height);
    expect(pages[0]!.background).toEqual({ kind: 'template', template: 'grid' });
  });

  it('renames, moves, updates and bumps updatedAt', async () => {
    const folder = await s.folders.create({ name: 'F' });
    const doc = await s.documents.createNotebook({ title: 'Old' });

    await s.documents.rename(doc.id, 'New');
    await s.documents.move(doc.id, folder.id);
    await s.documents.update(doc.id, { layout: 'continuous' });
    const after = await s.documents.get(doc.id);

    expect(after.title).toBe('New');
    expect(after.folderId).toBe(folder.id);
    expect(after.layout).toBe('continuous');
    expect(after.updatedAt).toBeGreaterThan(doc.updatedAt);
    expect(await s.documents.listInFolder(null)).toEqual([]);
    expect((await s.documents.listInFolder(folder.id)).map((d) => d.id)).toEqual([doc.id]);
    await expect(s.documents.move(doc.id, 'missing')).rejects.toBeInstanceOf(EntityNotFoundError);
    await expect(s.documents.rename('missing', 'x')).rejects.toBeInstanceOf(EntityNotFoundError);
  });

  it('normalizes tags and lists by tag', async () => {
    const a = await s.documents.createNotebook({ title: 'A', tags: ['Exam Prep', 'bio', 'BIO'] });
    await s.documents.createNotebook({ title: 'B', tags: ['art'] });

    expect(a.tags).toEqual(['bio', 'exam-prep']);
    expect(await s.documents.allTags()).toEqual(['art', 'bio', 'exam-prep']);
    expect((await s.documents.listByTag('Exam prep')).map((d) => d.id)).toEqual([a.id]);

    await s.documents.setTags(a.id, []);
    expect(await s.documents.allTags()).toEqual(['art']);
  });

  it('lists recents by last opened, skipping never-opened documents', async () => {
    const a = await s.documents.createNotebook({ title: 'A' });
    const b = await s.documents.createNotebook({ title: 'B' });
    await s.documents.createNotebook({ title: 'C' });
    await s.documents.markOpened(a.id);
    await s.documents.markOpened(b.id);

    expect((await s.documents.listRecent()).map((d) => d.title)).toEqual(['B', 'A']);
    expect((await s.documents.listRecent(1)).map((d) => d.title)).toEqual(['B']);
  });

  it('duplicates deeply and remaps pages, strokes, audio and PDFs', async () => {
    const src = await s.documents.createNotebook({ title: 'Lecture', tags: ['bio'] });
    const page2 = await s.pages.add(src.id);
    const clip = await s.audio.save({
      documentId: src.id,
      pageId: page2.id,
      mimeType: 'audio/mp4',
      durationMs: 5000,
      data: new Uint8Array([1, 2, 3]).buffer,
    });
    const pdf = await s.pdfs.save({
      documentId: src.id,
      fileName: 'slides.pdf',
      pageCount: 1,
      data: new Uint8Array([37, 80, 68, 70]).buffer,
    });
    await s.db.pages.update(page2.id, { background: { kind: 'pdf', pdfId: pdf.id, pdfPageIndex: 0 } });
    await s.strokes.apply({
      put: [makeStroke(page2.id, src.id, { audio: { clipId: clip.id, offsetMs: 1200 } })],
    });

    const copy = await s.documents.duplicate(src.id);
    const copyPages = await s.pages.listForDocument(copy.id);
    const copyStrokes = await s.strokes.listForDocument(copy.id);
    const copyClips = await s.audio.listForDocument(copy.id);
    const copyPdfs = await s.pdfs.listForDocument(copy.id);

    expect(copy.title).toBe('Lecture copy');
    expect(copy.tags).toEqual(['bio']);
    expect(copyPages).toHaveLength(2);
    expect(copyPages.map((p) => p.id)).not.toContain(page2.id);
    expect(copyPages[1]!.background).toEqual({ kind: 'pdf', pdfId: copyPdfs[0]!.id, pdfPageIndex: 0 });
    expect(copyClips[0]!.pageId).toBe(copyPages[1]!.id);
    expect(copyStrokes[0]!.pageId).toBe(copyPages[1]!.id);
    expect(copyStrokes[0]!.audio).toEqual({ clipId: copyClips[0]!.id, offsetMs: 1200 });
    expect(new Uint8Array(await s.pdfs.getData(copyPdfs[0]!.id))).toEqual(new Uint8Array([37, 80, 68, 70]));

    // The original is untouched.
    expect(await s.strokes.listForDocument(src.id)).toHaveLength(1);
  });

  it('deletes a document with all its pages, strokes, audio and PDFs', async () => {
    const doc = await s.documents.createNotebook();
    const other = await s.documents.createNotebook();
    await s.strokes.apply({ put: [makeStroke(doc.pageIds[0]!, doc.id)] });
    await s.audio.save({ documentId: doc.id, mimeType: 'audio/webm', durationMs: 1, data: new ArrayBuffer(4) });
    await s.pdfs.save({ documentId: doc.id, fileName: 'a.pdf', pageCount: 1, data: new ArrayBuffer(4) });

    await s.documents.delete(doc.id);

    expect((await s.documents.listAll()).map((d) => d.id)).toEqual([other.id]);
    expect(await s.db.pages.count()).toBe(1);
    expect(await s.db.strokes.count()).toBe(0);
    expect(await s.db.audioClips.count()).toBe(0);
    expect(await s.db.audioData.count()).toBe(0);
    expect(await s.db.pdfs.count()).toBe(0);
    expect(await s.db.pdfData.count()).toBe(0);
  });
});

describe('PDF import', () => {
  it('stores the file once and creates one page per PDF page with its own size', async () => {
    const folder = await s.folders.create({ name: 'Slides' });
    const data = new TextEncoder().encode('%PDF-1.7 fake').buffer;
    const doc = await s.documents.importPdf({
      fileName: 'Week 3 Genetics.PDF',
      data,
      folderId: folder.id,
      pages: [
        { width: 612, height: 792 },
        { width: 792, height: 612 },
      ],
    });

    expect(doc.kind).toBe('pdf');
    expect(doc.title).toBe('Week 3 Genetics');
    expect(doc.folderId).toBe(folder.id);
    expect(doc.layout).toBe('continuous');
    const pages = await s.pages.listForDocument(doc.id);
    const [pdf] = await s.pdfs.listForDocument(doc.id);
    expect(pdf).toMatchObject({ fileName: 'Week 3 Genetics.PDF', pageCount: 2, sizeBytes: data.byteLength });
    expect(pages.map((p) => [p.width, p.height, p.background])).toEqual([
      [612, 792, { kind: 'pdf', pdfId: pdf!.id, pdfPageIndex: 0 }],
      [792, 612, { kind: 'pdf', pdfId: pdf!.id, pdfPageIndex: 1 }],
    ]);
    expect(new TextDecoder().decode(await s.pdfs.getData(pdf!.id))).toBe('%PDF-1.7 fake');
  });

  it('refuses an empty page list and cleans up with the document', async () => {
    await expect(s.documents.importPdf({ fileName: 'x.pdf', data: new ArrayBuffer(4), pages: [] })).rejects.toBeInstanceOf(
      InvalidOperationError,
    );
    const doc = await s.documents.importPdf({ fileName: 'x.pdf', data: new ArrayBuffer(4), pages: [{ width: 100, height: 100 }] });
    await s.documents.delete(doc.id);
    expect(await s.db.pdfs.count()).toBe(0);
    expect(await s.db.pdfData.count()).toBe(0);
    expect(await s.db.pages.count()).toBe(0);
  });
});

describe('uploaded files', () => {
  const image = (name = 'board.jpg') => ({
    kind: 'image' as const,
    fileName: name,
    mimeType: 'image/jpeg',
    data: new Uint8Array([7, 7, 7]).buffer,
    pixelWidth: 4000,
    pixelHeight: 3000,
  });
  const pdf = (pages = 2) => ({
    kind: 'pdf' as const,
    fileName: 'slides.pdf',
    data: new TextEncoder().encode('%PDF-1.7').buffer,
    pages: Array.from({ length: pages }, () => ({ width: 612, height: 792 })),
  });

  it('creates an image document: one page sized from the photo, lined paper for added note pages', async () => {
    const doc = await s.files.createDocument(image('Whiteboard.JPG'));
    expect(doc).toMatchObject({ kind: 'image', title: 'Whiteboard', defaultTemplate: 'lined', layout: 'paged' });
    expect(doc.paper.orientation).toBe('landscape');
    const [page] = await s.pages.listForDocument(doc.id);
    expect(page!.width).toBe(842);
    expect(page!.height).toBe(631.5);
    expect(page!.background.kind).toBe('image');
    const imageId = page!.background.kind === 'image' ? page!.background.imageId : '';
    expect((await s.files.getImage(imageId)).pixelWidth).toBe(4000);
    expect(new Uint8Array(await (await s.files.getImageBlob(imageId)).arrayBuffer())).toEqual(new Uint8Array([7, 7, 7]));

    // Notes alongside the file: an added page is lined paper at the document's paper size.
    const note = await s.pages.add(doc.id, { afterPageId: page!.id });
    expect(note.background).toEqual({ kind: 'template', template: 'lined' });
  });

  it('inserts a file’s pages into an existing notebook, in order, after a given page', async () => {
    const doc = await s.documents.createNotebook({ title: 'Lecture' });
    const first = doc.pageIds[0]!;
    const last = (await s.pages.add(doc.id)).id;
    const inserted = await s.files.insertPages(doc.id, pdf(2), first);
    const photo = await s.files.insertPages(doc.id, image());
    const order = (await s.documents.get(doc.id)).pageIds;
    expect(order).toEqual([first, inserted[0]!.id, inserted[1]!.id, last, photo[0]!.id]);
    expect((await s.documents.get(doc.id)).kind).toBe('notebook');
    expect((await s.files.listForDocument(doc.id)).map((f) => [f.kind, f.fileName])).toEqual([
      ['pdf', 'slides.pdf'],
      ['image', 'board.jpg'],
    ]);
  });

  it('returns originals for download', async () => {
    const doc = await s.files.createDocument(image('scan.jpg'));
    const [file] = await s.files.listForDocument(doc.id);
    const original = await s.files.getOriginal(file!.kind, file!.id);
    expect(original.fileName).toBe('scan.jpg');
    expect(original.blob.type).toBe('image/jpeg');
    const pdfDoc = await s.files.createDocument(pdf(1));
    const [pdfFile] = await s.files.listForDocument(pdfDoc.id);
    expect((await s.files.getOriginal('pdf', pdfFile!.id)).blob.type).toBe('application/pdf');
  });

  it('duplicates image pages with their own copy of the image, and deletes images with the document', async () => {
    const doc = await s.files.createDocument(image());
    const copy = await s.documents.duplicate(doc.id);
    const [orig] = await s.pages.listForDocument(doc.id);
    const [dup] = await s.pages.listForDocument(copy.id);
    const idOf = (p: typeof orig) => (p!.background.kind === 'image' ? p!.background.imageId : '');
    expect(idOf(dup)).not.toBe(idOf(orig));
    expect((await s.files.getImage(idOf(dup))).documentId).toBe(copy.id);

    await s.documents.delete(doc.id);
    await s.documents.delete(copy.id);
    expect(await s.db.images.count()).toBe(0);
    expect(await s.db.imageData.count()).toBe(0);
  });
});

describe('pages', () => {
  it('adds pages at the end or after a given page, using the default template', async () => {
    const doc = await s.documents.createNotebook({ template: 'dot-grid' });
    const first = doc.pageIds[0]!;
    const last = await s.pages.add(doc.id);
    const middle = await s.pages.add(doc.id, { afterPageId: first, template: 'blank' });

    const pages = await s.pages.listForDocument(doc.id);
    expect(pages.map((p) => p.id)).toEqual([first, middle.id, last.id]);
    expect(last.background).toEqual({ kind: 'template', template: 'dot-grid' });
    expect(middle.background).toEqual({ kind: 'template', template: 'blank' });
  });

  it('duplicates a page with its strokes right after the original', async () => {
    const doc = await s.documents.createNotebook();
    const p1 = doc.pageIds[0]!;
    const p2 = await s.pages.add(doc.id);
    await s.strokes.apply({ put: [makeStroke(p1, doc.id), makeStroke(p1, doc.id)] });

    const copy = await s.pages.duplicate(p1);

    expect((await s.documents.get(doc.id)).pageIds).toEqual([p1, copy.id, p2.id]);
    expect(await s.strokes.listForPage(copy.id)).toHaveLength(2);
    expect(await s.strokes.listForPage(p1)).toHaveLength(2);
  });

  it('deletes pages with their strokes but never the last page', async () => {
    const doc = await s.documents.createNotebook();
    const p1 = doc.pageIds[0]!;
    const p2 = await s.pages.add(doc.id);
    await s.strokes.apply({ put: [makeStroke(p2.id, doc.id)] });

    await s.pages.delete(p2.id);
    expect((await s.documents.get(doc.id)).pageIds).toEqual([p1]);
    expect(await s.db.strokes.count()).toBe(0);
    await expect(s.pages.delete(p1)).rejects.toBeInstanceOf(InvalidOperationError);
  });

  it('reorders and moves pages, validating the new order', async () => {
    const doc = await s.documents.createNotebook();
    const a = doc.pageIds[0]!;
    const b = (await s.pages.add(doc.id)).id;
    const c = (await s.pages.add(doc.id)).id;

    await s.pages.reorder(doc.id, [c, a, b]);
    expect((await s.documents.get(doc.id)).pageIds).toEqual([c, a, b]);

    await s.pages.move(doc.id, c, 99);
    expect((await s.documents.get(doc.id)).pageIds).toEqual([a, b, c]);

    await expect(s.pages.reorder(doc.id, [a, b])).rejects.toBeInstanceOf(InvalidOperationError);
    await expect(s.pages.reorder(doc.id, [a, a, b])).rejects.toBeInstanceOf(InvalidOperationError);
    await expect(s.pages.reorder(doc.id, [a, b, 'x'])).rejects.toBeInstanceOf(InvalidOperationError);
  });

  it('changes templates on template pages only', async () => {
    const doc = await s.documents.createNotebook();
    const pageId = doc.pageIds[0]!;
    await s.pages.setTemplate(pageId, 'grid');
    expect((await s.pages.get(pageId)).background).toEqual({ kind: 'template', template: 'grid' });

    await s.db.pages.update(pageId, { background: { kind: 'pdf', pdfId: 'x', pdfPageIndex: 0 } });
    await expect(s.pages.setTemplate(pageId, 'blank')).rejects.toBeInstanceOf(InvalidOperationError);
  });
});

describe('strokes', () => {
  it('applies puts and removes atomically and bumps the document', async () => {
    const doc = await s.documents.createNotebook();
    const pageId = doc.pageIds[0]!;
    const a = makeStroke(pageId, doc.id, { createdAt: 1 });
    const b = makeStroke(pageId, doc.id, { createdAt: 2 });
    await s.strokes.apply({ put: [a, b] });
    const before = (await s.documents.get(doc.id)).updatedAt;

    // Recolor a and erase b in one edit.
    await s.strokes.apply({ put: [{ ...a, color: '#e5484d' }], remove: [b.id] });

    const strokes = await s.strokes.listForPage(pageId);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]!.color).toBe('#e5484d');
    expect((await s.documents.get(doc.id)).updatedAt).toBeGreaterThan(before);

    // Erase-only edits still bump the document.
    const beforeErase = (await s.documents.get(doc.id)).updatedAt;
    await s.strokes.apply({ remove: [a.id] });
    expect((await s.documents.get(doc.id)).updatedAt).toBeGreaterThan(beforeErase);
  });

  it('lists strokes for an audio clip ordered by clip offset', async () => {
    const doc = await s.documents.createNotebook();
    const pageId = doc.pageIds[0]!;
    const late = makeStroke(pageId, doc.id, { audio: { clipId: 'c1', offsetMs: 9000 }, createdAt: 1 });
    const early = makeStroke(pageId, doc.id, { audio: { clipId: 'c1', offsetMs: 500 }, createdAt: 2 });
    const unlinked = makeStroke(pageId, doc.id, { createdAt: 3 });
    await s.strokes.apply({ put: [late, early, unlinked] });

    expect((await s.strokes.listForClip('c1')).map((x) => x.id)).toEqual([early.id, late.id]);
  });
});

describe('audio', () => {
  it('saves a clip under a pre-allocated id and returns a typed blob', async () => {
    const doc = await s.documents.createNotebook();
    const clip = await s.audio.save({
      id: 'clip-from-recorder',
      documentId: doc.id,
      mimeType: 'audio/webm;codecs=opus',
      durationMs: 1234.6,
      data: new Uint8Array([9, 8, 7, 6]).buffer,
    });

    expect(clip.id).toBe('clip-from-recorder');
    expect(clip.title).toBe('Recording 1');
    expect(clip.durationMs).toBe(1235);
    expect(clip.sizeBytes).toBe(4);
    const blob = await s.audio.getBlob(clip.id);
    expect(blob.type).toBe('audio/webm;codecs=opus');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7, 6]));
    await expect(s.audio.getBlob('missing')).rejects.toBeInstanceOf(EntityNotFoundError);
  });

  it('deleting a clip keeps the ink but drops the audio link', async () => {
    const doc = await s.documents.createNotebook();
    const clip = await s.audio.save({ documentId: doc.id, mimeType: 'audio/mp4', durationMs: 10, data: new ArrayBuffer(1) });
    const stroke = makeStroke(doc.pageIds[0]!, doc.id, { audio: { clipId: clip.id, offsetMs: 3 } });
    await s.strokes.apply({ put: [stroke] });

    await s.audio.delete(clip.id);

    const strokes = await s.strokes.listForPage(doc.pageIds[0]!);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]!.audio).toBeNull();
    expect(await s.db.audioData.count()).toBe(0);
  });
});

describe('crash-safe recordings', () => {
  const chunk = (clipId: string, documentId: string, seq: number, text: string, elapsedMs: number) => ({
    clipId,
    documentId,
    pageId: null,
    mimeType: 'audio/mp4',
    seq,
    elapsedMs,
    data: new TextEncoder().encode(text).buffer,
  });

  it('clears backup chunks once the finished clip is saved', async () => {
    const doc = await s.documents.createNotebook();
    await s.audio.appendChunk(chunk('c1', doc.id, 0, 'aa', 1000));
    await s.audio.appendChunk(chunk('c1', doc.id, 1, 'bb', 2000));
    await s.audio.save({ id: 'c1', documentId: doc.id, mimeType: 'audio/mp4', durationMs: 2000, data: new ArrayBuffer(4) });
    expect(await s.db.audioChunks.count()).toBe(0);
    expect(await s.audio.recoverOrphans()).toEqual([]);
  });

  it('rebuilds an interrupted recording from its chunks, in order, and relinks its ink', async () => {
    const doc = await s.documents.createNotebook();
    const stroke = makeStroke(doc.pageIds[0]!, doc.id, { audio: { clipId: 'lost', offsetMs: 1500 } });
    await s.strokes.apply({ put: [stroke] });
    // Chunks can land out of order; seq decides.
    await s.audio.appendChunk(chunk('lost', doc.id, 1, 'world', 2000));
    await s.audio.appendChunk(chunk('lost', doc.id, 0, 'hello ', 1000));
    await s.audio.appendChunk(chunk('lost', doc.id, 2, '!', 2400));

    const [clip] = await s.audio.recoverOrphans();
    expect(clip).toMatchObject({ id: 'lost', documentId: doc.id, durationMs: 2400, mimeType: 'audio/mp4', sizeBytes: 12 });
    expect(clip!.title).toContain('recovered');
    const blob = await s.audio.getBlob('lost');
    expect(await blob.text()).toBe('hello world!');
    expect(await s.db.audioChunks.count()).toBe(0);
    expect((await s.strokes.listForClip('lost')).map((x) => x.id)).toEqual([stroke.id]);
  });

  it('drops chunks whose clip was saved anyway or whose document is gone', async () => {
    const doc = await s.documents.createNotebook();
    await s.audio.save({ id: 'kept', documentId: doc.id, mimeType: 'audio/mp4', durationMs: 1, data: new ArrayBuffer(1) });
    await s.audio.appendChunk(chunk('kept', doc.id, 9, 'late', 1)); // landed after the save
    await s.audio.appendChunk(chunk('orphan', 'deleted-doc', 0, 'x', 1));
    expect(await s.audio.recoverOrphans()).toEqual([]);
    expect(await s.db.audioChunks.count()).toBe(0);
    expect(await s.audio.listForDocument(doc.id)).toHaveLength(1);
  });

  it('deleting a document removes its pending chunks', async () => {
    const doc = await s.documents.createNotebook();
    await s.audio.appendChunk(chunk('c', doc.id, 0, 'x', 1));
    await s.documents.delete(doc.id);
    expect(await s.db.audioChunks.count()).toBe(0);
  });
});

describe('settings', () => {
  it('returns defaults and merges partial updates', async () => {
    const initial = await s.settings.get();
    // Fingers draw until an Apple Pencil is used or the user picks a mode.
    expect(initial.penOnly).toBe(false);
    expect(initial.penOnlyChosen).toBe(false);

    await s.settings.update({ penOnly: false, libraryView: 'list' });
    const next = await s.settings.get();
    expect(next.penOnly).toBe(false);
    expect(next.libraryView).toBe('list');
    expect(next.toolPresets.highlighter.tool).toBe('highlighter');
  });
});

describe('settings migration', () => {
  it('gives settings saved before the pen-only choice existed the new finger-drawing default', async () => {
    const old = { ...(await s.settings.get()), penOnly: true } as Record<string, unknown>;
    delete old.penOnlyChosen;
    await s.db.settings.put({ key: 'app', value: old as never });
    expect(await s.settings.get()).toMatchObject({ penOnly: false, penOnlyChosen: false });
  });

  it('keeps a mode the user chose', async () => {
    await s.settings.update({ penOnly: true, penOnlyChosen: true });
    expect(await s.settings.get()).toMatchObject({ penOnly: true, penOnlyChosen: true });
  });
});

describe('error mapping', () => {
  it('maps quota failures, including Dexie-wrapped ones, to StorageQuotaError', () => {
    const domQuota = new DOMException('full', 'QuotaExceededError');
    expect(toStorageError(domQuota)).toBeInstanceOf(StorageQuotaError);
    expect(toStorageError({ name: 'AbortError', inner: domQuota })).toBeInstanceOf(StorageQuotaError);
    expect(toStorageError(new Error('boom'))).not.toBeInstanceOf(StorageQuotaError);
  });

  it('keeps typed errors thrown inside transactions', async () => {
    // Regression: Dexie re-wraps errors whose name collides with its own (e.g. "NotFoundError").
    await expect(s.pages.delete('missing')).rejects.toBeInstanceOf(EntityNotFoundError);
    const wrapped = { name: 'NotFoundError', inner: new InvalidOperationError('x') };
    expect(toStorageError(wrapped)).toBeInstanceOf(InvalidOperationError);
  });
});
