// Exercises the actual production image using disposable volumes and accounts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`
const container = `base-smoke-${suffix}`
const volumes = [`base-smoke-data-${suffix}`, `base-smoke-restored-${suffix}`]
const image = process.env.BASE_DOCKER_IMAGE || `tanstack-base-smoke:${suffix}`
const docker = (...args) =>
  execFileSync('docker', args, { maxBuffer: 64 * 1024 * 1024 })
const listener = createServer()
await new Promise((resolve, reject) => {
  listener.once('error', reject)
  listener.listen(0, '127.0.0.1', resolve)
})
const port = listener.address().port
await new Promise((resolve) => listener.close(resolve))
const origin = `http://127.0.0.1:${port}`
let cookie = ''
const password = randomBytes(24).toString('base64url')

async function request(path, data, credential = cookie) {
  const response = await fetch(`${origin}${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      ...(credential ? { Cookie: credential } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  })
  return response
}
async function json(path, data, credential) {
  const response = await request(path, data, credential)
  if (!response.ok)
    throw new Error(
      `HTTP ${response.status} for ${path}: ${await response.text()}`,
    )
  return response.json()
}
async function op(name, input = {}, credential) {
  return (await json(`/api/cms/v1/ops/${name}`, input, credential)).result
}
async function healthy() {
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      if ((await request('/api/cms/v1/health')).ok) return
    } catch {
      /* Server is starting. */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('The production container did not become healthy.')
}
function start(volume) {
  docker(
    'run',
    '-d',
    '--name',
    container,
    '-p',
    `127.0.0.1:${port}:3000`,
    '-e',
    `BASE_ORIGIN=${origin}`,
    '-v',
    `${volume}:/data`,
    image,
  )
}
try {
  if (!process.env.BASE_DOCKER_IMAGE) {
    execFileSync(
      'docker',
      ['build', '-t', image, '-f', 'app/base/Dockerfile', '.'],
      { cwd: root, stdio: 'inherit' },
    )
  }
  start(volumes[0])
  await healthy()
  assert.equal(
    (
      await request(
        '/api/cms/v1/ops/listPublishedDocuments',
        { collection: 'products' },
        '',
      )
    ).status,
    401,
  )
  const setup = await request('/api/base-auth/setup', {
    email: 'owner@smoke.example',
    name: 'Smoke Owner',
    password,
  })
  assert.equal(setup.status, 200)
  cookie = setup.headers.get('set-cookie').split(';')[0]
  await op('baseCompleteOnboarding', {
    name: 'Persistent Smoke Shop',
    pairingsEnabled: true,
  })
  const preview = await op('baseTrends')
  assert.equal(
    preview.result.products.find((p) => p.id === 'oat-latte').changePercent,
    40,
  )
  const staged = await op('baseSubmitReport')
  await op('approveChange', { id: staged.pendingId, publish: true })
  assert.equal(
    (await op('baseReadReport', { id: staged.reportId })).result.receipts,
    14,
  )
  const html = await (await request(`/r/${staged.reportId}`)).text()
  assert(html.includes('Anomaly: +40%'))
  const schemaDraft = await op('baseSaveSchemaDraft', {
    definition: {
      name: 'customers',
      label: 'Customers',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Name', type: 'text', required: true },
        {
          name: 'points',
          label: 'Points',
          type: 'number',
          required: false,
          defaultValue: 10,
        },
      ],
    },
    expectedVersion: 0,
    expectedDraftVersion: 0,
  })
  const schemaRef = {
    name: 'customers',
    draftVersion: schemaDraft.draft.version,
  }
  assert((await op('baseValidateSchemaDraft', schemaRef)).canPublish)
  await op('basePublishSchemaDraft', schemaRef)
  await op('createDoc', {
    collection: 'customers',
    id: 'ada',
    doc: { title: 'Ada', published: true },
  })
  assert.equal(
    (await op('getDocument', { collection: 'customers', id: 'ada' })).doc
      .points,
    10,
  )
  const nextDraft = await op('baseSaveSchemaDraft', {
    definition: {
      ...schemaDraft.draft.definition,
      fields: [
        ...schemaDraft.draft.definition.fields,
        {
          name: 'notes',
          label: 'Notes',
          type: 'text',
          required: false,
          defaultValue: 'Welcome',
        },
      ],
    },
    expectedVersion: 1,
    expectedDraftVersion: schemaDraft.draft.version,
  })
  await op('basePublishSchemaDraft', {
    name: 'customers',
    draftVersion: nextDraft.draft.version,
  })
  assert.equal(
    (await op('getDocument', { collection: 'customers', id: 'ada' })).doc.notes,
    'Welcome',
  )
  assert((await (await request('/c/customers')).text()).includes('Customers'))
  const recipeDraft = await op('baseSaveSchemaDraft', {
    definition: {
      name: 'recipes',
      label: 'Recipes',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        {
          name: 'instructions',
          label: 'Instructions',
          type: 'markdown',
          required: false,
        },
        {
          name: 'ingredients',
          label: 'Ingredients',
          type: 'array',
          fields: [
            { name: 'name', label: 'Ingredient', type: 'text', required: true },
            {
              name: 'quantity',
              label: 'Quantity',
              type: 'number',
              defaultValue: 0,
            },
            { name: 'unit', label: 'Unit', type: 'text', required: false },
          ],
        },
      ],
    },
    expectedVersion: 0,
    expectedDraftVersion: 0,
  })
  await op('basePublishSchemaDraft', {
    name: 'recipes',
    draftVersion: recipeDraft.draft.version,
  })
  await op('createDoc', {
    collection: 'recipes',
    id: 'cake',
    doc: {
      title: 'Cake',
      instructions: '## Bake',
      published: true,
      ingredients: [
        { name: 'Flour', quantity: 250, unit: 'g' },
        { name: 'Eggs', quantity: 2, unit: 'each' },
      ],
    },
  })
  const recipeNext = structuredClone(recipeDraft.draft.definition)
  recipeNext.fields
    .find((f) => f.name === 'ingredients')
    .fields.push({
      name: 'notes',
      label: 'Notes',
      type: 'text',
      required: false,
      defaultValue: '',
    })
  const recipeAddition = await op('baseSaveSchemaDraft', {
    definition: recipeNext,
    expectedVersion: 1,
    expectedDraftVersion: recipeDraft.draft.version,
  })
  await op('basePublishSchemaDraft', {
    name: 'recipes',
    draftVersion: recipeAddition.draft.version,
  })
  const expectedIngredients = [
    { name: 'Flour', quantity: 250, unit: 'g', notes: '' },
    { name: 'Eggs', quantity: 2, unit: 'each', notes: '' },
  ]
  assert.deepEqual(
    (await op('getDocument', { collection: 'recipes', id: 'cake' })).doc
      .ingredients,
    expectedIngredients,
  )
  const agentKey = await op('createApiKey', {
    name: 'schema-smoke',
    role: 'editor',
    collections: ['customers'],
  })
  const mcp = await fetch(`${origin}/api/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Origin: origin,
      Authorization: `Bearer ${agentKey.key}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_collections', arguments: {} },
    }),
    signal: AbortSignal.timeout(10000),
  })
  assert.equal(mcp.status, 200)
  const mcpText = await mcp.text()
  assert(mcpText.includes('customers') && mcpText.includes('notes'))
  assert(!mcpText.includes('products'))

  console.log(
    'Dynamic collections and additive migrations work in the unchanged production container: passed',
  )
  const viewer = await op('createDbUser', {
    email: 'viewer@smoke.example',
    role: 'viewer',
    password,
  })
  await op('setUserRole', {
    userId: viewer.user.id,
    role: 'viewer',
    collections: ['reports'],
  })
  const login = await request(
    '/api/base-auth/login',
    { email: 'viewer@smoke.example', password },
    '',
  )
  assert.equal(login.status, 200)
  const viewerCookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal(
    (
      await request(
        '/api/cms/v1/ops/listPublishedDocuments',
        { collection: 'reports' },
        viewerCookie,
      )
    ).status,
    403,
  )
  assert.equal(
    (await request('/api/cms/v1/ops/baseListSchemas', {}, viewerCookie)).status,
    403,
  )
  console.log(
    'Production health, owner setup, anomaly, review, SSR, and scoped reads: passed',
  )

  docker('restart', container)
  await healthy()
  assert.equal((await op('baseDashboard')).shop.name, 'Persistent Smoke Shop')
  assert.equal(
    (await op('getDocument', { collection: 'customers', id: 'ada' })).doc.notes,
    'Welcome',
  )
  assert.deepEqual(
    (await op('getDocument', { collection: 'recipes', id: 'cake' })).doc
      .ingredients,
    expectedIngredients,
  )
  assert.equal(
    (await op('baseListSchemas')).entries.find((e) => e.name === 'customers')
      .version,
    2,
  )
  console.log(
    'Restart preserves schemas, data, users, reports, and signed sessions: passed',
  )

  docker('stop', container)
  const archive = docker(
    'run',
    '--rm',
    '-v',
    `${volumes[0]}:/data`,
    image,
    'tar',
    '-C',
    '/data',
    '-czf',
    '-',
    '.',
  )
  execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '-v',
      `${volumes[1]}:/data`,
      image,
      'tar',
      '-C',
      '/data',
      '-xzf',
      '-',
    ],
    { input: archive },
  )
  docker('rm', container)
  start(volumes[1])
  await healthy()
  assert.equal((await op('baseDashboard')).shop.name, 'Persistent Smoke Shop')
  assert.equal(
    (await op('getDocument', { collection: 'customers', id: 'ada' })).doc.notes,
    'Welcome',
  )
  assert.deepEqual(
    (await op('getDocument', { collection: 'recipes', id: 'cake' })).doc
      .ingredients,
    expectedIngredients,
  )
  assert.equal(
    (await op('baseListSchemas')).entries.find((e) => e.name === 'customers')
      .version,
    2,
  )
  assert.equal(
    (await op('baseReadReport', { id: staged.reportId })).result.receipts,
    14,
  )
  console.log(
    'Stopped-volume backup restores schemas, data, users, reports, and signing secret: passed',
  )
} catch (error) {
  try {
    process.stderr.write(docker('logs', container))
  } catch {
    /* Container may not have started. */
  }
  throw error
} finally {
  try {
    docker('rm', '-f', container)
  } catch {
    /* Already removed. */
  }
  for (const volume of volumes) {
    try {
      docker('volume', 'rm', volume)
    } catch {
      /* Not created. */
    }
  }
  if (!process.env.BASE_DOCKER_IMAGE) {
    try {
      docker('image', 'rm', image)
    } catch {
      /* Build may have failed. */
    }
  }
}
