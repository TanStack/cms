import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    dir: './',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      exclude: [
        'node_modules/',
        'dist/',
        'tests/',
        'src/routes/',
        '**/*.test.ts',
        '**/*.config.ts',
      ],
      include: ['src/**/*.{ts,tsx}'],
      thresholds: {
        statements: 78,
        branches: 65,
        functions: 80,
        lines: 80,
      },
    },
  },
})
