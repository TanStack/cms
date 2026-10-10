import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/provider.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://localhost:3023', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'vite dev --port 3023 --strictPort',
    env: {
      CMS_DATA_DIR: 'node_modules/.e2e-search-data',
      SEARCH_AI_ENDPOINT: 'http://127.0.0.1:3024/translate',
    },
    url: 'http://localhost:3023/',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
