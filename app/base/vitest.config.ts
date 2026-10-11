import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    name: 'base',
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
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
