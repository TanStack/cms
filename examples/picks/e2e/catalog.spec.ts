import { expect, test } from '@playwright/test'

test('searches, refines, sorts and paginates the SQLite picks catalog', async ({
  page,
}) => {
  const errors: Array<string> = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: 'Find your next pick.' }),
  ).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('10 results')
  await expect(
    page.getByRole('button', { name: 'Interpret with AI' }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Kirinite Beehive 1.5' }),
  ).toBeVisible()
  await page
    .getByRole('checkbox', { name: 'Honey Picks (2)', exact: true })
    .check()
  await expect(page.getByRole('status')).toHaveText('2 results')
  await expect(page.getByText('Page 1 of 1')).toBeVisible()
  await expect(
    page.getByRole('checkbox', { name: 'Dunlop (6)', exact: true }),
  ).toBeVisible()
  await page.getByLabel('Maximum Thickness (mm)').fill('1.5')
  await expect(page.getByRole('status')).toHaveText('1 result')
  await expect(
    page.getByRole('heading', { name: 'Kirinite Beehive 1.5' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Clear facets' }).click()
  await page.getByRole('searchbox').fill('warm strumming')
  await expect(page.getByRole('status')).toHaveText('1 result')
  await expect(
    page.getByRole('heading', { name: '351 Premium Celluloid Medium' }),
  ).toBeVisible()
  await page.getByRole('searchbox').fill('')
  await expect(page.getByRole('status')).toHaveText('10 results')
  await page.getByRole('checkbox', { name: 'wood (1)', exact: true }).check()
  await expect(page.getByRole('heading', { name: 'Ebony Pick' })).toBeVisible()
  await page.getByRole('button', { name: 'Remove material filter' }).click()
  await page
    .getByLabel('Sort', { exact: true })
    .selectOption('thickness_mm:asc')
  await expect(page.locator('.pick-results article').first()).toContainText(
    '351 Premium Celluloid Medium',
  )
  await page.screenshot({
    path: 'test-results/catalog-desktop.png',
    fullPage: true,
  })
  expect(errors).toEqual([])
})
test('works on mobile and retains regular search across auth personas', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await context.addCookies([
    {
      name: 'cms_mock_role',
      value: 'customer',
      domain: 'localhost',
      path: '/',
    },
  ])
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('10 results')
  await page.getByRole('searchbox').fill('Tortex')
  await expect(page.getByRole('status')).toHaveText('3 results')
  await expect(
    page.getByRole('button', { name: 'Interpret with AI' }),
  ).toBeVisible()
  await page.screenshot({
    path: 'test-results/catalog-mobile.png',
    fullPage: true,
  })
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
})

test('enforces AI flags on the server and validates provider filters', async ({
  page,
  context,
  request,
}) => {
  await page.goto('/')
  const before = (await (
    await request.get('http://127.0.0.1:3024/calls')
  ).json()) as { calls: number }
  const result = await page.evaluate(async () => {
    try {
      // Exercise the client RPC directly, bypassing the hidden anonymous control.
      const module = await import('/src/search.functions.ts')
      await module.translatePicks({ data: 'warm picks under 1mm' })
      return 'allowed'
    } catch {
      return 'rejected'
    }
  })
  expect(result).toBe('rejected')
  expect(
    await (await request.get('http://127.0.0.1:3024/calls')).json(),
  ).toEqual(before)
  await context.addCookies([
    {
      name: 'cms_mock_role',
      value: 'customer',
      domain: 'localhost',
      path: '/',
    },
  ])
  await page.reload()
  await page.getByRole('searchbox').fill('warm picks under 1mm')
  await page.getByRole('button', { name: 'Interpret with AI' }).click()
  await expect(page.getByRole('status')).toHaveText('1 result')
  await expect(
    page.getByRole('heading', { name: '351 Premium Celluloid Medium' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Remove query filter' }).click()
  await expect(page.getByRole('status')).toHaveText('10 results')
  await page.getByRole('searchbox').fill('unknown field attempt')
  await page.getByRole('button', { name: 'Interpret with AI' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Remove query filter' }),
  ).toHaveCount(0)
})
