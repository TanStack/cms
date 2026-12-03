import { defineConfig } from 'vitest/config'

// This example has no unit tests (it's a WP-vs-TanStack comparison app). Use a
// standalone vitest config so `vitest run` doesn't load the app's Start/Vite
// plugins — which start a server that never closes and hang teardown.
export default defineConfig({
  test: {
    name: 'wp-vs-tanstack',
    environment: 'node',
    passWithNoTests: true,
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
  },
})
