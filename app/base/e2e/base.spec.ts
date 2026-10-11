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
  const denied = await page.request.post(
    '/api/cms/v1/ops/listPublishedDocuments',
    { data: { collection: 'products' } },
  )
  expect(denied.status()).toBe(401)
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
  await page.getByRole('button', { name: 'General agent', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'General agent is not configured' }),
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
test('invite activation and viewer restrictions', async ({ page, browser }) => {
  await login(page)
  const invited = await op(page, 'createDbUser', {
    email: 'viewer@shop.example',
    name: 'Shop Viewer',
    role: 'viewer',
  })
  const viewerContext = await browser.newContext()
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
  await viewerContext.close()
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
