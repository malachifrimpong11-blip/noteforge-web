/// <reference lib="webworker" />
/**
 * NoteForge service worker: makes the installed app work offline.
 *
 * Built by tools/serviceWorker.ts, which replaces the placeholder below with
 * the list of built files. Notes, ink, audio and PDFs live in IndexedDB, not
 * here; this only caches the app itself.
 *
 * Updates: a new worker downloads its build with the HTTP cache bypassed,
 * checks that index.html and the code belong to the same build, then takes
 * over straight away. Pages already open keep running; any older code they
 * still load comes from the server, which keeps previous builds' files.
 */
import { cacheName, missingShellAssets, routeFor, RUNTIME_CACHE, staleCaches } from './routing';

declare const self: ServiceWorkerGlobalScope;

const manifest: { version: string; files: string[]; base: string } = JSON.parse('__NF_PRECACHE__');
const CACHE = cacheName(manifest.version);
const precached = new Set(manifest.files);
const shellUrl = `${manifest.base}index.html`;

async function precache(): Promise<void> {
  const cache = await caches.open(CACHE);
  const others = manifest.files.filter((f) => f !== manifest.base && f !== shellUrl);
  // `reload` skips the browser's HTTP cache so a fresh install never mixes in old files.
  await cache.addAll(others.map((f) => new Request(f, { cache: 'reload' })));

  // The page itself: a version query gets past CDN caches that may briefly serve the
  // previous index.html after a deploy. Refuse to install if it points at other code.
  const res = await fetch(`${shellUrl}?v=${manifest.version}`, { cache: 'reload' });
  if (!res.ok) throw new Error(`index.html: HTTP ${res.status}`);
  const html = await res.clone().text();
  const missing = missingShellAssets(html, precached, manifest.base);
  if (missing.length) throw new Error(`index.html is from another build (missing ${missing.join(', ')})`);
  await cache.put(shellUrl, res.clone());
  await cache.put(manifest.base, res);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(staleCaches(names, CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

// Kept for pages from older versions that still send it.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const route = routeFor(req, self.location.origin, precached, manifest.base);
  if (route === 'network') return;
  event.respondWith(respond(route, req));
});

async function respond(route: 'shell' | 'precache' | 'runtime', req: Request): Promise<Response> {
  if (route === 'shell') {
    return (await caches.match(shellUrl, { cacheName: CACHE })) ?? fetch(req);
  }
  if (route === 'precache') {
    return (await caches.match(req, { cacheName: CACHE })) ?? fetch(req);
  }
  const cache = await caches.open(RUNTIME_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) void cache.put(req, res.clone());
  return res;
}
