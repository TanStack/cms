import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    dir: './',
    watch: false,
    globals: true,
    environment: 'node',
    // Core no longer ships a storage default; this restores the embedded PGlite
    // engine for tests that don't inject their own `storage`.
    setupFiles: ['@tanstack/cms-store-postgres/testing'],
    // Many tests spin up the embedded PGlite engine (WASM init) and some bulk-
    // import thousands of documents; the 5s default flakes out on loaded CI
    // runners (e.g. the minimum-Node job). Give DB-backed tests headroom.
    testTimeout: 60_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 60_000,
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      exclude: [
        'node_modules/',
        'dist/',
        'tests/',
        'src/routes/',
        '**/*.test.ts',
        '**/*.config.ts',
      ],
      include: ['src/**/*.{ts,tsx}'],
      thresholds: {
        statements: 78,
        branches: 65,
        functions: 80,
        lines: 80,
      },
    },
  },
})
