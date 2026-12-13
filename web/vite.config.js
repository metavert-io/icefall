import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Daedala comes from node_modules (npm install). DAEDALA_DIR (absolute, or relative to this repository's root) points the
// page at a Daedala checkout instead. Either way there is one copy of three, the page's, which Daedala's solvers must
// build their nodes with.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DAEDALA_DIR = process.env.DAEDALA_DIR ? resolve(ROOT, process.env.DAEDALA_DIR) : null;
const daedalaDir = DAEDALA_DIR && {
  name: 'daedala-dir', enforce: 'pre',
  resolveId(id) {
    if (id !== 'daedala' && !id.startsWith('daedala/')) return null;
    const t = JSON.parse(readFileSync(resolve(DAEDALA_DIR, 'package.json'), 'utf8')).exports[id === 'daedala' ? '.' : './' + id.slice(8)];
    if (!t) throw new Error(`daedala has no export for ${id} (in ${DAEDALA_DIR})`);
    return resolve(DAEDALA_DIR, typeof t === 'string' ? t : t.default);
  },
};
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: daedalaDir ? [daedalaDir] : [],
  resolve: { dedupe: ['three'] },
  server: { host: '127.0.0.1', port: 5173, ...(DAEDALA_DIR ? { fs: { allow: [ROOT, DAEDALA_DIR] } } : {}) },
  preview: { host: '127.0.0.1', port: 4173 },
  build: { target: 'esnext', chunkSizeWarningLimit: 8000 },
  worker: { format: 'es', plugins: () => (daedalaDir ? [daedalaDir] : []) },
  optimizeDeps: { exclude: ['daedala'] },
});
