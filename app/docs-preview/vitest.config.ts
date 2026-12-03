import { defineConfig } from 'vitest/config'

// A plain Node config so the tests don't load the app's Vite plugins
// (TanStack Start, Nitro) from vite.config.ts.
export default defineConfig({
  test: {
    testTimeout: 20_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 20_000,
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
})
