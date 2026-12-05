import { COVER_COLORS } from '../models/defaults';
import { newId } from '../models/ids';
import type { Folder, Id } from '../models/types';
import { allTables, cleanName, deleteDocumentsCascade, must, type RepoContext } from './context';
import { guard, InvalidOperationError } from './errors';

export interface CreateFolderInput {
  name: string;
  parentId?: Id | null;
  color?: string;
}

export class FolderRepo {
  constructor(private readonly ctx: RepoContext) {}

  get(id: Id): Promise<Folder> {
    return guard(async () => must(await this.ctx.db.folders.get(id), 'Folder', id));
  }

  listAll(): Promise<Folder[]> {
    return guard(async () => sortByName(await this.ctx.db.folders.toArray()));
  }

  /** Direct children of `parentId` (null = top level). */
  list(parentId: Id | null): Promise<Folder[]> {
    return guard(async () =>
      sortByName(await this.ctx.db.folders.filter((f) => f.parentId === parentId).toArray()),
    );
  }

  create(input: CreateFolderInput): Promise<Folder> {
    return guard(async () => {
      const parentId = input.parentId ?? null;
      if (parentId !== null) must(await this.ctx.db.folders.get(parentId), 'Folder', parentId);
      const t = this.ctx.now();
      const folder: Folder = {
        id: newId(),
        name: cleanName(input.name, 'Folder'),
        parentId,
        color: input.color ?? COVER_COLORS[0],
        createdAt: t,
        updatedAt: t,
      };
      await this.ctx.db.folders.add(folder);
      return folder;
    });
  }

  rename(id: Id, name: string): Promise<void> {
    return guard(async () => {
      const clean = cleanName(name, 'Folder');
      const n = await this.ctx.db.folders.update(id, { name: clean, updatedAt: this.ctx.now() });
      if (n === 0) must(undefined, 'Folder', id);
    });
  }

  /** Moves a folder under `parentId` (null = top level). Refuses moves that would create a cycle. */
  move(id: Id, parentId: Id | null): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', db.folders, async () => {
        must(await db.folders.get(id), 'Folder', id);
        let cursor = parentId;
        while (cursor !== null) {
          if (cursor === id) throw new InvalidOperationError('A folder cannot be moved into itself');
          const parent: Folder = must(await db.folders.get(cursor), 'Folder', cursor);
          cursor = parent.parentId;
        }
        await db.folders.update(id, { parentId, updatedAt: this.ctx.now() });
      }),
    );
  }

  /** Deletes the folder, its subfolders, and every document inside them. */
  delete(id: Id): Promise<void> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', allTables(db), async () => {
        must(await db.folders.get(id), 'Folder', id);
        const all = await db.folders.toArray();
        const doomed = new Set<Id>([id]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const f of all) {
            if (f.parentId !== null && doomed.has(f.parentId) && !doomed.has(f.id)) {
              doomed.add(f.id);
              grew = true;
            }
          }
        }
        const folderIds = [...doomed];
        const docIds = await db.documents.where('folderId').anyOf(folderIds).primaryKeys();
        await deleteDocumentsCascade(db, docIds);
        await db.folders.bulkDelete(folderIds);
      }),
    );
  }
}

function sortByName(folders: Folder[]): Folder[] {
  return folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}
