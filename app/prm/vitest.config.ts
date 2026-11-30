import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // PGlite-backed governance tests exceed the 5s default on loaded CI runners.
    testTimeout: 20_000,
  },
})
