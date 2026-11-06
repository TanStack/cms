import { expect, test } from '@playwright/test'
import { open, signInAs } from './helpers'

test.describe.configure({ mode: 'serial' })

test('a nested locator is served by the collection catch-all', async ({
  page,
  context,
}) => {
  await signInAs(context, 'unauthenticated')
  await open(page, '/docs/guides/getting-started')
  await expect(
    page.getByRole('heading', { name: 'Getting started' }),
  ).toBeVisible()
  await expect(page.getByText('define a collection')).toBeVisible()

  const sitemap = await page.request.get('/sitemap.xml')
  expect(await sitemap.text()).toContain('/docs/guides/getting-started')

  const missing = await page.request.get('/docs/guides/nowhere')
  expect(missing.status()).toBe(404)
})

test('moving a published doc redirects its old URL', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/docs/getting-started')
  await page.getByRole('textbox', { name: /^Slug/ }).fill('guides/first-steps')
  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await signInAs(context, 'unauthenticated')
  await open(page, '/docs/guides/getting-started')
  await expect(page).toHaveURL(/\/docs\/guides\/first-steps$/)
  await expect(
    page.getByRole('heading', { name: 'Getting started' }),
  ).toBeVisible()
})
