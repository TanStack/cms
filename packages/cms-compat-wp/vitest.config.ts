import { coverageConfigDefaults, defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    testTimeout: 20_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 20_000,
    name: packageJson.name,
    dir: './',
    watch: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // The WP-import admin screen is a React component — UI exercised by E2E,
      // not unit tests (mirrors core excluding src/routes/).
      exclude: [...coverageConfigDefaults.exclude, 'src/admin/**'],
      // Ratchet floors at current coverage (pre-existing debt): they prevent
      // regression and should be raised as the WP feature-ops gain tests.
      // TODO(coverage): bring these back toward 80/65/80/80.
      thresholds: {
        statements: 63,
        branches: 55,
        functions: 55,
        lines: 60,
      },
    },
  },
})
