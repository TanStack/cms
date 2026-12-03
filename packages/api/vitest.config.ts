import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    dir: './',
    watch: false,
    environment: 'node',
    // Core ships no storage default; restore the embedded PGlite engine
    // for tests that don't inject their own `storage`.
    setupFiles: ['@tanstack/cms-store-postgres/testing'],
    // DB-backed tests (embedded PGlite) flake at the 5s default on the loaded
    // minimum-Node runner; match cms-cli's headroom.
    testTimeout: 60_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 60_000,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Start server functions need a request context; the E2E suite covers them.
      exclude: ['src/start.ts', 'src/images.ts'],
      thresholds: {
        statements: 88,
        branches: 73,
        functions: 90,
        lines: 88,
      },
    },
  },
})
