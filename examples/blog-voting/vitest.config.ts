import { defineConfig } from 'vitest/config'

// Standalone config so `vitest run` doesn't load the app's Start/Vite plugins
// (which hang teardown), and so the embedded PGlite engine backs tests that
// don't inject their own `storage`.
export default defineConfig({
  test: {
    name: 'blog-voting',
    environment: 'node',
    setupFiles: ['@tanstack/cms-store-postgres/testing'],
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
})
