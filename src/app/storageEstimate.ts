import { useEffect, useState } from 'react';

export interface StorageStatus {
  usage: number;
  quota: number;
  persisted: boolean;
}

/** "0 B", "980 KB", "12.4 MB", "1.6 GB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  return `${i === 0 ? v : v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** Fraction of quota used, or null when the browser doesn't say. */
export function usageRatio(s: StorageStatus | null): number | null {
  return s && s.quota > 0 ? Math.min(1, s.usage / s.quota) : null;
}

/** Storage used/quota and persistence; refreshed whenever `refreshKey` changes. */
export function useStorageStatus(refreshKey: unknown): StorageStatus | null {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  useEffect(() => {
    if (!navigator.storage?.estimate) return;
    let cancelled = false;
    void Promise.all([navigator.storage.estimate(), navigator.storage.persisted?.() ?? Promise.resolve(false)])
      .then(([est, persisted]) => {
        if (!cancelled) setStatus({ usage: est.usage ?? 0, quota: est.quota ?? 0, persisted });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);
  return status;
}
