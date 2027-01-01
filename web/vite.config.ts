/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { visualizer } from 'rollup-plugin-visualizer';

/**
 * A correction of translation-resilience 0.5.0. It remembers the value that a text had before a change for 0.1 s, to undo what a
 * translator does. When React itself changes a text twice and the translator comes within that time, the value in between is taken
 * for the original, and the page shows a mixture of both ("(failed)done"; e2e/translation.spec.ts). Changes made by the page are
 * therefore forgotten at once. The build stops if the code of the library is not the expected one.
 */
function forgetOwnTextChanges(): Plugin {
  const before = `guarded("text write restore", () => restoreAttachedMember(node, true), void 0);`;
  const after = `${before}
      guarded("text write record", () => { drainPendingRecords(); recentOldValues.delete(node); }, void 0);`;
  return {
    name: 'forget-own-text-changes',
    transform(code, id) {
      if (!id.includes('translation-resilience/dist/index.js')) return;
      if (code.split(before).length !== 2)
        this.error('translation-resilience has changed: check the correction in vite.config.ts');
      return { code: code.replace(before, () => after), map: null };
    },
  };
}

export default defineConfig(({ mode }) => ({
  // `npm run analyze` (mode "analyze") writes a treemap of the bundle to docs/frontend/bundle-report.html.
  plugins: [
    react(),
    forgetOwnTextChanges(),
    mode === 'analyze' &&
      visualizer({
        filename: '../docs/frontend/bundle-report.html',
        gzipSize: true,
        template: 'treemap',
        title: 'Exo Retrieval web bundle',
      }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // In development the API gateway runs on :8080 (docker compose); requests to /api are forwarded there.
  optimizeDeps: { exclude: ['translation-resilience'] }, // so that the correction also works in development
  server: { port: 5173, proxy: { '/api': 'http://localhost:8080' } },
  preview: { proxy: { '/api': 'http://localhost:8080' } },
  build: {
    // Small fonts must stay files: the Content-Security-Policy does not allow fonts from data: URLs.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
    rollupOptions: {
      output: { manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], query: ['@tanstack/react-query'] } },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    coverage: {
      provider: 'v8',
      all: true,
      reportOnFailure: true,
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/api/types.ts', 'src/main.tsx'],
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
    },
  },
}));
