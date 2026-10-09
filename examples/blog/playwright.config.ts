import { defineConfig, devices } from '@playwright/test'
import { BASE_URL, PORT } from './e2e/env'

const DATA_DIR = 'node_modules/.e2e-data'

export default defineConfig({
  testDir: './e2e',
  // One dev server and one store: specs share state, so run them in order.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `rm -rf ${DATA_DIR} && vite dev --port ${PORT} --strictPort`,
    env: { CMS_DATA_DIR: DATA_DIR },
    url: `${BASE_URL}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
