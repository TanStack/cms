import { expect } from '@playwright/test'
import { BASE_URL } from './env'
import type { BrowserContext, Page } from '@playwright/test'

export type Role =
  | 'admin'
  | 'editor'
  | 'author'
  | 'viewer'
  | 'customer'
  | 'unauthenticated'

/** Sign in as a mock-auth persona (the blog uses `createMockAuth()`). */
export async function signInAs(context: BrowserContext, role: Role) {
  await context.clearCookies()
  await context.addCookies([
    { name: 'cms_mock_role', value: role, url: BASE_URL },
  ])
}

/** Navigate and wait for the app to hydrate. */
export async function open(page: Page, path: string) {
  await page.goto(path)
  await waitForHydration(page)
}

/** Reload and wait for the app to hydrate; clicks on server-rendered markup before then are lost. */
export async function reload(page: Page) {
  await page.reload()
  await waitForHydration(page)
}

async function waitForHydration(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.waitForFunction(() =>
    Object.keys(document).some((k) => k.startsWith('__reactContainer')),
  )
  await expect(page.locator('body')).not.toBeEmpty()
}

export async function createDocument(
  page: Page,
  collection: string,
  title: string,
) {
  await open(page, `/content?collection=${collection}`)
  await page.getByRole('button', { name: /^\+ New/ }).click()
  await page.getByPlaceholder(/title…$/).fill(title)
  await page.getByRole('button', { name: 'Create & Edit →' }).click()
  await page.waitForURL(/\/edit\//)
  // The URL changes before the editor renders; the list's create form also
  // has a "Title" box.
  await expect(
    page.getByRole('button', { name: /^(Save|Publish changes|Save draft)$/ }),
  ).toBeVisible()
}
