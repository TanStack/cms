import { coverageConfigDefaults, defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    name: packageJson.name,
    dir: './',
    watch: false,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // `testing.ts` is the vitest setup module shipped in src/ for consumers
      // (it wires setDefaultStorageFactory); it's test infra, not production.
      exclude: [...coverageConfigDefaults.exclude, 'src/testing.ts'],
      thresholds: {
        statements: 90,
        // A tight ratchet just below current (73.95%): the conformance suite
        // drives the happy paths; the remaining branches are defensive edges.
        // (The sibling @tanstack/cms-store-postgres gates branches at 68.)
        branches: 72,
        functions: 90,
        lines: 90,
      },
    },
  },
})
