import { describe, expect, it } from 'vitest';
import type { Folder, NoteDocument } from '../../models/types';
import { mergeTags } from './TagsDialog';
import {
  buildFolderTree,
  descendantIds,
  flattenTree,
  folderItemCounts,
  folderPath,
  formatRelativeTime,
  moveTargets,
  RECENTS_LIMIT,
  sectionTitle,
  selectSection,
  tagCounts,
} from './selectors';

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({
  id,
  name,
  parentId,
  color: '#000',
  createdAt: 0,
  updatedAt: 0,
});

const doc = (id: string, over: Partial<NoteDocument> = {}): NoteDocument => ({
  id,
  title: id,
  kind: 'notebook',
  folderId: null,
  layout: 'paged',
  paper: { size: 'letter', orientation: 'portrait' },
  defaultTemplate: 'lined',
  pageIds: ['p'],
  tags: [],
  coverColor: '#000',
  createdAt: 0,
  updatedAt: 0,
  lastOpenedAt: null,
  ...over,
});

// school > (bio > cells), (art); work; orphan points at a deleted parent
const folders = [
  folder('school', 'School'),
  folder('bio', 'biology', 'school'),
  folder('art', 'Art', 'school'),
  folder('cells', 'Cells', 'bio'),
  folder('work', 'Work'),
  folder('orphan', 'Orphan', 'deleted'),
];

describe('folder tree', () => {
  it('nests and sorts case-insensitively, lifting orphans to the top level', () => {
    const flat = flattenTree(buildFolderTree(folders)).map((n) => `${'-'.repeat(n.depth)}${n.folder.id}`);
    expect(flat).toEqual(['orphan', 'school', '-art', '-bio', '--cells', 'work']);
  });

  it('survives a corrupt parent cycle', () => {
    const cyclic = [folder('a', 'A', 'b'), folder('b', 'B', 'a')];
    expect(() => buildFolderTree(cyclic)).not.toThrow();
    expect(folderPath(cyclic, 'a').map((f) => f.id)).toEqual(['b', 'a']);
  });

  it('builds breadcrumb paths from the top level down', () => {
    expect(folderPath(folders, 'cells').map((f) => f.id)).toEqual(['school', 'bio', 'cells']);
    expect(folderPath(folders, null)).toEqual([]);
  });

  it('finds descendants and excludes them as move targets', () => {
    expect([...descendantIds(folders, 'school')].sort()).toEqual(['art', 'bio', 'cells', 'school']);
    expect(moveTargets(folders, 'bio').map((t) => t.folder.id)).toEqual(['orphan', 'school', 'art', 'work']);
    expect(moveTargets(folders)).toHaveLength(folders.length);
  });

  it('counts direct children per folder', () => {
    const counts = folderItemCounts(folders, [doc('d1', { folderId: 'school' }), doc('d2', { folderId: 'cells' })]);
    expect(counts.get('school')).toBe(3); // bio, art, d1
    expect(counts.get('cells')).toBe(1);
    expect(counts.get('work')).toBeUndefined();
  });
});

describe('selectSection', () => {
  const docs = [
    doc('root-old', { updatedAt: 1, tags: ['exam'] }),
    doc('root-new', { updatedAt: 5, lastOpenedAt: 10 }),
    doc('in-school', { folderId: 'school', updatedAt: 3, lastOpenedAt: 20, tags: ['exam', 'bio'] }),
  ];

  it('lists a folder’s subfolders by name and documents newest first', () => {
    const root = selectSection(folders, docs, { kind: 'folder', folderId: null });
    expect(root.folders.map((f) => f.id)).toEqual(['orphan', 'school', 'work']);
    expect(root.documents.map((d) => d.id)).toEqual(['root-new', 'root-old']);
    const stray = selectSection(folders, [doc('stray', { folderId: 'deleted' })], {
      kind: 'folder',
      folderId: null,
    });
    expect(stray.documents.map((d) => d.id)).toEqual(['stray']);
    const school = selectSection(folders, docs, { kind: 'folder', folderId: 'school' });
    expect(school.folders.map((f) => f.id)).toEqual(['art', 'bio']);
    expect(school.documents.map((d) => d.id)).toEqual(['in-school']);
  });

  it('lists recents by last opened and caps the list', () => {
    expect(selectSection(folders, docs, { kind: 'recents' }).documents.map((d) => d.id)).toEqual([
      'in-school',
      'root-new',
    ]);
    const many = Array.from({ length: RECENTS_LIMIT + 5 }, (_, i) => doc(`d${i}`, { lastOpenedAt: i + 1 }));
    expect(selectSection([], many, { kind: 'recents' }).documents).toHaveLength(RECENTS_LIMIT);
  });

  it('filters by tag', () => {
    expect(selectSection(folders, docs, { kind: 'tag', tag: 'exam' }).documents.map((d) => d.id)).toEqual([
      'in-school',
      'root-old',
    ]);
  });

  it('searches titles, tags and folder names across the whole library', () => {
    const r = selectSection(folders, docs, { kind: 'folder', folderId: 'work' }, '  BIO ');
    expect(r.folders.map((f) => f.id)).toEqual(['bio']);
    expect(r.documents.map((d) => d.id)).toEqual(['in-school']);
  });

  it('counts tags and titles sections', () => {
    expect(tagCounts(docs)).toEqual([
      { tag: 'bio', count: 1 },
      { tag: 'exam', count: 2 },
    ]);
    expect(sectionTitle({ kind: 'folder', folderId: null }, folders)).toBe('Library');
    expect(sectionTitle({ kind: 'folder', folderId: 'bio' }, folders)).toBe('biology');
    expect(sectionTitle({ kind: 'tag', tag: 'exam' }, folders)).toBe('#exam');
  });
});

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 11, 4, 12);
  it.each([
    [now - 10_000, 'Just now'],
    [now + 5_000, 'Just now'], // clock skew never shows "in the future"
    [now - 5 * 60_000, '5 min ago'],
    [now - 3 * 3_600_000, '3 h ago'],
    [now - 30 * 3_600_000, 'Yesterday'],
    [now - 4 * 86_400_000, '4 days ago'],
  ])('formats %i', (ts, expected) => {
    expect(formatRelativeTime(ts, now)).toBe(expected);
  });

  it('falls back to a date after a week', () => {
    expect(formatRelativeTime(now - 30 * 86_400_000, now)).toMatch(/2026/);
  });
});

describe('mergeTags', () => {
  it('splits on commas, normalizes and de-duplicates', () => {
    expect(mergeTags(['bio'], 'Biology, exam prep,,BIO')).toEqual(['bio', 'biology', 'exam-prep']);
    expect(mergeTags([], '   ')).toEqual([]);
  });
});
