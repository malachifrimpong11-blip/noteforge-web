import { newId } from '../models/ids';
import type { Id, Stroke, StrokePoint } from '../models/types';
import { createStorage, NoteForgeDB, type Storage } from '../storage';

/** Fresh, isolated database plus a clock that ticks 1ms per call. */
export function testStorage(): Storage {
  let t = 1_700_000_000_000;
  return createStorage(new NoteForgeDB(`test-${newId()}`), () => ++t);
}

export function makeStroke(
  pageId: Id,
  documentId: Id,
  overrides: Partial<Stroke> = {},
  points: StrokePoint[] = [
    { x: 10, y: 20, pressure: 0.5, t: 0 },
    { x: 30, y: 40, pressure: 0.75, t: 16 },
  ],
): Stroke {
  return {
    id: newId(),
    pageId,
    documentId,
    tool: 'pen',
    color: '#1f2430',
    width: 2,
    points,
    audio: null,
    createdAt: Date.now(),
    ...overrides,
  };
}
