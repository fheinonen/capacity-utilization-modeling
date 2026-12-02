import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Portable single-HTML build config:
 * - Inlines all JS, CSS, and assets into a single index.html so recipients can
 *   unzip and double-click the HTML file directly (file://) with zero server.
 * - Sets VITE_STANDALONE=true so all 6 modeling engines, Teams/Roster optimizers,
 *   localStorage persistence, and 5-sheet Excel (.xlsx) export run 100% offline.
 */
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  define: {
    'import.meta.env.VITE_STANDALONE': JSON.stringify('true'),
  },
  build: {
    outDir: 'dist-portable',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
  },
});
