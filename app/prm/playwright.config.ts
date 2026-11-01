import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://localhost:3024', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'vite dev --port 3024 --strictPort',
    env: {
      PRM_DATA_DIR: 'node_modules/.e2e-prm-data',
      CMS_DATA_DIR: 'node_modules/.e2e-prm-data',
      ANTHROPIC_API_KEY: '',
    },
    url: 'http://localhost:3024/api/cms/v1/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
