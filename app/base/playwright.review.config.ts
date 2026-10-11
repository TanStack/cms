import { defineConfig } from '@playwright/test'
import base from './playwright.config'

const directory = `playwright-report/reviews/${process.env.BASE_REVIEW_RUN ?? 'latest'}`
const slowMo = Number(process.env.BASE_REVIEW_SLOWMO ?? 250)

export default defineConfig(base, {
  timeout: 180000,
  outputDir: `${directory}/artifacts`,
  reporter: [
    ['list'],
    ['html', { outputFolder: `${directory}/html`, open: 'never' }],
    ['json', { outputFile: `${directory}/results.json` }],
  ],
  use: {
    headless: false,
    viewport: { width: 1440, height: 900 },
    video: {
      mode: 'on',
      size: { width: 1440, height: 900 },
      show: {
        actions: { duration: 750, cursor: 'pointer', position: 'top-right' },
        test: { level: 'title', position: 'bottom-left', fontSize: 16 },
      },
    },
    trace: 'on',
  },
  projects: base.projects?.map((project) => ({
    ...project,
    use: {
      ...project.use,
      viewport: { width: 1440, height: 900 },
      launchOptions: { ...project.use?.launchOptions, slowMo },
    },
  })),
})
