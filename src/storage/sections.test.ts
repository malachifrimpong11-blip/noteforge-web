import { beforeEach, describe, expect, it } from 'vitest';
import { orderPagesBySection } from '../models/sections';
import { makeStroke, testStorage } from '../test/helpers';
import type { Storage } from '.';

let s: Storage;
beforeEach(() => {
  s = testStorage();
});

const sectionOf = async (pageId: string) => (await s.pages.get(pageId)).sectionId;

describe('notebook sections', () => {
  it('keeps existing pages in "General" when a notebook is first divided', async () => {
    const doc = await s.documents.createNotebook({ title: 'Bio' });
    const first = doc.pageIds[0]!;
    const { section, page, created } = await s.sections.add(doc.id, { name: '  Homework ', color: '#e5484d' });
    expect(created.map((c) => c.name)).toEqual(['General', 'Homework']);
    expect(section).toMatchObject({ name: 'Homework', color: '#e5484d' });

    const after = await s.documents.get(doc.id);
    expect(after.sections?.map((x) => x.name)).toEqual(['General', 'Homework']);
    expect(after.pageIds).toEqual([first, page.id]);
    expect(await sectionOf(first)).toBe(created[0]!.id);
    expect(page.sectionId).toBe(section.id);

    // A second section doesn't create another "General".
    const lab = await s.sections.add(doc.id, { name: 'Lab' });
    expect(lab.created).toHaveLength(1);
    expect((await s.documents.get(doc.id)).sections?.map((x) => x.name)).toEqual(['General', 'Homework', 'Lab']);
  });

  it('adds pages and files to the right section', async () => {
    const doc = await s.documents.createNotebook();
    const { created } = await s.sections.add(doc.id, { name: 'B' });
    const [general, b] = created;
    // Appending to General lands after General's last page, not at the end of the notebook.
    const p = await s.pages.add(doc.id, { sectionId: general!.id });
    const ids = (await s.documents.get(doc.id)).pageIds;
    expect(ids.indexOf(p.id)).toBe(1);
    expect(p.sectionId).toBe(general!.id);
    // Adding after a page inherits its section.
    const bPage = ids[ids.length - 1]!;
    const q = await s.pages.add(doc.id, { afterPageId: bPage });
    expect(q.sectionId).toBe(b!.id);

    const inserted = await s.files.insertPages(doc.id, {
      kind: 'image',
      fileName: 'board.png',
      mimeType: 'image/png',
      data: new ArrayBuffer(4),
      pixelWidth: 100,
      pixelHeight: 50,
    }, undefined, general!.id);
    expect(inserted[0]!.sectionId).toBe(general!.id);
    const pdf = await s.files.insertPages(doc.id, { kind: 'pdf', fileName: 'a.pdf', data: new ArrayBuffer(4), pages: [{ width: 1, height: 1 }] }, bPage);
    expect(pdf[0]!.sectionId).toBe(b!.id);
  });

  it('renames, recolours and reorders sections', async () => {
    const doc = await s.documents.createNotebook();
    const { created } = await s.sections.add(doc.id, { name: 'Two' });
    const three = (await s.sections.add(doc.id, { name: 'Three' })).section;
    await s.sections.rename(doc.id, created[0]!.id, 'One');
    await s.sections.setColor(doc.id, three.id, '#30a46c');
    await s.sections.move(doc.id, three.id, 0);
    const sections = (await s.documents.get(doc.id)).sections!;
    expect(sections.map((x) => x.name)).toEqual(['Three', 'One', 'Two']);
    expect(sections[0]!.color).toBe('#30a46c');
    await expect(s.sections.rename(doc.id, 'nope', 'X')).rejects.toThrow();
  });

  it('moves a page between sections, after the target section’s last page', async () => {
    const doc = await s.documents.createNotebook();
    const { created, page: bFirst } = await s.sections.add(doc.id, { name: 'B' });
    const [general, b] = created;
    const g2 = await s.pages.add(doc.id, { sectionId: general!.id });
    await s.sections.movePage(doc.pageIds[0]!, b!.id);
    const after = await s.documents.get(doc.id);
    expect(after.pageIds).toEqual([g2.id, bFirst.id, doc.pageIds[0]]);
    expect(await sectionOf(doc.pageIds[0]!)).toBe(b!.id);
  });

  it('deletes a section with its pages and ink, but never the last one', async () => {
    const doc = await s.documents.createNotebook();
    const { created, page } = await s.sections.add(doc.id, { name: 'Scratch' });
    await s.strokes.apply({ put: [makeStroke(page.id, doc.id)] });
    await s.sections.delete(doc.id, created[1]!.id);
    const after = await s.documents.get(doc.id);
    expect(after.sections?.map((x) => x.name)).toEqual(['General']);
    expect(after.pageIds).toEqual(doc.pageIds);
    expect(await s.strokes.listForPage(page.id)).toEqual([]);
    await expect(s.sections.delete(doc.id, created[0]!.id)).rejects.toThrow(/at least one section/);
  });

  it('orders pages section by section for export', async () => {
    const doc = await s.documents.createNotebook();
    const { created } = await s.sections.add(doc.id, { name: 'B' });
    await s.pages.add(doc.id, { sectionId: created[0]!.id });
    await s.sections.move(doc.id, created[1]!.id, 0);
    const fresh = await s.documents.get(doc.id);
    const pages = await s.pages.listForDocument(doc.id);
    const ordered = orderPagesBySection(fresh, pages).map((p) => p.sectionId);
    expect(ordered).toEqual([created[1]!.id, created[0]!.id, created[0]!.id]);
  });

  it('survives duplicate and backup round-trips', async () => {
    const doc = await s.documents.createNotebook({ title: 'Bio' });
    const { created } = await s.sections.add(doc.id, { name: 'Lab' });
    const copy = await s.documents.duplicate(doc.id);
    const copyPages = await s.pages.listForDocument(copy.id);
    expect(copy.sections?.map((x) => x.name)).toEqual(['General', 'Lab']);
    expect(copyPages.map((p) => p.sectionId)).toEqual(created.map((c) => c.id));

    const snap = await s.backup.snapshot();
    const other = testStorage();
    await other.backup.restore(snap, 'replace');
    const restored = await other.documents.get(doc.id);
    expect(restored.sections?.map((x) => x.name)).toEqual(['General', 'Lab']);
    expect((await other.pages.listForDocument(doc.id)).map((p) => p.sectionId)).toEqual(created.map((c) => c.id));
  });
});
