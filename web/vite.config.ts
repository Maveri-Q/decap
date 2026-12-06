import { defineConfig } from 'vite';

// base './' so the build works from any folder, including DeWEB.
export default defineConfig({
  base: './',
  server: { port: 5173, fs: { allow: ['..'] } },
  build: { target: 'es2022', outDir: 'dist', assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
  worker: { format: 'es' },
});
