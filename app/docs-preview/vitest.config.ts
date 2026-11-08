import { defineConfig } from 'vitest/config'

// A plain Node config so the tests don't load the app's Vite plugins
// (TanStack Start, Nitro) from vite.config.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
})
