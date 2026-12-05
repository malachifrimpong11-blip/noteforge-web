import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { precacheList, versionHash } from '../src/sw/routing.ts';

const PLACEHOLDER = /(["'`])__NF_PRECACHE__\1/;

/**
 * Production-only: builds src/sw/sw.ts into /sw.js and injects the precache
 * manifest (every built file plus public/ files, versioned by a hash of their
 * names, so a new build installs a fresh cache and drops the old one).
 */
export function serviceWorker(): Plugin {
  let root = '';
  let publicDir = '';
  let base = '/';

  return {
    name: 'noteforge-service-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
      base = config.base;
    },
    buildStart() {
      this.emitFile({ type: 'chunk', id: path.resolve(root, 'src/sw/sw.ts'), fileName: 'sw.js' });
    },
    generateBundle(_options, bundle) {
      const files = [...Object.keys(bundle), ...listFiles(publicDir)];
      const list = precacheList(files, base);
      const manifest = { version: versionHash(list), files: list, base };
      const sw = bundle['sw.js'];
      if (!sw || sw.type !== 'chunk') throw new Error('sw.js was not built');
      if (!PLACEHOLDER.test(sw.code)) throw new Error('Precache placeholder missing from sw.js');
      if (/^\s*(import|export)\b/m.test(sw.code)) {
        throw new Error('sw.js must be a classic script; it imports shared app code');
      }
      sw.code = sw.code.replace(PLACEHOLDER, JSON.stringify(JSON.stringify(manifest)));
    },
  };
}

function listFiles(dir: string, prefix = ''): string[] {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}
