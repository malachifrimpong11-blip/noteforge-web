import { describe, expect, it } from 'vitest';
import { HOME, parseHash, routeToHash, type Route } from './router';

describe('hash routes', () => {
  const routes: Route[] = [
    HOME,
    { name: 'library', section: { kind: 'folder', folderId: 'f-1' } },
    { name: 'library', section: { kind: 'recents' } },
    { name: 'library', section: { kind: 'tag', tag: 'exam prep/2026' } },
    { name: 'document', id: '0f8c-uuid' },
    { name: 'document', id: '0f8c-uuid', section: 'sec-1' },
    { name: 'notebook', id: '0f8c-uuid' },
  ];

  it.each(routes.map((r) => [routeToHash(r), r] as const))('round-trips %s', (hash, route) => {
    expect(parseHash(hash)).toEqual(route);
  });

  it('falls back to the library for unknown or malformed hashes', () => {
    expect(parseHash('')).toEqual(HOME);
    expect(parseHash('#/nope/x')).toEqual(HOME);
    expect(parseHash('#/doc')).toEqual(HOME);
    expect(parseHash('#/tag/%E0%A4%A')).toEqual({ name: 'library', section: { kind: 'tag', tag: '%E0%A4%A' } });
  });
});
