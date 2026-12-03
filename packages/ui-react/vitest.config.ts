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
    // Integration suites boot a full CMS + PGlite; 5s flakes on loaded CI runners.
    testTimeout: 20_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 20_000,
    include: ['tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      // Routes run inside a Start app; the E2E suite covers them.
      exclude: ['src/routes/**', 'src/virtual-routes.ts'],
      thresholds: {
        statements: 18,
        branches: 17,
        functions: 18,
        lines: 18,
      },
    },
  },
})
