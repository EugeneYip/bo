import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 0,
  },
  server: { host: true },
  // Per-checkout cache: agent worktrees share node_modules via a symlink, and a shared
  // node_modules/.vite made concurrent dev servers invalidate each other ("Outdated Optimize Dep").
  cacheDir: '.vite',
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
    // pre-bundle everything up front so no mid-session re-optimization reloads the page
    include: ['three', 'three/addons/utils/BufferGeometryUtils.js', 'three/addons/lights/SunLight.js', 'postprocessing', 'n8ao'],
  },
});
