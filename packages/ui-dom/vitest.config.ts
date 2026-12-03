import { defineConfig } from 'vitest/config'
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
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Browser-only: registers tools on navigator.modelContext, which happy-dom lacks.
      exclude: ['src/webmcp.ts'],
      thresholds: {
        statements: 70,
        branches: 60,
        functions: 70,
        lines: 70,
      },
    },
  },
})
