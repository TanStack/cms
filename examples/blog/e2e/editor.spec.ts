import { expect, test } from '@playwright/test'
import { createDocument, open, reload, signInAs } from './helpers'
import type { APIRequestContext } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const SAVE = /^(Save|Publish changes)$/

async function getDoc(
  request: APIRequestContext,
  collection: string,
  id: string,
) {
  const res = await request.get(
    `/api/cms/v1/ops/getDocument?collection=${collection}&id=${id}`,
  )
  return (await res.json()).result.doc as Record<string, unknown>
}

async function saveElsewhere(
  request: APIRequestContext,
  id: string,
  title: string,
) {
  const res = await request.post('/api/cms/v1/ops/save', {
    data: { collection: 'post', id, doc: { title } },
  })
  expect(res.status()).toBe(200)
}

test('a stale save offers reload and overwrite', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E conflict')
  const title = page.getByRole('textbox', { name: /^Title/ })

  await saveElsewhere(page.request, 'e2e-conflict', 'Changed elsewhere')
  await title.fill('Mine')
  await page.getByRole('button', { name: SAVE }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Someone else changed this document')

  await alert.getByRole('button', { name: 'Reload latest' }).click()
  await expect(title).toHaveValue('Changed elsewhere')
  await expect(page.getByRole('alert')).toHaveCount(0)

  await saveElsewhere(page.request, 'e2e-conflict', 'Changed again')
  await title.fill('Mine, for real')
  await page.getByRole('button', { name: SAVE }).click()
  await page
    .getByRole('alert')
    .getByRole('button', { name: 'Overwrite' })
    .click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  expect((await getDoc(page.request, 'post', 'e2e-conflict')).title).toBe(
    'Mine, for real',
  )
})

test('leaving with unsaved changes asks first', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await open(page, '/edit/post/e2e-conflict')
  const review = page.getByRole('link', { name: 'Review queue' })

  // A clean editor navigates freely.
  await review.click()
  await expect(page).toHaveURL(/\/review/)
  await page.goBack()
  await expect(page).toHaveURL(/\/edit\/post\/e2e-conflict/)

  await page.getByRole('textbox', { name: /^Title/ }).fill('Unsaved title')
  await review.click()
  const guard = page.getByRole('alertdialog', {
    name: 'You have unsaved changes.',
  })
  await expect(guard).toBeVisible()
  await guard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/edit\/post\/e2e-conflict/)
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(
    'Unsaved title',
  )

  await review.click()
  await guard.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page).toHaveURL(/\/review/)
  expect((await getDoc(page.request, 'post', 'e2e-conflict')).title).toBe(
    'Mine, for real',
  )
})

test('validation errors appear next to the field', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  const created = await page.request.post('/api/cms/v1/ops/save', {
    data: {
      collection: 'redirect',
      id: 'e2e-redirect',
      doc: { from: '/e2e-old', to: '/post/hello-world', permanent: true },
      create: true,
    },
  })
  expect(created.status()).toBe(200)

  await open(page, '/edit/redirect/e2e-redirect')
  await page
    .getByRole('textbox', { name: /^To \(path or URL\)/ })
    .fill('javascript:alert(1)')
  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByRole('alert')).toContainText(
    'Fix the highlighted fields',
  )
  await expect(page.locator('[data-field-error="to"]')).toContainText(
    'Must be a path starting with / or an http(s) URL',
  )
  expect((await getDoc(page.request, 'redirect', 'e2e-redirect')).to).toBe(
    '/post/hello-world',
  )
})

