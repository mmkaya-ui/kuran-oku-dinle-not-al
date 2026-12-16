import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite config — standalone Kuran Talebesi PWA (React + Vite)
// Outputs to dist/
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        // Stable filename for SW so cache busting via version bump works predictably
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]'
      }
    }
  },
  server: {
    port: 5173,
    open: true
  }
});
