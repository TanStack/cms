import { coverageConfigDefaults, defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    testTimeout: 60_000,
    // Hooks boot PGlite/seed; match testTimeout so coverage
    // instrumentation on slow CI runners doesn't trip the 10s default.
    hookTimeout: 60_000,
    name: packageJson.name,
    dir: './',
    watch: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    coverage: {
      provider: 'v8',
      // `testing.ts` / `testing-disk.ts` are vitest setup modules shipped in
      // src/ for consumers (they wire setDefaultStorageFactory); test infra,
      // not production code.
      exclude: [
        ...coverageConfigDefaults.exclude,
        'src/testing.ts',
        'src/testing-disk.ts',
      ],
      thresholds: {
        statements: 95,
        branches: 68,
        functions: 90,
        lines: 95,
      },
    },
  },
})
