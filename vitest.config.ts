import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts, which is rooted at src/web for the UI bundle.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Spawning real interpreters is slow; give each test room to finish.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
