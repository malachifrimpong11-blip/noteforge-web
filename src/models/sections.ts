import type { Id, NoteDocument, Page, Section } from './types';

/** A notebook's sections (empty when it isn't divided). */
export function sectionsOf(doc: Pick<NoteDocument, 'sections'>): Section[] {
  return doc.sections ?? [];
}

/** Pages of one section, in notebook order. */
export function pagesInSection(pages: readonly Page[], sectionId: Id): Page[] {
  return pages.filter((p) => p.sectionId === sectionId);
}

/**
 * Pages in reading order: section by section (in section order), then by the
 * notebook's page order within each. Pages without a known section come first.
 * Used for export so a PDF reads like the binder.
 */
export function orderPagesBySection(doc: Pick<NoteDocument, 'sections' | 'pageIds'>, pages: readonly Page[]): Page[] {
  const sections = sectionsOf(doc);
  if (!sections.length) return [...pages];
  const sectionIndex = new Map(sections.map((s, i) => [s.id, i]));
  const pageIndex = new Map(doc.pageIds.map((id, i) => [id, i]));
  const rank = (p: Page) => (p.sectionId != null && sectionIndex.has(p.sectionId) ? sectionIndex.get(p.sectionId)! : -1);
  return [...pages].sort((a, b) => rank(a) - rank(b) || (pageIndex.get(a.id) ?? 0) - (pageIndex.get(b.id) ?? 0));
}

/** Last page of a section in notebook order, or undefined if it's empty. */
export function lastPageIdOfSection(doc: Pick<NoteDocument, 'pageIds'>, pages: ReadonlyMap<Id, Page>, sectionId: Id): Id | undefined {
  for (let i = doc.pageIds.length - 1; i >= 0; i--) {
    const id = doc.pageIds[i]!;
    if (pages.get(id)?.sectionId === sectionId) return id;
  }
  return undefined;
}
