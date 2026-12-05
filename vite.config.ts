import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { pdfjsAssets } from './tools/pdfjsAssets.ts';
import { serviceWorker } from './tools/serviceWorker.ts';

// `npm run dev:https` (mode "https") serves over HTTPS with a self-signed
// certificate, so an iPad on the LAN gets a secure context: the microphone
// only works there. Safari shows a certificate warning the first time.
// NOTEFORGE_BASE sets the path the app is served from, e.g. "/noteforge-web/" for
// GitHub Pages (https://<user>.github.io/noteforge-web/). Defaults to the site root.
export default defineConfig(({ mode }) => ({
  base: process.env.NOTEFORGE_BASE ?? '/',
  plugins: [react(), pdfjsAssets(), serviceWorker(), ...(mode === 'https' ? [basicSsl({ name: 'noteforge-dev' })] : [])],
  build: {
    target: 'es2022',
    sourcemap: true,
    // pdf.js (legacy build, with polyfills for older iPads) is ~500 KB and only loads with PDFs.
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: 'node',
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
}));
