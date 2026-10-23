import { defineConfig, devices } from '@playwright/test'
const dataDir = 'node_modules/.e2e-data'
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 15000 },
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3035', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--no-sandbox'] },
      },
    },
  ],
  webServer: {
    command:
      'node scripts/prepare-e2e.mjs && vite dev --port 3035 --strictPort',
    env: {
      CMS_DATA_DIR: dataDir,
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      BASE_AI_PROVIDER: '',
      BASE_AI_MODEL: '',
      CMS_AUTH_SECRET: '',
      BASE_ORIGIN: 'http://127.0.0.1:3035',
    },
    url: 'http://127.0.0.1:3035/api/cms/v1/health',
    reuseExistingServer: false,
    timeout: 120000,
  },
})
