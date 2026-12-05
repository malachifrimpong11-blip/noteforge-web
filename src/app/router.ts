import { useCallback, useEffect, useState } from 'react';
import type { Id } from '../models/types';

export type LibrarySection =
  | { kind: 'folder'; folderId: Id | null }
  | { kind: 'recents' }
  | { kind: 'files' }
  | { kind: 'tag'; tag: string };

export type Route = { name: 'library'; section: LibrarySection } | { name: 'document'; id: Id };

export const HOME: Route = { name: 'library', section: { kind: 'folder', folderId: null } };

/** Hash routes keep the app a static bundle (no server rewrites) and give iPad back-swipe for free. */
export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(safeDecode);
  const [head, arg] = parts;
  if (head === 'doc' && arg) return { name: 'document', id: arg };
  if (head === 'folder' && arg) return { name: 'library', section: { kind: 'folder', folderId: arg } };
  if (head === 'recents') return { name: 'library', section: { kind: 'recents' } };
  if (head === 'files') return { name: 'library', section: { kind: 'files' } };
  if (head === 'tag' && arg) return { name: 'library', section: { kind: 'tag', tag: arg } };
  return HOME;
}

export function routeToHash(route: Route): string {
  if (route.name === 'document') return `#/doc/${encodeURIComponent(route.id)}`;
  const s = route.section;
  switch (s.kind) {
    case 'folder':
      return s.folderId === null ? '#/' : `#/folder/${encodeURIComponent(s.folderId)}`;
    case 'recents':
      return '#/recents';
    case 'files':
      return '#/files';
    case 'tag':
      return `#/tag/${encodeURIComponent(s.tag)}`;
  }
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function useRoute(): [Route, (route: Route, opts?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: Route, opts?: { replace?: boolean }) => {
    const hash = routeToHash(next);
    if (opts?.replace) window.history.replaceState(null, '', hash);
    else if (window.location.hash !== hash) window.history.pushState(null, '', hash);
    setRoute(next);
  }, []);

  return [route, navigate];
}
