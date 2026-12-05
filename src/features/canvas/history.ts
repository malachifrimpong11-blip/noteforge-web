import type { Id, Stroke } from '../../models/types';
import type { StrokeChange } from '../../storage';

/** A stroke change scoped to one page; the unit the engine persists and undoes. */
export interface PageChange {
  pageId: Id;
  change: StrokeChange;
}

const byCreated = (a: Stroke, b: Stroke) => a.createdAt - b.createdAt;

/** Applies a change to a page's stroke list, keeping drawing order (createdAt). */
export function applyChange(strokes: readonly Stroke[], change: StrokeChange): Stroke[] {
  const remove = new Set(change.remove ?? []);
  const put = new Map((change.put ?? []).map((s) => [s.id, s]));
  const out = strokes.filter((s) => !remove.has(s.id) && !put.has(s.id));
  for (const s of put.values()) out.push(s); // no spread: a big lasso edit can hold thousands of strokes
  return out.sort(byCreated);
}

/** The change that undoes `change` when applied after it to `before`. */
export function inverseChange(before: readonly Stroke[], change: StrokeChange): StrokeChange {
  const byId = new Map(before.map((s) => [s.id, s]));
  const put: Stroke[] = [];
  const remove: Id[] = [];
  for (const s of change.put ?? []) {
    const prev = byId.get(s.id);
    if (prev) put.push(prev);
    else remove.push(s.id);
  }
  for (const id of change.remove ?? []) {
    const prev = byId.get(id);
    if (prev) put.push(prev);
  }
  return { put, remove };
}

/** The net change between two versions of a page's strokes. */
export function diffStrokes(before: readonly Stroke[], after: readonly Stroke[]): StrokeChange {
  const beforeIds = new Map(before.map((s) => [s.id, s]));
  const afterIds = new Set(after.map((s) => s.id));
  return {
    put: after.filter((s) => beforeIds.get(s.id) !== s),
    remove: before.filter((s) => !afterIds.has(s.id)).map((s) => s.id),
  };
}

export function isEmptyChange(c: StrokeChange): boolean {
  return (c.put?.length ?? 0) === 0 && (c.remove?.length ?? 0) === 0;
}

interface Entry {
  pageId: Id;
  forward: StrokeChange;
  backward: StrokeChange;
}

/** Linear undo/redo of ink edits. Recording a new edit clears the redo stack. */
export class History {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];

  constructor(private readonly limit = 200) {}

  record(pageId: Id, forward: StrokeChange, backward: StrokeChange): void {
    if (isEmptyChange(forward)) return;
    this.undoStack.push({ pageId, forward, backward });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Returns the change to apply to undo the last edit, or null. */
  undo(): PageChange | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    return { pageId: e.pageId, change: e.backward };
  }

  redo(): PageChange | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    return { pageId: e.pageId, change: e.forward };
  }

  /** Forgets edits on a page that no longer exists. */
  dropPage(pageId: Id): void {
    this.undoStack = this.undoStack.filter((e) => e.pageId !== pageId);
    this.redoStack = this.redoStack.filter((e) => e.pageId !== pageId);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
