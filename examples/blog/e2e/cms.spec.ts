import { expect, test } from '@playwright/test'
import { createDocument, open, signInAs } from './helpers'

test.describe.configure({ mode: 'serial' })

// 1x1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

test('guests are kept out of the admin', async ({ page, context }) => {
  await signInAs(context, 'unauthenticated')
  await open(page, '/content')
  await expect(
    page.getByRole('heading', { name: 'CMS access required' }),
  ).toBeVisible()
})

test('the CMS routes render app blocks with the createRoutes renderers module', async ({
  page,
  context,
}) => {
  await signInAs(context, 'unauthenticated')
  const html = await (await page.request.get('/p/home')).text()
  expect(html).toContain('data-block="quote"')

  await open(page, '/')
  await page.getByRole('link', { name: /Welcome/ }).click()
  await page.waitForURL(/\/p\/home$/)
  const quote = page.locator('figure[data-block="quote"]')
  await expect(quote.locator('blockquote')).toHaveText(
    'Content is data; rendering is the app’s job.',
  )
  await expect(quote.locator('figcaption')).toHaveText('— The blog example')
})

test('an admin creates, edits, and publishes a post', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E launch post')
  await expect(page).toHaveURL(/\/edit\/post\/e2e-launch-post/)

  await page.getByRole('textbox', { name: /^Author/ }).fill('Playwright')
  await page.getByRole('checkbox', { name: /Published/ }).check()
  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await signInAs(context, 'unauthenticated')
  await open(page, '/post/e2e-launch-post')
  await expect(
    page.getByRole('heading', { name: 'E2E launch post' }),
  ).toBeVisible()
  await expect(page.getByText('Playwright')).toBeVisible()
})

test('edits to a live post stay drafts until published', async ({
  page,
  context,
}) => {
  await signInAs(context, 'editor')
  await open(page, '/edit/post/e2e-launch-post')
  await page
    .getByRole('textbox', { name: /^Title/ })
    .fill('E2E launch, revised')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved ✓').first()).toBeVisible()

  const guest = await context.browser()!.newContext()
  await signInAs(guest, 'unauthenticated')
  const visitor = await guest.newPage()
  await open(visitor, '/post/e2e-launch-post')
  await expect(
    visitor.getByRole('heading', { name: 'E2E launch post' }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect(page.getByText('Published ✓').first()).toBeVisible()
  await open(visitor, '/post/e2e-launch-post')
  await expect(
    visitor.getByRole('heading', { name: 'E2E launch, revised' }),
  ).toBeVisible()
  await guest.close()
})

test('an author submits for review and an editor approves', async ({
  page,
  context,
}) => {
  await signInAs(context, 'author')
  await open(page, '/edit/post/hello-world')
  await page
    .getByRole('textbox', { name: /^Title/ })
    .fill('Hello, reviewed world')
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByText('Submitted for review ✓').first()).toBeVisible()

  await signInAs(context, 'unauthenticated')
  await open(page, '/post/hello-world')
  await expect(page.getByRole('heading', { name: 'Hello world' })).toBeVisible()

  await signInAs(context, 'editor')
  await open(page, '/review')
  await expect(page.getByText('Hello, reviewed world').first()).toBeVisible()
  const proposal = page
    .locator('li')
    .filter({ has: page.getByTestId('review-state') })
    .filter({ hasText: 'Hello, reviewed world' })
  await expect(proposal.getByTestId('review-state')).toHaveText(
    'Pending review',
  )
  await proposal.getByLabel('Publish at').fill('2999-01-01T09:00')
  await proposal.getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(proposal.getByText(/^Publishes /)).toBeVisible()
  await proposal.getByRole('button', { name: 'Clear schedule' }).click()
  await expect(proposal.getByText(/^Publishes /)).toHaveCount(0)
  await proposal.getByRole('button', { name: 'Approve & publish' }).click()
  await expect(
    page.getByRole('button', { name: 'Approve & publish' }),
  ).toHaveCount(0)

  await signInAs(context, 'unauthenticated')
  await open(page, '/post/hello-world')
  await expect(
    page.getByRole('heading', { name: 'Hello, reviewed world' }),
  ).toBeVisible()
})

test('field access hides and locks fields an author may not change', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E field access')
  await page.getByRole('textbox', { name: /^Editor notes/ }).fill('keep me')
  await page.getByRole('checkbox', { name: /^Featured on home/ }).check()
  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await signInAs(context, 'author')
  await open(page, '/edit/post/e2e-field-access')
  await expect(
    page.getByRole('textbox', { name: /^Editor notes/ }),
  ).toHaveCount(0)
  const featured = page.getByRole('checkbox', { name: /^Featured on home/ })
  await expect(featured).toBeChecked()
  await expect(featured).toBeDisabled()
  await expect(page.getByText('You can’t change this field.')).toBeVisible()
  await page
    .getByRole('textbox', { name: /^Title/ })
    .fill('E2E field access, by author')
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByText('Submitted for review ✓').first()).toBeVisible()

  await signInAs(context, 'editor')
  await open(page, '/review')
  await expect(
    page.getByText('E2E field access, by author').first(),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Approve & publish' }).first().click()
  await expect(
    page.getByRole('button', { name: 'Approve & publish' }),
  ).toHaveCount(0)

  const saved = await page.request.get(
    '/api/cms/v1/ops/getDocument?collection=post&id=e2e-field-access',
  )
  const doc = (await saved.json()).result.doc
  expect(doc.title).toBe('E2E field access, by author')
  expect(doc.editorNotes).toBe('keep me')
  expect(doc.featured).toBe(true)
})

