import { describe, expect, it } from 'vitest';
import { formatBytes, usageRatio } from './storageEstimate';

describe('storage meter', () => {
  it('formats byte counts', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12.4 * 1024 * 1024)).toBe('12.4 MB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
    expect(formatBytes(1.6 * 1024 ** 3)).toBe('1.6 GB');
    expect(formatBytes(Number.NaN)).toBe('0 B');
  });

  it('computes the used fraction, if the browser reports a quota', () => {
    expect(usageRatio({ usage: 50, quota: 200, persisted: true })).toBe(0.25);
    expect(usageRatio({ usage: 500, quota: 200, persisted: true })).toBe(1);
    expect(usageRatio({ usage: 5, quota: 0, persisted: false })).toBeNull();
    expect(usageRatio(null)).toBeNull();
  });
});
