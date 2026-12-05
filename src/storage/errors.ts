/** Base class for every error the storage layer throws on purpose. */
export class StorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
  }
}

export class StorageQuotaError extends StorageError {
  constructor(cause?: unknown) {
    super('Storage is full. Delete some notes or recordings, then try again.', { cause });
    this.name = 'StorageQuotaError';
  }
}

export class EntityNotFoundError extends StorageError {
  constructor(entity: string, id: string) {
    super(`${entity} not found: ${id}`);
    this.name = 'EntityNotFoundError';
  }
}

export class InvalidOperationError extends StorageError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOperationError';
  }
}

function isQuotaError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const err = e as { name?: unknown; inner?: unknown };
  return err.name === 'QuotaExceededError' || isQuotaError(err.inner);
}

/** Converts low-level IndexedDB/Dexie failures into typed storage errors. */
export function toStorageError(e: unknown): Error {
  if (e instanceof StorageError) return e;
  // Dexie re-wraps errors whose name matches one of its own (e.g. "NotFoundError")
  // and keeps the original on `inner`; surface our typed error if it is in there.
  const inner = (e as { inner?: unknown } | null)?.inner;
  if (inner instanceof StorageError) return inner;
  if (isQuotaError(e)) return new StorageQuotaError(e);
  if (e instanceof Error) return new StorageError(e.message, { cause: e });
  return new StorageError(String(e), { cause: e });
}

/** Runs a storage operation and rethrows any failure as a typed storage error. */
export async function guard<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (e) {
    throw toStorageError(e);
  }
}
