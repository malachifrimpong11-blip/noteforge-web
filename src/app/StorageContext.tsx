import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import type { AppSettings } from '../models/types';
import type { Storage } from '../storage';

const StorageCtx = createContext<Storage | null>(null);

export function StorageProvider({ storage, children }: { storage: Storage; children: ReactNode }) {
  return <StorageCtx.Provider value={storage}>{children}</StorageCtx.Provider>;
}

export function useStorage(): Storage {
  const s = useContext(StorageCtx);
  if (!s) throw new Error('useStorage must be used inside <StorageProvider>');
  return s;
}

/** Live app settings (undefined while loading) and an updater. */
export function useSettings(): [AppSettings | undefined, (patch: Partial<AppSettings>) => Promise<void>] {
  const storage = useStorage();
  const settings = useLiveQuery(() => storage.settings.get(), [storage]);
  const update = useCallback(
    async (patch: Partial<AppSettings>) => {
      await storage.settings.update(patch);
    },
    [storage],
  );
  return [settings, update];
}
