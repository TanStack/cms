import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    name: 'base',
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    // Tests drive the embedded PGlite engine (WASM init) and multi-step
    // governance flows; the 5s default flakes out on loaded CI runners.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/routeTree.gen.ts',
        'src/routes/**',
        'src/*.functions.ts',
        'src/router.tsx',
        'src/live.ts',
      ],
      reporter: ['text', 'json-summary'],
    },
  },
})
