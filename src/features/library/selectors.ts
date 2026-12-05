import type { LibrarySection } from '../../app/router';
import { isFileDocument, type Folder, type Id, type NoteDocument } from '../../models/types';

/**
 * Pure view logic for the Library. The whole library's metadata (folders and
 * documents, not ink or audio) is small, so the view loads it once with a live
 * query and derives every section in memory.
 */

export interface FolderNode {
  folder: Folder;
  depth: number;
  children: FolderNode[];
}

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** Folder tree sorted by name. Folders whose parent is missing are shown at the top level. */
export function buildFolderTree(folders: readonly Folder[]): FolderNode[] {
  const ids = new Set(folders.map((f) => f.id));
  const childrenOf = new Map<Id | null, Folder[]>();
  for (const f of folders) {
    const parent = f.parentId !== null && ids.has(f.parentId) ? f.parentId : null;
    const list = childrenOf.get(parent) ?? [];
    list.push(f);
    childrenOf.set(parent, list);
  }
  const build = (parent: Id | null, depth: number, seen: Set<Id>): FolderNode[] =>
    (childrenOf.get(parent) ?? [])
      .filter((f) => !seen.has(f.id))
      .sort(byName)
      .map((folder) => {
        const nextSeen = new Set(seen).add(folder.id);
        return { folder, depth, children: build(folder.id, depth + 1, nextSeen) };
      });
  return build(null, 0, new Set());
}

export function flattenTree(nodes: readonly FolderNode[]): { folder: Folder; depth: number }[] {
  return nodes.flatMap((n) => [{ folder: n.folder, depth: n.depth }, ...flattenTree(n.children)]);
}

/** Ancestors of `id` from the top level down to and including the folder itself. */
export function folderPath(folders: readonly Folder[], id: Id | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: Folder[] = [];
  const seen = new Set<Id>();
  let cursor = id;
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const f = byId.get(cursor);
    if (!f) break;
    path.unshift(f);
    cursor = f.parentId;
  }
  return path;
}

/** The folder and everything nested under it. */
export function descendantIds(folders: readonly Folder[], id: Id): Set<Id> {
  const out = new Set<Id>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Folders something may be moved into. A folder can't move into itself or its own subfolders. */
export function moveTargets(folders: readonly Folder[], movingFolderId?: Id): { folder: Folder; depth: number }[] {
  const excluded = movingFolderId ? descendantIds(folders, movingFolderId) : new Set<Id>();
  return flattenTree(buildFolderTree(folders.filter((f) => !excluded.has(f.id))));
}

export interface TagCount {
  tag: string;
  count: number;
}

export function tagCounts(documents: readonly NoteDocument[]): TagCount[] {
  const counts = new Map<string, number>();
  for (const d of documents) for (const t of d.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => a.tag.localeCompare(b.tag));
}

/** Number of documents and subfolders directly inside each folder. */
export function folderItemCounts(folders: readonly Folder[], documents: readonly NoteDocument[]): Map<Id, number> {
  const counts = new Map<Id, number>();
  const bump = (id: Id | null) => id !== null && counts.set(id, (counts.get(id) ?? 0) + 1);
  folders.forEach((f) => bump(f.parentId));
  documents.forEach((d) => bump(d.folderId));
  return counts;
}

export const RECENTS_LIMIT = 24;

export interface SectionContents {
  folders: Folder[];
  documents: NoteDocument[];
}

/**
 * What the main area shows. A non-empty search query searches the whole
 * library (titles, folder names and tags), wherever the user is.
 */
export function selectSection(
  folders: readonly Folder[],
  documents: readonly NoteDocument[],
  section: LibrarySection,
  query = '',
): SectionContents {
  const byUpdated = (a: NoteDocument, b: NoteDocument) => b.updatedAt - a.updatedAt;
  const q = query.trim().toLowerCase();
  if (q) {
    return {
      folders: folders.filter((f) => f.name.toLowerCase().includes(q)).sort(byName),
      documents: documents
        .filter((d) => d.title.toLowerCase().includes(q) || d.tags.some((t) => t.includes(q)))
        .sort(byUpdated),
    };
  }
  switch (section.kind) {
    case 'folder': {
      // Items whose parent folder no longer exists are shown at the top level, so
      // nothing becomes unreachable (matches buildFolderTree).
      const ids = new Set(folders.map((f) => f.id));
      const parentOf = (id: Id | null) => (id !== null && ids.has(id) ? id : null);
      return {
        folders: folders.filter((f) => parentOf(f.parentId) === section.folderId).sort(byName),
        documents: documents.filter((d) => parentOf(d.folderId) === section.folderId).sort(byUpdated),
      };
    }
    case 'recents':
      return {
        folders: [],
        documents: documents
          .filter((d) => d.lastOpenedAt !== null)
          .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
          .slice(0, RECENTS_LIMIT),
      };
    case 'tag':
      return {
        folders: [],
        documents: documents.filter((d) => d.tags.includes(section.tag)).sort(byUpdated),
      };
    case 'files':
      // Every document made from an uploaded file, wherever it's filed, newest upload first.
      return {
        folders: [],
        documents: documents.filter((d) => isFileDocument(d.kind)).sort((a, b) => b.createdAt - a.createdAt),
      };
  }
}

export function sectionTitle(section: LibrarySection, folders: readonly Folder[]): string {
  switch (section.kind) {
    case 'folder':
      return section.folderId === null
        ? 'Library'
        : (folders.find((f) => f.id === section.folderId)?.name ?? 'Folder');
    case 'recents':
      return 'Recents';
    case 'files':
      return 'Files';
    case 'tag':
      return `#${section.tag}`;
  }
}

export function formatRelativeTime(ts: number, now: number): string {
  const diff = Math.max(0, now - ts);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return 'Just now';
  if (diff < hour) return `${Math.floor(diff / min)} min ago`;
  if (diff < day) return `${Math.floor(diff / hour)} h ago`;
  if (diff < 2 * day) return 'Yesterday';
  if (diff < 7 * day) return `${Math.floor(diff / day)} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
