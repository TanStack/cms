import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }

export default defineConfig({
  test: {
    name: packageJson.name,
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
