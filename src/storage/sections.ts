import { COVER_COLORS } from '../models/defaults';
import { newId } from '../models/ids';
import { pageDimensions } from '../models/paper';
import { lastPageIdOfSection, sectionsOf } from '../models/sections';
import type { Id, NoteDocument, Page, Section } from '../models/types';
import { cleanName, must, type RepoContext } from './context';
import { guard, InvalidOperationError } from './errors';
import { insertAfter } from './pages';

export interface NewSectionInput {
  name: string;
  color?: string;
}

/** Sections ("dividers") inside a notebook. */
export class SectionRepo {
  constructor(private readonly ctx: RepoContext) {}

  /**
   * Adds a section with one blank page and returns both. The first time a
   * notebook is divided, its existing pages are kept together in a "General"
   * section so nothing is left outside a section.
   */
  add(documentId: Id, input: NewSectionInput): Promise<{ section: Section; page: Page; created: Section[] }> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages], async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const t = this.ctx.now();
        const created: Section[] = [];
        let sections = sectionsOf(doc);
        if (!sections.length) {
          const general: Section = { id: newId(), name: 'General', color: COVER_COLORS[0] };
          await db.pages.where('documentId').equals(documentId).modify({ sectionId: general.id });
          sections = [general];
          created.push(general);
        }
        const section: Section = {
          id: newId(),
          name: cleanName(input.name, 'Section'),
          color: input.color ?? COVER_COLORS[(sections.length + 1) % COVER_COLORS.length]!,
        };
        created.push(section);
        const page: Page = {
          id: newId(),
          documentId,
          ...pageDimensions(doc.paper),
          background: { kind: 'template', template: doc.defaultTemplate },
          sectionId: section.id,
          createdAt: t,
          updatedAt: t,
        };
        await db.pages.add(page);
        await db.documents.update(documentId, {
          sections: [...sections, section],
          pageIds: [...doc.pageIds, page.id],
          updatedAt: t,
        });
        return { section, page, created };
      }),
    );
  }

  rename(documentId: Id, sectionId: Id, name: string): Promise<void> {
    const clean = cleanName(name, 'Section');
    return this.patch(documentId, (sections) => sections.map((s) => (s.id === sectionId ? { ...s, name: clean } : s)), sectionId);
  }

  setColor(documentId: Id, sectionId: Id, color: string): Promise<void> {
    return this.patch(documentId, (sections) => sections.map((s) => (s.id === sectionId ? { ...s, color } : s)), sectionId);
  }

  /** Moves a section to `toIndex` in the tab order (clamped). */
  move(documentId: Id, sectionId: Id, toIndex: number): Promise<void> {
    return this.patch(
      documentId,
      (sections) => {
        const moving = sections.find((s) => s.id === sectionId)!;
        const rest = sections.filter((s) => s.id !== sectionId);
        rest.splice(Math.max(0, Math.min(rest.length, toIndex)), 0, moving);
        return rest;
      },
      sectionId,
    );
  }

  /** Deletes a section and its pages (and their ink). The last section can't be deleted. */
  delete(documentId: Id, sectionId: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages, db.strokes], async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const sections = sectionsOf(doc);
        if (!sections.some((s) => s.id === sectionId)) must(undefined, 'Section', sectionId);
        if (sections.length <= 1) throw new InvalidOperationError('A divided notebook needs at least one section');
        const pageIds = (await db.pages.where('documentId').equals(documentId).toArray())
          .filter((p) => p.sectionId === sectionId)
          .map((p) => p.id);
        if (pageIds.length) {
          await db.strokes.where('pageId').anyOf(pageIds).delete();
          await db.pages.bulkDelete(pageIds);
        }
        const remaining = new Set(pageIds);
        await db.documents.update(documentId, {
          sections: sections.filter((s) => s.id !== sectionId),
          pageIds: doc.pageIds.filter((id) => !remaining.has(id)),
          updatedAt: this.ctx.now(),
        });
      }),
    );
  }

  /** Moves a page into another section, placing it after that section's last page. */
  movePage(pageId: Id, sectionId: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages], async () => {
        const page = must(await db.pages.get(pageId), 'Page', pageId);
        const doc = must(await db.documents.get(page.documentId), 'Document', page.documentId);
        if (!sectionsOf(doc).some((s) => s.id === sectionId)) must(undefined, 'Section', sectionId);
        if (page.sectionId === sectionId) return;
        const pages = new Map((await db.pages.where('documentId').equals(doc.id).toArray()).map((p) => [p.id, p]));
        pages.delete(pageId);
        const without = doc.pageIds.filter((id) => id !== pageId);
        const anchor = lastPageIdOfSection({ pageIds: without }, pages, sectionId);
        const t = this.ctx.now();
        await db.pages.update(pageId, { sectionId, updatedAt: t });
        await db.documents.update(doc.id, { pageIds: insertAfter(without, pageId, anchor), updatedAt: t });
      }),
    );
  }

  private patch(documentId: Id, change: (sections: Section[]) => Section[], sectionId: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', db.documents, async () => {
        const doc: NoteDocument = must(await db.documents.get(documentId), 'Document', documentId);
        const sections = sectionsOf(doc);
        if (!sections.some((s) => s.id === sectionId)) must(undefined, 'Section', sectionId);
        await db.documents.update(documentId, { sections: change(sections), updatedAt: this.ctx.now() });
      }),
    );
  }
}