test('an admin adds a translation in a configured locale', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/post/e2e-launch-post')
  await page
    .getByRole('combobox', { name: 'Add translation' })
    .selectOption('es')
  await page.getByRole('button', { name: 'Translate into Español' }).click()
  await expect(page).toHaveURL(/\/edit\/post\/e2e-launch-post-es/)
  await expect(page.getByRole('combobox', { name: 'Locale' })).toHaveValue('es')
  await expect(
    page.getByRole('link', { name: 'e2e-launch-post', exact: true }),
  ).toBeVisible()
  await page.getByRole('textbox', { name: /^Title/ }).fill('Lanzamiento E2E')
  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await open(page, '/content?collection=post&locale=es')
  await expect(
    page.getByRole('link', { name: 'Lanzamiento E2E' }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: 'E2E launch, revised' }),
  ).toHaveCount(0)
})

test('the relation picker searches and links related posts', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/post/e2e-field-access')
  const picker = page.getByRole('combobox', { name: /^Related posts/ })
  await picker.fill('launch')
  await page.getByRole('option', { name: /\(e2e-launch-post\)/ }).click()
  await expect(
    page.getByRole('button', { name: /^Remove E2E launch, revised/ }),
  ).toBeVisible()
  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await page.reload()
  await expect(
    page.getByRole('button', { name: /^Remove E2E launch, revised/ }),
  ).toBeVisible()
  const saved = await page.request.get(
    '/api/cms/v1/ops/getDocument?collection=post&id=e2e-field-access',
  )
  expect((await saved.json()).result.doc.relatedPosts).toContain(
    'e2e-launch-post',
  )
})

test('an editor uploads an image to the media library', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/page/home')
  const field = page.getByRole('group', { name: 'Featured image' })
  await field.locator('input[type="file"]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: PNG,
  })
  await expect(field.locator('img')).toBeVisible()
  await expect(field.getByRole('button', { name: 'Remove' })).toBeVisible()

  await page.getByRole('button', { name: /^(Save|Publish changes)$/ }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  const saved = await page.request.get(
    '/api/cms/v1/ops/getDocument?collection=page&id=home',
  )
  const hero = (await saved.json()).result.doc.hero as string
  expect(hero).toMatch(/^\/api\/media\//)
  const res = await page.request.get(hero)
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toMatch(/^image\//)

  await field.getByRole('button', { name: 'Media library' }).click()
  await expect(
    field.getByRole('button', { name: /^Use / }).first(),
  ).toBeVisible()
})

test('bulk actions unpublish and republish posts', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await open(page, '/content?collection=post')
  await page.getByRole('checkbox', { name: 'Select all on this page' }).check()
  const toolbar = page.getByRole('toolbar')
  await toolbar.getByRole('button', { name: 'Unpublish' }).click()
  await expect(page.getByRole('status')).toContainText(
    /Unpublish: \d+ succeeded, 0 failed/,
  )

  const res = await page.request.get(
    '/api/cms/v1/ops/listPublishedDocuments?collection=post',
    {
      headers: { cookie: 'cms_mock_role=unauthenticated' },
    },
  )
  expect((await res.json()).result.total).toBe(0)

  await page.getByRole('checkbox', { name: 'Select all on this page' }).check()
  await toolbar.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('status')).toContainText(
    /Publish: \d+ succeeded, 0 failed/,
  )
})

test('the public API, sitemap, and robots respond', async ({ request }) => {
  const openapi = await request.get('/api/cms/v1/openapi.json')
  expect(openapi.status()).toBe(200)
  expect((await openapi.json()).openapi).toMatch(/^3\./)

  const sitemap = await request.get('/sitemap.xml')
  expect(await sitemap.text()).toContain('/post/e2e-launch-post')

  const robots = await request.get('/robots.txt')
  expect(await robots.text()).toContain('Disallow: /api/')
})
