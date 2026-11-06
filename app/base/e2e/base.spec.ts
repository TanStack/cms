import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
test.describe.configure({ mode: 'serial' })
const credentials = {
  email: 'owner@shop.example',
  password: 'coffee-owner-password',
}
async function login(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Email', { exact: true }).fill(credentials.email)
  await page.getByLabel('Password', { exact: true }).fill(credentials.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Morning Cup', exact: true }),
  ).toBeVisible()
}
async function op(page: Page, name: string, input: unknown) {
  const response = await page.request.post(`/api/cms/v1/ops/${name}`, {
    headers: { origin: 'http://127.0.0.1:3035' },
    data: input,
  })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()).result
}

/**
 * Approve the first change in `/review` and wait until it has left the
 * queue, so later reads see the approved state.
 */
async function approveFirstChange(page: Page) {
  await page.goto('/review')
  await page.waitForLoadState('networkidle')
  const approve = page.getByRole('button', {
    name: 'Approve & publish',
    exact: true,
  })
  const pending = await approve.count()
  expect(pending).toBeGreaterThan(0)
  await approve.first().click()
  await expect(approve).toHaveCount(pending - 1)
}
test('first-run owner setup, sign-out, and API protection', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/setup/)
  await page.getByLabel('Name', { exact: true }).fill('Coffee Owner')
  await page.getByLabel('Email', { exact: true }).fill(credentials.email)
  await page.getByLabel('Password', { exact: true }).fill(credentials.password)
  await page
    .getByLabel('Confirm password', { exact: true })
    .fill(credentials.password)
  await page.getByRole('button', { name: 'Create owner account' }).click()
  await expect(
    page.getByRole('heading', { name: 'Morning Cup', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
  await page.goto('/setup')
  await expect(page).toHaveURL(/\/login/)
  const denied = await page.request.post('/api/cms/v1/ops/list', {
    data: { collection: 'products', populate: false },
  })
  expect(denied.status()).toBe(401)
  const deniedList = await page.request.get('/api/cms/v1/ops/list', {
    params: { input: JSON.stringify({ collection: 'products' }) },
  })
  expect(deniedList.status()).toBe(401)
})

test('key-free onboarding exposes definitions and saves preferences', async ({
  page,
}) => {
  await login(page)
  await page.goto('/agent')
  await page
    .getByRole('button', { name: 'My coffee inventory and sales' })
    .click()
  await page.getByLabel('Shop name').fill('Morning Cup')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page
    .getByRole('button', { name: 'Include pastry and drink pairings' })
    .click()
  await page.getByText('Show me what you built', { exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Collections and fields' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Accept setup' }).click()
  await expect(page.getByText('Setup saved.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Setup saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Chat is not configured' }),
  ).toBeVisible()
})
test('admin CRUD and generic live collection viewer', async ({ page }) => {
  await login(page)
  await page.goto('/content?collection=suppliers')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: /^\+ New/ }).click()
  await page.getByPlaceholder(/title…$/).fill('Test Supplier')
  await page.getByRole('button', { name: 'Create & Edit →' }).click()
  await expect(page).toHaveURL(/\/edit\/suppliers\//)
  await page
    .getByRole('textbox', { name: /^Email/ })
    .fill('supplier@shop.example')
  await page.getByRole('checkbox', { name: /Published/ }).check()
  await page.getByTitle('Save (Ctrl/⌘+S)').click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  await page.goto('/c/suppliers')
  await expect(
    page.getByRole('cell', { name: 'Test Supplier', exact: true }),
  ).toBeVisible()
  await op(page, 'deleteDoc', { collection: 'suppliers', id: 'test-supplier' })
  await expect(
    page.getByRole('cell', { name: 'Test Supplier', exact: true }),
  ).toHaveCount(0)
  await page.goto('/c/inventory?view=low-stock')
  await expect(
    page.getByRole('cell', {
      name: 'House beans — October roast',
      exact: true,
    }),
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: 'Croissants', exact: true }),
  ).toHaveCount(0)
})
test('report anomaly, rejection, approval, and revisions', async ({ page }) => {
  await login(page)
  await page.goto('/agent')
  await page.getByRole('button', { name: 'Run trends report' }).click()
  await expect(page.getByText('Anomaly: +40%', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByText('Report submitted.')).toBeVisible()
  await page.goto('/review')
  await page.waitForLoadState('networkidle')
  await page
    .getByRole('button', { name: 'Reject', exact: true })
    .first()
    .click()
  await expect(
    page.getByRole('button', { name: 'Approve & publish' }),
  ).toHaveCount(0)
  await page.goto('/agent')
  await page.getByRole('button', { name: 'Run trends report' }).click()
  await page.getByRole('button', { name: 'Submit for review' }).click()
  await expect(page.getByText('Report submitted.')).toBeVisible()
  await page.goto('/review')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Approve & publish' }).first().click()
  await expect(
    page.getByRole('button', { name: 'Approve & publish' }),
  ).toHaveCount(0)
  await page.goto('/r/coffee-trends-2026-10-10')
  await expect(page.getByText('Anomaly: +40%', { exact: true })).toBeVisible()
  await page.screenshot({
    path: 'test-results/trends-report.png',
    fullPage: true,
  })
  const staged = await op(page, 'baseSubmitReport', {})
  await op(page, 'approveChange', { id: staged.pendingId })
  const report = await op(page, 'getDocument', {
    collection: 'reports',
    id: 'coffee-trends-2026-10-10',
  })
  expect(report.doc._revision).toBe(2)
})
test('invite activation and viewer restrictions', async ({
  page,
  browser,
}, testInfo) => {
  await login(page)
  const invited = await op(page, 'createDbUser', {
    email: 'viewer@shop.example',
    name: 'Shop Viewer',
    role: 'viewer',
  })
  const viewerContext = await browser.newContext(
    process.env.BASE_REVIEW_RUN
      ? {
          viewport: { width: 1440, height: 900 },
          recordVideo: {
            dir: testInfo.outputPath('viewer-recording'),
            size: { width: 1440, height: 900 },
            showActions: { duration: 750, cursor: 'pointer' },
          },
        }
      : {},
  )
  const viewer = await viewerContext.newPage()
  await viewer.goto('http://127.0.0.1:3035/accept-invite')
  await viewer.getByLabel('Invitation token').fill(invited.inviteToken)
  await viewer.getByLabel('Password', { exact: true }).fill('viewer-password')
  await viewer
    .getByLabel('Confirm password', { exact: true })
    .fill('viewer-password')
  await viewer.getByRole('button', { name: 'Set password and sign in' }).click()
  await expect(
    viewer.getByRole('heading', { name: 'Morning Cup', exact: true }),
  ).toBeVisible()
  await viewer.goto('http://127.0.0.1:3035/agent')
  await viewer.getByRole('button', { name: 'Run trends report' }).click()
  await expect(viewer.getByText('Anomaly: +40%', { exact: true })).toBeVisible()
  await expect(
    viewer.getByRole('button', { name: 'Submit for review' }),
  ).toBeDisabled()
  const forbidden = await viewer.request.post(
    '/api/cms/v1/ops/baseSubmitReport',
    { headers: { origin: 'http://127.0.0.1:3035' }, data: {} },
  )
  expect(forbidden.status()).toBe(403)
  await op(page, 'setDbUserDisabled', { id: invited.user.id, disabled: true })
  await viewer.goto('http://127.0.0.1:3035/')
  await expect(viewer).toHaveURL(/\/login/)
  const viewerVideo = viewer.video()
  await viewerContext.close()
  if (viewerVideo)
    await testInfo.attach('viewer session', {
      path: await viewerVideo.path(),
      contentType: 'video/webm',
    })
})

test('admin creates a dynamic collection and publishes a safe field addition', async ({
  page,
}) => {
  await login(page)
  await page.goto('/collections')
  await page
    .getByRole('button', { name: 'New collection', exact: true })
    .click()
  await page.getByLabel('Collection name', { exact: true }).fill('customers')
  await page.getByLabel('Collection label', { exact: true }).fill('Customers')
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const field = page.getByRole('group', { name: 'Field 2', exact: true })
  await field.getByLabel('Field name', { exact: true }).fill('loyalty')
  await field.getByLabel('Field label', { exact: true }).fill('Loyalty points')
  await field
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('number')
  await field.getByLabel('Default value (JSON)').fill('10')
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const temporary = page.getByRole('group', { name: 'Field 3', exact: true })
  await temporary
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('json')
  await temporary.getByLabel('Default value (JSON)').fill('{')
  await expect(
    page.getByRole('button', { name: 'Save draft & validate' }),
  ).toBeDisabled()
  await temporary.getByRole('button', { name: 'Remove draft field' }).click()
  await expect(
    page.getByRole('button', { name: 'Save draft & validate' }),
  ).toBeEnabled()

  await page.getByRole('button', { name: 'Save draft & validate' }).click()
  await expect(
    page.getByText('Validation passed.', { exact: false }),
  ).toBeVisible()
  // Drafts never expose a new runtime collection.
  const meta = await page.request.post('/api/cms/v1/ops/getDocEditorMeta', {
    data: { collection: 'customers', id: 'ada' },
    headers: { origin: 'http://127.0.0.1:3035' },
  })
  expect(meta.ok()).toBe(false)
  await page
    .getByRole('button', { name: 'Publish schema', exact: true })
    .click()
  await expect(
    page.getByRole('button', { name: 'Customers · v1', exact: true }),
  ).toBeVisible()
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: 'Customers', exact: true }),
  ).toBeVisible()
  await page.goto('/content?collection=customers')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: /^\+ New/ }).click()
  await page.getByPlaceholder(/title…$/).fill('Ada')
  await page.getByRole('button', { name: 'Create & Edit →' }).click()
  await page.getByRole('spinbutton', { name: /^Loyalty points/ }).fill('25')
  await page.getByRole('checkbox', { name: /Published/ }).check()
  await page.getByTitle('Save (Ctrl/⌘+S)').click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  await page.goto('/collections')
  await page
    .getByRole('button', { name: 'Customers · v1', exact: true })
    .click()
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const added = page.getByRole('group', { name: 'Field 3', exact: true })
  await added.getByLabel('Field name', { exact: true }).fill('notes')
  await added.getByLabel('Field label', { exact: true }).fill('Notes')
  await added.getByLabel('Default value (JSON)').fill('invalid-json')
  await expect(
    page.getByRole('button', { name: 'Save draft & validate' }),
  ).toBeDisabled()
  await added.getByLabel('Default value (JSON)').fill('"Welcome"')
  await page.getByRole('button', { name: 'Save draft & validate' }).click()
  await expect(
    page.getByText('1 records and 0 pending changes checked.'),
  ).toBeVisible()
  await page.screenshot({
    path: 'test-results/schema-preview.png',
    fullPage: true,
  })
  await page
    .getByRole('button', { name: 'Publish schema', exact: true })
    .click()
  await expect(
    page.getByRole('button', { name: 'Customers · v2', exact: true }),
  ).toBeVisible()
  await page.goto('/c/customers')
  await expect(
    page.getByRole('columnheader', { name: 'Notes', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: 'Welcome', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: '25', exact: true }),
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('cell', { name: 'Welcome', exact: true }),
  ).toBeVisible()
})

