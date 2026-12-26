import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => ({
  clearScreen: false,
  base: './',
  oxc: { jsx: { importSource: 'preact' } },
  server: { host: '127.0.0.1', port: 1422, strictPort: true, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  // The standalone preview in gen/demo already contains bundled scripts.
  optimizeDeps: { entries: ['index.html'] },
  define: { __DEMO__: mode === 'demo', __TEST_RELAY__: mode === 'local-test' },
  build: {
    target: ['safari16', 'chrome105'],
    outDir: mode === 'demo' ? 'gen/demo' : mode === 'local-test' ? 'gen/test' : 'dist',
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
}));
