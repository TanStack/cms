import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    dir: './',
    watch: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The first command cold-loads the fixture app's config through the TS loader.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      thresholds: {
        statements: 82,
        branches: 68,
        functions: 80,
        lines: 84,
      },
    },
  },
})
