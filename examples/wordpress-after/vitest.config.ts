import { defineConfig } from 'vitest/config'

// A plain Node config so the parity tests don't load the app's Vite plugins
// (TanStack Start, Nitro) from vite.config.ts.
export default defineConfig({
  test: {
    environment: 'node',
    // Embedded PGlite engine for tests that don't inject their own storage.
    setupFiles: ['@tanstack/cms-store-postgres/testing'],
    // Parity tests boot a full CMS + PGlite; 5s flakes on loaded CI runners.
    testTimeout: 20_000,
    include: ['src/**/*.test.ts'],
  },
})
