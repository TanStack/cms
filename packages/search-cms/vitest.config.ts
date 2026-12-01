import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    environment: 'node',
    // Integration suites boot a full CMS + PGlite; 5s flakes on loaded CI runners.
    testTimeout: 20_000,
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
