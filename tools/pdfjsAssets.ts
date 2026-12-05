import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Serves pdf.js data files at /pdfjs/* in dev and copies them into the build:
 * - cmaps: CJK and other non-embedded font encodings
 * - standard_fonts: the 14 standard PDF fonts when a file doesn't embed them
 * - wasm: JBIG2/JPEG 2000 decoders (common in scanned PDFs), colour management
 * - iccs: ICC colour profiles
 */
const DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

const TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.bcmap': 'application/octet-stream',
  '.icc': 'application/vnd.iccprofile',
};

export function pdfjsAssets(): Plugin {
  const root = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));

  return {
    name: 'noteforge-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\/+/, '');
        const dir = rel.split('/')[0] ?? '';
        if (!DIRS.includes(dir) || rel.includes('..')) return next();
        const file = path.join(root, rel);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of DIRS) {
        const abs = path.join(root, dir);
        if (!fs.existsSync(abs)) continue;
        for (const name of fs.readdirSync(abs)) {
          const file = path.join(abs, name);
          if (!fs.statSync(file).isFile() || name.startsWith('LICENSE')) continue;
          this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: fs.readFileSync(file) });
        }
      }
    },
  };
}