test('a save the schema rejects stays in the browser until it is fixed', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  const id = 'e2e-client-check'
  const created = await page.request.post('/api/cms/v1/ops/save', {
    data: {
      collection: 'redirect',
      id,
      doc: { from: '/e2e-client', to: '/post/hello-world', permanent: true },
      create: true,
    },
  })
  expect(created.status()).toBe(200)

  await open(page, `/edit/redirect/${id}`)
  const sent: Array<string> = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.postData()?.includes(id)) {
      sent.push(request.url())
    }
  })
  const to = page.getByRole('textbox', { name: /^To \(path or URL\)/ })
  const error = page.locator('[data-field-error="to"]')

  await to.fill('')
  await to.blur()
  await expect(error).toHaveText('To (path or URL) is required')

  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByRole('alert')).toContainText(
    'Fix the highlighted fields',
  )
  await expect(error).toHaveText('To (path or URL) is required')
  expect(sent).toEqual([])
  expect((await getDoc(page.request, 'redirect', id)).to).toBe(
    '/post/hello-world',
  )

  await to.fill('/post/fixed')
  await to.blur()
  await expect(error).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  expect(sent.length).toBeGreaterThan(0)
  expect((await getDoc(page.request, 'redirect', id)).to).toBe('/post/fixed')
})

test('scheduling stores the local time as UTC', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E scheduled')
  await page.getByLabel('Scheduled publish').fill('2099-01-02T09:30')
  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  const expected = await page.evaluate(() =>
    new Date('2099-01-02T09:30').toISOString(),
  )
  expect((await getDoc(page.request, 'post', 'e2e-scheduled')).publishAt).toBe(
    expected,
  )
  await page.reload()
  await expect(page.getByLabel('Scheduled publish')).toHaveValue(
    '2099-01-02T09:30',
  )
})

test('an editor restores an earlier revision', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E revisions')
  await page
    .getByRole('textbox', { name: /^Title/ })
    .fill('E2E revisions, second draft')
  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()

  await reload(page)
  await page
    .locator('li', { hasText: /^v1\b/ })
    .getByRole('button', { name: 'Restore' })
    .click()
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue(
    'E2E revisions',
  )
  expect((await getDoc(page.request, 'post', 'e2e-revisions')).title).toBe(
    'E2E revisions',
  )
})

test('the editor shows where a document stands and runs its workflow actions', async ({
  page,
  context,
}) => {
  await signInAs(context, 'admin')
  await createDocument(page, 'post', 'E2E workflow')
  const state = page.getByTestId('editor-state')
  const title = page.getByRole('textbox', { name: /^Title/ })
  await expect(state).toHaveText('Unpublished')
  await page.getByRole('checkbox', { name: /Published/ }).check()
  await page.getByRole('button', { name: SAVE }).click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  await expect(state).toHaveText('Published')

  // A publisher's edit to a live post is a draft; discarding it is an action.
  await title.fill('E2E workflow, draft')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved ✓').first()).toBeVisible()
  await expect(state).toHaveText('Draft')
  await page.getByRole('button', { name: 'Discard draft' }).click()
  await expect(state).toHaveText('Published')
  await expect(title).toHaveValue('E2E workflow')

  // An author's edit waits for review, and a reviewer approves it in place.
  await signInAs(context, 'author')
  await open(page, '/edit/post/e2e-workflow')
  await title.fill('E2E workflow, reviewed')
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByText('Submitted for review ✓').first()).toBeVisible()
  await expect(state).toHaveText('Pending Review')
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)

  await signInAs(context, 'editor')
  await open(page, '/edit/post/e2e-workflow')
  await expect(state).toHaveText('Pending Review')
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(state).toHaveText('Published')
  await expect(title).toHaveValue('E2E workflow, reviewed')
  expect((await getDoc(page.request, 'post', 'e2e-workflow')).title).toBe(
    'E2E workflow, reviewed',
  )
})

test('a block is edited in place on the page', async ({ page, context }) => {
  await signInAs(context, 'admin')
  await open(page, '/p/home')
  await page
    .getByText('Edit this page — or ask the agent to.')
    .click({ modifiers: ['Alt'] })
  await page.getByPlaceholder('Hero heading…').fill('Welcome, edited in place')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => {
      const doc = await getDoc(page.request, 'page', 'home')
      return (doc.blocks as Array<{ heading?: string }>)[0]?.heading
    })
    .toBe('Welcome, edited in place')

  await signInAs(context, 'unauthenticated')
  await open(page, '/p/home')
  await expect(page.getByText('Welcome, edited in place')).toBeVisible()
})