test('CMS recipe arrays and objects can be defined, edited, reordered and evolved through Base', async ({
  page,
}) => {
  await login(page)
  await page.goto('/collections')
  await page
    .getByRole('button', { name: 'New collection', exact: true })
    .click()
  await page.getByLabel('Collection name', { exact: true }).fill('recipes')
  await page.getByLabel('Collection label', { exact: true }).fill('Recipes')
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const instructions = page.getByRole('group', { name: 'Field 2', exact: true })
  await instructions
    .getByLabel('Field name', { exact: true })
    .fill('instructions')
  await instructions
    .getByLabel('Field label', { exact: true })
    .fill('Instructions')
  await instructions
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('markdown')
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const ingredients = page.getByRole('group', { name: 'Field 3', exact: true })
  await ingredients
    .getByLabel('Field name', { exact: true })
    .fill('ingredients')
  await ingredients
    .getByLabel('Field label', { exact: true })
    .fill('Ingredients')
  await ingredients
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('array')
  const ingredientFields = page.getByRole('region', {
    name: 'ingredients fields',
    exact: true,
  })
  await ingredientFields
    .getByRole('button', { name: 'Add nested field', exact: true })
    .click()
  const name = page.getByRole('group', {
    name: 'ingredients field 1',
    exact: true,
  })
  await name.getByLabel('Field name', { exact: true }).fill('name')
  await name.getByLabel('Field label', { exact: true }).fill('Ingredient')
  await name.getByRole('checkbox', { name: 'Required', exact: true }).check()
  await ingredientFields
    .getByRole('button', { name: 'Add nested field', exact: true })
    .click()
  const quantity = page.getByRole('group', {
    name: 'ingredients field 2',
    exact: true,
  })
  await quantity.getByLabel('Field name', { exact: true }).fill('quantity')
  await quantity.getByLabel('Field label', { exact: true }).fill('Quantity')
  await quantity
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('number')
  await quantity.getByLabel('Default value (JSON)').fill('0')
  await ingredientFields
    .getByRole('button', { name: 'Add nested field', exact: true })
    .click()
  const unit = page.getByRole('group', {
    name: 'ingredients field 3',
    exact: true,
  })
  await unit.getByLabel('Field name', { exact: true }).fill('unit')
  await unit.getByLabel('Field label', { exact: true }).fill('Unit')
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  const preparation = page.getByRole('group', { name: 'Field 4', exact: true })
  await preparation
    .getByLabel('Field name', { exact: true })
    .fill('preparation')
  await preparation
    .getByLabel('Field label', { exact: true })
    .fill('Preparation')
  await preparation
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('group')
  await page
    .getByRole('region', { name: 'preparation fields', exact: true })
    .getByRole('button', { name: 'Add nested field', exact: true })
    .click()
  const minutes = page.getByRole('group', {
    name: 'preparation field 1',
    exact: true,
  })
  await minutes.getByLabel('Field name', { exact: true }).fill('minutes')
  await minutes.getByLabel('Field label', { exact: true }).fill('Minutes')
  await minutes
    .getByRole('combobox', { name: 'Field type', exact: true })
    .selectOption('number')
  await page.getByRole('button', { name: 'Save draft & validate' }).click()
  await expect(
    page.getByText('Validation passed.', { exact: false }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Publish schema', exact: true })
    .click()
  await expect(
    page.getByRole('button', { name: 'Recipes · v1', exact: true }),
  ).toBeVisible()
  await page.goto('/content?collection=recipes')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: /^\+ New/ }).click()
  await page.getByPlaceholder(/title…$/).fill('Cake')
  await page.getByRole('button', { name: 'Create & Edit →' }).click()
  await page
    .getByRole('textbox', { name: 'Instructions', exact: true })
    .fill('## Bake\nMix ingredients and bake.')
  await page
    .getByRole('button', { name: '+ Add ingredients', exact: true })
    .click()
  await page
    .getByRole('textbox', { name: /^Ingredient/ })
    .nth(0)
    .fill('Flour')
  await page
    .getByRole('spinbutton', { name: /^Quantity/ })
    .nth(0)
    .fill('250')
  await page.getByRole('textbox', { name: /^Unit/ }).nth(0).fill('g')
  await page
    .getByRole('button', { name: '+ Add ingredients', exact: true })
    .click()
  await page
    .getByRole('textbox', { name: /^Ingredient/ })
    .nth(1)
    .fill('Eggs')
  await page
    .getByRole('spinbutton', { name: /^Quantity/ })
    .nth(1)
    .fill('2')
  await page.getByRole('textbox', { name: /^Unit/ }).nth(1).fill('each')
  await page
    .getByRole('button', { name: 'Move item 2 up', exact: true })
    .click()
  await page.getByRole('spinbutton', { name: /^Minutes/ }).fill('45')
  await page.getByRole('checkbox', { name: /Published/ }).check()
  await page.getByTitle('Save (Ctrl/⌘+S)').click()
  await expect(page.getByText(/(Saved|Published) ✓/).first()).toBeVisible()
  const record = await op(page, 'getDocument', {
    collection: 'recipes',
    id: 'cake',
  })
  expect(record.doc.ingredients).toEqual([
    { name: 'Eggs', quantity: 2, unit: 'each' },
    { name: 'Flour', quantity: 250, unit: 'g' },
  ])
  expect(record.doc.preparation).toEqual({ minutes: 45 })
  await page.goto('/collections')
  await page.getByRole('button', { name: 'Recipes · v1', exact: true }).click()
  await page
    .getByRole('region', { name: 'ingredients fields', exact: true })
    .getByRole('button', { name: 'Add nested field', exact: true })
    .click()
  const notes = page.getByRole('group', {
    name: 'ingredients field 4',
    exact: true,
  })
  await notes.getByLabel('Field name', { exact: true }).fill('notes')
  await notes.getByLabel('Field label', { exact: true }).fill('Notes')
  await notes.getByLabel('Default value (JSON)').fill('""')
  await page.getByRole('button', { name: 'Save draft & validate' }).click()
  await expect(
    page.getByText('Add ingredients.notes (text)', { exact: true }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Publish schema', exact: true })
    .click()
  await expect(
    page.getByRole('button', { name: 'Recipes · v2', exact: true }),
  ).toBeVisible()
  const migrated = await op(page, 'getDocument', {
    collection: 'recipes',
    id: 'cake',
  })
  expect(migrated.doc.ingredients).toEqual(
    record.doc.ingredients.map((i: Record<string, unknown>) => ({
      ...i,
      notes: '',
    })),
  )
  expect(migrated.doc._revision).toBe(record.doc._revision)
  await page.goto('/edit/recipes/cake')
  await expect(page.getByRole('textbox', { name: /^Notes/ })).toHaveCount(2)
  await page.screenshot({
    path: 'test-results/recipe-editor.png',
    caret: 'initial',
    fullPage: true,
  })
})

test('persistent recipe page: preview, review, filtering, details, and saved code', async ({
  page,
}) => {
  await login(page)
  await page.goto('/interfaces')
  await page.getByRole('button', { name: 'New page', exact: true }).click()
  await page.getByLabel('Title', { exact: true }).fill('Recipe book')
  await page.getByLabel('URL name', { exact: true }).fill('recipe-book')
  await page.getByLabel('Start from collection').selectOption('recipes')
  await page.getByRole('button', { name: 'Use collection template' }).click()
  await page.getByRole('button', { name: 'Preview interface' }).click()
  const preview = page.getByRole('region', { name: 'Interface preview' })
  await expect(
    preview.getByRole('cell', { name: 'Cake', exact: true }),
  ).toBeVisible()
  await preview.getByRole('button', { name: 'View Cake', exact: true }).click()
  await expect(
    preview.getByRole('heading', { name: 'Bake', exact: true }),
  ).toBeVisible()
  await expect(
    preview.getByRole('cell', { name: 'Flour', exact: true }),
  ).toBeVisible()
  await expect(
    preview.getByRole('cell', { name: '250', exact: true }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await expect(
    page.getByText('Submitted for review. Approve in Review to publish.'),
  ).toBeVisible()
  const pending = await op(page, 'getInterfaceEditor', { id: 'recipe-book' })
  expect(pending.revision).toBe(0)
  expect(pending.pendingVersion).toBe(1)
  const before = await page.request.post('/api/cms/v1/ops/readInterface', {
    headers: { origin: 'http://127.0.0.1:3035' },
    data: { id: 'recipe-book', kind: 'page' },
  })
  expect(before.ok()).toBe(false)
  await approveFirstChange(page)
  await page.goto('/p/recipe-book')
  await expect(
    page.getByRole('heading', { name: 'Recipe book', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'View Cake', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Bake', exact: true }),
  ).toBeVisible()
  await page
    .getByLabel('Search records', { exact: true })
    .fill('nothing-matches')
  await expect(page.getByText('No matching records.')).toBeVisible()
  await page.getByLabel('Search records', { exact: true }).fill('Cake')
  await expect(
    page.getByRole('cell', { name: 'Cake', exact: true }),
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('cell', { name: 'Cake', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'View Cake', exact: true }).click()
  await expect(
    page.getByRole('cell', { name: 'Flour', exact: true }),
  ).toBeVisible()
  await page.screenshot({
    path: 'test-results/recipe-interface.png',
    caret: 'initial',
    fullPage: true,
  })
})

test('saved report snapshots stay fixed while live pages refresh; revisions require approval', async ({
  page,
}) => {
  await login(page)
  await page.goto('/interfaces')
  await page.getByRole('button', { name: 'New report', exact: true }).click()
  await page.getByLabel('Title', { exact: true }).fill('Recipe count')
  await page.getByLabel('URL name', { exact: true }).fill('recipe-count')
  await page.getByLabel('Report data').selectOption('snapshot')
  await page
    .getByText('Interface definition and saved code', { exact: true })
    .click()
  const definition = {
    version: 1,
    nodes: [
      {
        id: 'count',
        type: 'metric',
        props: { label: 'Saved recipe total' },
        dataSource:
          'const data = await cms_query({collection:"recipes",limit:1}); return {value:data.total};',
      },
    ],
    rootIds: ['count'],
  }
  await page.getByLabel('Definition JSON').fill(JSON.stringify(definition))
  await page
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await expect(
    page.getByText('Submitted for review. Approve in Review to publish.'),
  ).toBeVisible()
  await approveFirstChange(page)
  const initial = await op(page, 'readInterface', {
    id: 'recipe-count',
    kind: 'report',
  })
  expect(initial.result.nodes[0].props.value).toBe(1)
  await op(page, 'save', {
    collection: 'recipes',
    id: 'soup',
    doc: { title: 'Soup', instructions: '## Simmer\nCook slowly.' },
    create: true,
  })
  const after = await op(page, 'readInterface', {
    id: 'recipe-count',
    kind: 'report',
  })
  expect(after.result.nodes[0].props.value).toBe(1)
  await page.goto('/p/recipe-book')
  await expect(
    page.getByRole('cell', { name: 'Soup', exact: true }),
  ).toBeVisible()
  await page.goto('/r/recipe-count')
  await expect(page.getByText(/Saved snapshot/)).toBeVisible()
  await expect(
    page.getByText('Saved recipe total', { exact: true }),
  ).toBeVisible()
  await page.goto('/interfaces')
  await page
    .getByRole('button', { name: 'Edit Recipe count', exact: true })
    .click()
  await page.getByLabel('Title', { exact: true }).fill('Updated recipe count')
  await page
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await expect(
    page.getByText('Submitted for review. Approve in Review to publish.'),
  ).toBeVisible()
  expect(
    (await op(page, 'readInterface', { id: 'recipe-count', kind: 'report' }))
      .title,
  ).toBe('Recipe count')
  await approveFirstChange(page)
  const updated = await op(page, 'readInterface', {
    id: 'recipe-count',
    kind: 'report',
  })
  expect(updated.title).toBe('Updated recipe count')
  expect(updated.revision).toBe(2)
  expect(updated.result.nodes[0].props.value).toBe(2)
})

test('interface viewers can use authorized pages but cannot design or bypass source scopes', async ({
  page,
}) => {
  await login(page)
  const viewer = await op(page, 'createDbUser', {
    email: 'interface-viewer@shop.example',
    role: 'viewer',
    password: 'interface-viewer-password',
  })
  await op(page, 'setUserRole', {
    userId: viewer.user.id,
    role: 'viewer',
    collections: ['interfaces', 'recipes'],
  })
  await page.request.post('/api/base-auth/login', {
    headers: { origin: 'http://127.0.0.1:3035' },
    data: {
      email: 'interface-viewer@shop.example',
      password: 'interface-viewer-password',
    },
  })
  await page.goto('/interfaces')
  await expect(
    page.getByRole('link', { name: 'Open Recipe book', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'New page', exact: true }),
  ).toHaveCount(0)
  await page.goto('/p/recipe-book')
  await expect(
    page.getByRole('cell', { name: 'Cake', exact: true }),
  ).toBeVisible()
  await page.request.post('/api/base-auth/login', {
    headers: { origin: 'http://127.0.0.1:3035' },
    data: credentials,
  })
  await op(page, 'setUserRole', {
    userId: viewer.user.id,
    role: 'viewer',
    collections: ['interfaces'],
  })
  await page.request.post('/api/base-auth/login', {
    headers: { origin: 'http://127.0.0.1:3035' },
    data: {
      email: 'interface-viewer@shop.example',
      password: 'interface-viewer-password',
    },
  })
  await page.goto('/p/recipe-book')
  await expect(page.getByRole('alert')).toContainText(/cannot read recipes/i)
  await expect(
    page.getByRole('cell', { name: 'Cake', exact: true }),
  ).toHaveCount(0)
  await page.goto('/r/recipe-count')
  await expect(page.getByRole('alert')).toContainText(/cannot read recipes/i)
})

test('collection events refresh affected interface components without waiting for fallback polling', async ({
  page,
}) => {
  await login(page)
  await page.goto('/p/recipe-book')
  await expect(
    page.getByText('Live data · connected to updates', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Refresh data', exact: true }),
  ).toBeEnabled()
  const refreshes: string[] = []
  page.on('request', (request) => {
    const body = request.postData()
    if (body?.includes('"componentIds"')) refreshes.push(body)
  })
  await op(page, 'save', {
    collection: 'recipes',
    id: 'pasta',
    doc: { title: 'Pasta', instructions: '## Boil\nCook pasta.' },
    create: true,
  })
  await expect(
    page.getByRole('cell', { name: 'Pasta', exact: true }),
  ).toBeVisible({ timeout: 5000 })
  await op(page, 'deleteDoc', { collection: 'recipes', id: 'pasta' })
  await expect(
    page.getByRole('cell', { name: 'Pasta', exact: true }),
  ).toHaveCount(0, { timeout: 5000 })
  expect(refreshes.length).toBeGreaterThan(0)
})

test('admins enable a reviewed snapshot schedule, pause/resume it, and run the approved snapshot', async ({
  page,
  context,
}) => {
  await login(page)
  await page.goto('/interfaces')
  await page.getByRole('button', { name: 'New report', exact: true }).click()
  await page.getByLabel('Title', { exact: true }).fill('Scheduled recipe total')
  await page
    .getByLabel('URL name', { exact: true })
    .fill('scheduled-recipe-total')
  await page.getByLabel('Report data').selectOption('snapshot')
  await page.getByLabel('Schedule snapshot refreshes').check()
  await page.getByLabel('Schedule frequency').selectOption('0 9 * * MON')
  await page
    .getByText('Interface definition and saved code', { exact: true })
    .click()
  await page.getByLabel('Definition JSON').fill(
    JSON.stringify({
      version: 1,
      rootIds: ['count'],
      nodes: [
        {
          id: 'count',
          type: 'metric',
          props: { label: 'Scheduled recipe count' },
          dataSource:
            'const data = await cms_query({collection:"recipes"}); return {value:data.total};',
        },
      ],
    }),
  )
  await page
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click()
  await expect(
    page.getByText('Submitted for review. Approve in Review to publish.'),
  ).toBeVisible()
  await approveFirstChange(page)
  await page.goto('/interfaces')
  await page
    .getByRole('button', { name: 'Edit Scheduled recipe total', exact: true })
    .click()
  await expect(page.getByText(/Next run:/)).toBeVisible()
  await page
    .getByRole('button', { name: 'Pause schedule', exact: true })
    .click()
  await expect(page.getByText('Schedule paused', { exact: true })).toBeVisible()
  expect(
    (
      await op(page, 'getInterfaceScheduleStatus', {
        id: 'scheduled-recipe-total',
      })
    ).status.paused,
  ).toBe(true)
  await page
    .getByRole('button', { name: 'Resume schedule', exact: true })
    .click()
  await expect(page.getByText(/Next run:/)).toBeVisible()
  const report = await context.newPage()
  await report.goto('/r/scheduled-recipe-total')
  await expect(
    report.getByText('Scheduled recipe count', { exact: true }),
  ).toBeVisible()
  await expect(report.locator('.cms-interface-metric')).toHaveText('2')
  await op(page, 'save', {
    collection: 'recipes',
    id: 'toast',
    doc: { title: 'Toast' },
    create: true,
  })
  await expect(report.locator('.cms-interface-metric')).toHaveText('2')
  await page
    .getByRole('button', { name: 'Run approved snapshot now', exact: true })
    .click()
  await expect(
    page.getByText('Approved snapshot refreshed.', { exact: true }),
  ).toBeVisible()
  await expect(report.locator('.cms-interface-metric')).toHaveText('3', {
    timeout: 5000,
  })
  expect(
    (
      await op(page, 'readInterface', {
        id: 'scheduled-recipe-total',
        kind: 'report',
      })
    ).revision,
  ).toBe(2)
  await report.close()
})
