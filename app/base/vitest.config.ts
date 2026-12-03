import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    name: 'base',
    environment: 'node',
    // Core ships no storage default; restore the embedded PGlite engine for
    // tests that don't inject their own `storage`. Base uses the on-disk
    // variant: the recover-owner test spawns a subprocess that reads the
    // database file, so it needs real persistence, not the shared in-memory VM.
    setupFiles: ['@tanstack/cms-store-postgres/testing-disk'],
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    // Tests drive the embedded PGlite engine (WASM init) and multi-step
    // governance flows; the 5s default flakes out on loaded CI runners.
    testTimeout: 20_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/routeTree.gen.ts',
        'src/routes/**',
        'src/*.functions.ts',
        'src/router.tsx',
        'src/live.ts',
      ],
      reporter: ['text', 'json-summary'],
    },
  },
})
