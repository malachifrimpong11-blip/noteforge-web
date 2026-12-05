import { newId } from '../models/ids';
import { pageDimensions } from '../models/paper';
import { lastPageIdOfSection } from '../models/sections';
import type { Id, Page, PageTemplate } from '../models/types';
import { must, type RepoContext } from './context';
import { guard, InvalidOperationError } from './errors';

export interface AddPageInput {
  /** Insert after this page; omitted = append at the end (of the section, if given). */
  afterPageId?: Id;
  /**
   * Section for the new page. Defaults to the section of `afterPageId`. With no
   * `afterPageId`, the page goes after the section's last page.
   */
  sectionId?: Id | null;
  template?: PageTemplate;
}

export class PageRepo {
  constructor(private readonly ctx: RepoContext) {}

  get(id: Id): Promise<Page> {
    return guard(async () => must(await this.ctx.db.pages.get(id), 'Page', id));
  }

  /** Pages of a document in display order. */
  listForDocument(documentId: Id): Promise<Page[]> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('r', [db.documents, db.pages], async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const pages = await db.pages.bulkGet(doc.pageIds);
        return pages.filter((p): p is Page => p !== undefined);
      }),
    );
  }

  add(documentId: Id, input: AddPageInput = {}): Promise<Page> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages], async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const t = this.ctx.now();
        const after = input.afterPageId ? await db.pages.get(input.afterPageId) : undefined;
        const sectionId = input.sectionId !== undefined ? input.sectionId : (after?.sectionId ?? null);
        let anchor = input.afterPageId;
        if (!anchor && sectionId) {
          const pages = new Map((await db.pages.where('documentId').equals(documentId).toArray()).map((p) => [p.id, p]));
          anchor = lastPageIdOfSection(doc, pages, sectionId);
        }
        const page: Page = {
          id: newId(),
          documentId,
          ...pageDimensions(doc.paper),
          background: { kind: 'template', template: input.template ?? doc.defaultTemplate },
          ...(sectionId ? { sectionId } : {}),
          createdAt: t,
          updatedAt: t,
        };
        await db.pages.add(page);
        await db.documents.update(documentId, {
          pageIds: insertAfter(doc.pageIds, page.id, anchor),
          updatedAt: t,
        });
        return page;
      }),
    );
  }

  /** Copies a page and its strokes, inserting the copy right after the original. */
  duplicate(pageId: Id): Promise<Page> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages, db.strokes], async () => {
        const src = must(await db.pages.get(pageId), 'Page', pageId);
        const doc = must(await db.documents.get(src.documentId), 'Document', src.documentId);
        const t = this.ctx.now();
        const copy: Page = { ...src, id: newId(), createdAt: t, updatedAt: t };
        const strokes = await db.strokes.where('pageId').equals(pageId).toArray();
        await db.pages.add(copy);
        await db.strokes.bulkAdd(
          strokes.map((s) => ({ ...s, id: newId(), pageId: copy.id, points: s.points.slice() })),
        );
        await db.documents.update(doc.id, {
          pageIds: insertAfter(doc.pageIds, copy.id, pageId),
          updatedAt: t,
        });
        return copy;
      }),
    );
  }

  /** Deletes a page and its strokes. A document always keeps at least one page. */
  delete(pageId: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', [db.documents, db.pages, db.strokes], async () => {
        const page = must(await db.pages.get(pageId), 'Page', pageId);
        const doc = must(await db.documents.get(page.documentId), 'Document', page.documentId);
        if (doc.pageIds.length <= 1) {
          throw new InvalidOperationError('A document needs at least one page');
        }
        await db.strokes.where('pageId').equals(pageId).delete();
        await db.pages.delete(pageId);
        await db.documents.update(doc.id, {
          pageIds: doc.pageIds.filter((id) => id !== pageId),
          updatedAt: this.ctx.now(),
        });
      }),
    );
  }

  /** Sets a new page order. `pageIds` must contain exactly the document's pages. */
  reorder(documentId: Id, pageIds: Id[]): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', db.documents, async () => {
        const doc = must(await db.documents.get(documentId), 'Document', documentId);
        const current = new Set(doc.pageIds);
        const next = new Set(pageIds);
        const samePages =
          pageIds.length === doc.pageIds.length &&
          next.size === current.size &&
          pageIds.every((id) => current.has(id));
        if (!samePages) throw new InvalidOperationError('Page order must list every page exactly once');
        await db.documents.update(documentId, { pageIds: [...pageIds], updatedAt: this.ctx.now() });
      }),
    );
  }

  /** Moves one page to `toIndex` (clamped). Convenience over `reorder` for drag-and-drop. */
  async move(documentId: Id, pageId: Id, toIndex: number): Promise<void> {
    const doc = await guard(async () =>
      must(await this.ctx.db.documents.get(documentId), 'Document', documentId),
    );
    const rest = doc.pageIds.filter((id) => id !== pageId);
    if (rest.length === doc.pageIds.length) throw new InvalidOperationError('Page is not in this document');
    const i = Math.max(0, Math.min(rest.length, toIndex));
    rest.splice(i, 0, pageId);
    await this.reorder(documentId, rest);
  }

  setTemplate(pageId: Id, template: PageTemplate): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', db.pages, async () => {
        const page = must(await db.pages.get(pageId), 'Page', pageId);
        if (page.background.kind !== 'template') {
          throw new InvalidOperationError('PDF pages cannot change template');
        }
        await db.pages.update(pageId, {
          background: { kind: 'template', template },
          updatedAt: this.ctx.now(),
        });
      }),
    );
  }
}

export function insertAfter(ids: readonly Id[], id: Id, afterId?: Id): Id[] {
  const out = [...ids];
  const i = afterId === undefined ? -1 : out.indexOf(afterId);
  if (i === -1) out.push(id);
  else out.splice(i + 1, 0, id);
  return out;
}
