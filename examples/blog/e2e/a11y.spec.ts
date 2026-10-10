import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { open, signInAs } from './helpers'
import type { Page } from '@playwright/test'

const ADMIN_PAGES = [
  '/content',
  '/content?collection=post',
  '/edit/post/hello-world',
  '/edit/page/home',
  '/review',
  '/agent',
  '/settings',
]

/** Critical and serious WCAG 2.1 A/AA violations on the page (or `selector`). */
async function blockingViolations(page: Page, selector?: string) {
  let builder = new AxeBuilder({ page }).withTags([
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
  ])
  if (selector) builder = builder.include(selector)
  const { violations } = await builder.analyze()
  return violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => n.target.join(' ')),
    }))
}

const PUBLIC_PAGES = ['/', '/post/hello-world', '/no-such-page']

for (const path of PUBLIC_PAGES) {
  test(`public ${path} has no serious accessibility violations`, async ({
    page,
    context,
  }) => {
    await signInAs(context, 'unauthenticated')
    await open(page, path)
    expect(await blockingViolations(page)).toEqual([])
  })
}

test('the media library has no serious accessibility violations', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/page/home')
  const field = page.getByRole('group', { name: 'Featured image' })
  await field.getByRole('button', { name: 'Media library' }).click()
  await expect(field.getByText(/^Media library \(\d+\)$/)).toBeVisible()
  expect(await blockingViolations(page)).toEqual([])
})

for (const path of ADMIN_PAGES) {
  test(`${path} has no serious accessibility violations`, async ({
    page,
    context,
  }) => {
    await signInAs(context, 'admin')
    await open(page, path)
    expect(await blockingViolations(page)).toEqual([])
  })
}

test('the relation picker popup has no serious accessibility violations', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/post/hello-world')
  await page.getByRole('combobox', { name: /^Related posts/ }).focus()
  await expect(
    page.getByRole('listbox').getByRole('option').first(),
  ).toBeVisible()
  expect(await blockingViolations(page, '[role="listbox"]')).toEqual([])
})
