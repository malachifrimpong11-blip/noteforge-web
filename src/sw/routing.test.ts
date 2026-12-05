import { describe, expect, it } from 'vitest';
import { cacheName, missingShellAssets, precacheList, routeFor, RUNTIME_CACHE, shellReferences, staleCaches, versionHash } from './routing';

const origin = 'https://notes.example';
const precached = new Set(['/', '/index.html', '/assets/index-abc.js']);
const req = (path: string, over: Partial<{ method: string; mode: string }> = {}) => ({
  url: path.startsWith('http') ? path : origin + path,
  method: 'GET',
  mode: 'cors',
  ...over,
});

describe('service worker routing', () => {
  it('serves the app shell for every navigation (hash routes all load /)', () => {
    expect(routeFor(req('/', { mode: 'navigate' }), origin, precached)).toBe('shell');
    expect(routeFor(req('/anything?x=1', { mode: 'navigate' }), origin, precached)).toBe('shell');
  });

  it('serves built files from the precache and pdf.js CMaps from the runtime cache', () => {
    expect(routeFor(req('/assets/index-abc.js'), origin, precached)).toBe('precache');
    expect(routeFor(req('/pdfjs/cmaps/UniJIS-UCS2-H.bcmap'), origin, precached)).toBe('runtime');
  });

  it('leaves other requests to the network', () => {
    expect(routeFor(req('/assets/index-abc.js', { method: 'POST' }), origin, precached)).toBe('network');
    expect(routeFor(req('https://cdn.other/x.js'), origin, precached)).toBe('network');
    expect(routeFor(req('/unknown.json'), origin, precached)).toBe('network');
    expect(routeFor({ url: 'not a url', method: 'GET', mode: 'cors' }, origin, precached)).toBe('network');
  });

  it('respects a non-root base path', () => {
    expect(routeFor(req('/app/pdfjs/cmaps/a.bcmap'), origin, precached, '/app/')).toBe('runtime');
  });
});

describe('precache list', () => {
  it('includes the shell and built files but not maps, the worker, licences or CMaps', () => {
    const list = precacheList([
      'assets/index-abc.js',
      'assets/index-abc.js.map',
      'sw.js',
      'pdfjs/wasm/openjpeg.wasm',
      'pdfjs/cmaps/Adobe-Japan1-0.bcmap',
      'pdfjs/wasm/LICENSE_OPENJPEG',
      'icons/apple-touch-icon.png',
      '/manifest.webmanifest',
      '.DS_Store',
    ]);
    expect(list).toEqual([
      '/',
      '/assets/index-abc.js',
      '/icons/apple-touch-icon.png',
      '/index.html',
      '/manifest.webmanifest',
      '/pdfjs/wasm/openjpeg.wasm',
    ]);
  });

  it('versions caches by the file list and cleans up only old precaches', () => {
    const a = versionHash(['/a-1.js']);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(versionHash(['/a-1.js'])).toBe(a);
    expect(versionHash(['/a-2.js'])).not.toBe(a);
    const current = cacheName(a);
    expect(staleCaches([cacheName('old'), current, RUNTIME_CACHE, 'someone-else'], current)).toEqual([cacheName('old')]);
  });
});

describe('offline copy consistency', () => {
  const html = `<!doctype html><html><head>
    <link rel="manifest" href="/app/manifest.webmanifest" />
    <link rel="icon" href="/app/icons/icon.svg" />
    <script type="module" crossorigin src="/app/assets/index-NEW.js"></script>
    <link rel="modulepreload" href="/app/assets/vendor-NEW.js">
    <link rel="stylesheet" href="/app/assets/index-NEW.css">
    <script>/* inline self-repair */</script>
    <a href="https://example.com/x.js">x</a>
  </head></html>`;

  it('lists the built files a page refers to', () => {
    expect(shellReferences(html, '/app/')).toEqual(['/app/assets/index-NEW.css', '/app/assets/index-NEW.js', '/app/assets/vendor-NEW.js']);
  });

  it('accepts a page whose code is all in the precache, and rejects a page from another build', () => {
    const current = new Set(['/app/assets/index-NEW.js', '/app/assets/vendor-NEW.js', '/app/assets/index-NEW.css']);
    expect(missingShellAssets(html, current, '/app/')).toEqual([]);
    const stale = html.replace(/NEW/g, 'OLD');
    expect(missingShellAssets(stale, current, '/app/')).toEqual([
      '/app/assets/index-OLD.css',
      '/app/assets/index-OLD.js',
      '/app/assets/vendor-OLD.js',
    ]);
  });
});
