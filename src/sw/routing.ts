/**
 * Pure service-worker logic, shared by the worker, the build plugin that
 * generates its precache list, and the tests. No DOM or worker globals here.
 */

export type SwRoute = 'shell' | 'precache' | 'runtime' | 'network';

export const PRECACHE_PREFIX = 'noteforge-precache-';
export const RUNTIME_CACHE = 'noteforge-runtime-v1';

/** Paths fetched on demand and kept for offline use instead of being precached (large, rarely needed). */
export const RUNTIME_PREFIXES = ['pdfjs/cmaps/'];

export function cacheName(version: string): string {
  return `${PRECACHE_PREFIX}${version}`;
}

/**
 * How the worker handles a request:
 * - shell: page navigations get the cached app (all routes are hash routes)
 * - precache: built files, served from the versioned cache
 * - runtime: pdf.js CMaps, cached the first time they're used
 * - network: everything else (other origins, non-GET, unknown paths)
 */
export function routeFor(
  req: { url: string; method: string; mode: string },
  origin: string,
  precached: ReadonlySet<string>,
  base = '/',
): SwRoute {
  if (req.method !== 'GET') return 'network';
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return 'network';
  }
  if (url.origin !== origin) return 'network';
  if (req.mode === 'navigate') return 'shell';
  if (precached.has(url.pathname)) return 'precache';
  if (RUNTIME_PREFIXES.some((p) => url.pathname.startsWith(base + p))) return 'runtime';
  return 'network';
}

/** Old precache versions to delete when a new worker activates. */
export function staleCaches(names: readonly string[], current: string): string[] {
  return names.filter((n) => n.startsWith(PRECACHE_PREFIX) && n !== current);
}

/**
 * The files to precache for offline use, as absolute paths under `base`:
 * the app shell plus every built file except source maps and runtime-cached data.
 */
export function precacheList(files: readonly string[], base = '/'): string[] {
  const out = new Set<string>([base, `${base}index.html`]);
  for (const raw of files) {
    const f = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!f || f.endsWith('.map') || f === 'sw.js' || f.startsWith('.')) continue;
    if (RUNTIME_PREFIXES.some((p) => f.startsWith(p))) continue;
    if (/(^|\/)LICENSE/i.test(f)) continue;
    out.add(base + f);
  }
  return [...out].sort();
}

/** Short stable hash (FNV-1a) of the precache list; changes whenever a build output changes name. */
export function versionHash(files: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of files.join('\n')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Built files an index.html refers to (scripts, styles, preloads, icons...),
 * as absolute paths under `base`. Used to check that a cached page and the
 * cached code belong to the same build.
 */
export function shellReferences(html: string, base = '/'): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) {
    const ref = m[1]!;
    if (/^[a-z]+:/i.test(ref) || ref.startsWith('//')) continue; // other origins, data: URLs
    const path = ref.startsWith('/') ? ref : base + ref.replace(/^\.\//, '');
    if (path.startsWith(`${base}assets/`)) out.add(path);
  }
  return [...out].sort();
}

/** Referenced build files missing from the precache; empty means the page and code match. */
export function missingShellAssets(html: string, precached: ReadonlySet<string>, base = '/'): string[] {
  return shellReferences(html, base).filter((p) => !precached.has(p));
}
