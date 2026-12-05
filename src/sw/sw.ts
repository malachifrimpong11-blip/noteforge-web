/// <reference lib="webworker" />
/**
 * NoteForge service worker: makes the installed app work offline.
 *
 * Built by tools/serviceWorker.ts, which replaces the placeholder below with
 * the list of built files. Notes, ink, audio and PDFs live in IndexedDB, not
 * here; this only caches the app itself.
 */
import { cacheName, routeFor, RUNTIME_CACHE, staleCaches } from './routing';

declare const self: ServiceWorkerGlobalScope;

const manifest: { version: string; files: string[]; base: string } = JSON.parse('__NF_PRECACHE__');
const CACHE = cacheName(manifest.version);
const precached = new Set(manifest.files);
const shellUrl = `${manifest.base}index.html`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(manifest.files)));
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

// The page asks the waiting worker to take over when the user taps "Reload".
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
