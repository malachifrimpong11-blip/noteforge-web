import type { Id } from './types';

/**
 * Random v4 UUID.
 *
 * `crypto.randomUUID` only exists in secure contexts (https or localhost), but
 * an iPad testing the dev server over plain http on the LAN is not one, so fall
 * back to `getRandomValues`, which works everywhere.
 */
export function newId(): Id {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
