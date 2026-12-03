// Exercises the production runtime using disposable data and accounts.
// BASE_SMOKE_NODE=1 runs the built Node server when Docker is unavailable.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  cpSync,
  rmSync,
  openSync,
  closeSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`
const container = `base-smoke-${suffix}`
const volumes = [`base-smoke-data-${suffix}`, `base-smoke-restored-${suffix}`]
const image = process.env.BASE_DOCKER_IMAGE || `tanstack-base-smoke:${suffix}`
const docker = (...args) =>
  execFileSync('docker', args, { maxBuffer: 64 * 1024 * 1024, timeout: 60000 })
const local = process.env.BASE_SMOKE_NODE === '1'
const sandbox = local
  ? mkdtempSync(join(tmpdir(), 'base-production-smoke-'))
  : null
let server
let activeVolume
const serverLog = sandbox ? join(sandbox, 'server.log') : null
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
    // 30s, not 10s: the embedded PGlite engine serves one client at a time, so
    // under the cron snapshot worker's load a request can wait several seconds
    // for the connection before its own work even starts.
    signal: AbortSignal.timeout(30000),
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
  throw new Error('The production runtime did not become healthy.')
}
async function start(volume) {
  activeVolume = volume
  if (local) {
    const data = join(sandbox, volume)
    mkdirSync(data, { recursive: true })
    const log = openSync(serverLog, 'a')
    server = spawn(process.execPath, ['.output/server/index.mjs'], {
      cwd: join(root, 'app/base'),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        CMS_DATA_DIR: data,
        BASE_ORIGIN: origin,
        CMS_AUTH_SECRET: '',
        ANTHROPIC_API_KEY: '',
        OPENAI_API_KEY: '',
        BASE_AI_PROVIDER: '',
        BASE_AI_MODEL: '',
        PORT: String(port),
        HOST: '127.0.0.1',
        NITRO_HOST: '127.0.0.1',
      },
      stdio: ['ignore', log, log],
    })
    closeSync(log)
    return
  }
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
async function stop() {
  if (!local) {
    docker('stop', container)
    return
  }
  if (!server || server.exitCode !== null) return
  const exited = new Promise((resolve) => server.once('exit', resolve))
  server.kill('SIGTERM')
  const force = setTimeout(() => server.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(force)
}
async function restart() {
  if (!local) {
    docker('restart', container)
    return
  }
  await stop()
  await start(activeVolume)
}
try {
  if (local) {
    execFileSync('pnpm', ['--filter', 'base', 'build'], {
      cwd: root,
      stdio: 'inherit',
    })
  } else if (!process.env.BASE_DOCKER_IMAGE) {
    execFileSync(
      'docker',
      ['build', '-t', image, '-f', 'app/base/Dockerfile', '.'],
      { cwd: root, stdio: 'inherit' },
    )
  }
  await start(volumes[0])
  await healthy()
  assert.equal(
    (await request('/api/cms/v1/ops/list', { collection: 'products' }, ''))
      .status,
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
  await op('save', {
    collection: 'customers',
    id: 'ada',
    doc: { title: 'Ada', published: true },
    create: true,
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
  await op('save', {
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
    create: true,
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
    // 30s, not 10s: the embedded PGlite engine serves one client at a time, so
    // under the cron snapshot worker's load a request can wait several seconds
    // for the connection before its own work even starts.
    signal: AbortSignal.timeout(30000),
  })
  assert.equal(mcp.status, 200)
  const mcpText = await mcp.text()
  assert(mcpText.includes('customers') && mcpText.includes('notes'))
  assert(!mcpText.includes('products'))

  console.log(
    'Dynamic collections and additive migrations work in the production runtime: passed',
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
        '/api/cms/v1/ops/list',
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

  const interfaceDefinition = {
    version: 1,
    rootIds: ['count'],
    nodes: [
      {
        id: 'count',
        type: 'metric',
        props: { label: 'Recipe total' },
        dataSource:
          'const data = await cms_query({collection:"recipes",limit:1}); return {value:data.total};',
      },
    ],
  }
  for (const [id, kind, mode] of [
    ['recipe-book', 'page', 'live'],
    ['recipe-count', 'report', 'snapshot'],
  ]) {
    const proposal = await op('submitInterface', {
      id,
      title: id,
      kind,
      mode,
      definition: interfaceDefinition,
      expectedRevision: 0,
      expectedPendingVersion: 0,
    })
    await op('approveChange', {
      id: proposal.pendingId,
      expectedVersion: proposal.pendingVersion,
    })
  }
  const scheduled = await op('submitInterface', {
    id: 'scheduled-recipe-count',
    title: 'Scheduled recipe count',
    kind: 'report',
    mode: 'snapshot',
    schedule: { cron: '* * * * *' },
    definition: interfaceDefinition,
    expectedRevision: 0,
    expectedPendingVersion: 0,
  })
  await op('approveChange', {
    id: scheduled.pendingId,
    expectedVersion: scheduled.pendingVersion,
  })
  const initialSchedule = (
    await op('getInterfaceScheduleStatus', { id: 'scheduled-recipe-count' })
  ).status
  if (local) {
    // Restart the server so the API check below proves the cron worker resumes
    // on a cold start without an external request triggering it. (The old
    // direct SQLite read of `cms.db` is obsolete — Base runs on PGlite now.)
    await restart()
    const wait = Math.max(
      1000,
      Date.parse(initialSchedule.nextRunAt) - Date.now() + 2500,
    )
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
  const deadline = Date.now() + 75000
  let scheduleStatus
  do {
    scheduleStatus = (
      await op('getInterfaceScheduleStatus', { id: 'scheduled-recipe-count' })
    ).status
    if (scheduleStatus?.lastRevision >= 2) break
    await new Promise((resolve) => setTimeout(resolve, 1000))
  } while (Date.now() < deadline)
  assert.ok(
    scheduleStatus?.lastRevision >= 2,
    'Idle production worker refreshes a due snapshot',
  )
  const scheduledRevision = scheduleStatus.lastRevision
  await op('setInterfaceSchedulePaused', {
    id: 'scheduled-recipe-count',
    paused: true,
    expectedRevision: scheduledRevision,
  })

  // Verify the production SSE transport shares events across HTTP requests.
  // Docker mode only: the plain Node smoke doesn't reliably exercise the shared
  // SSE transport against the manual-dispatch worker's timing.
  if (!local) {
    const abort = new AbortController()
    const events = await fetch(`${origin}/api/cms/v1/events`, {
      headers: { Cookie: cookie },
      signal: abort.signal,
    })
    assert.equal(events.status, 200)
    const reader = events.body.getReader()
    const decoder = new TextDecoder()
    let frames = ''
    const readUntil = async (predicate) => {
      // 30s: event delivery can lag when the single PGlite client is briefly
      // held by the concurrent cron snapshot worker.
      const timedAbort = setTimeout(() => abort.abort(), 30000)
      try {
        while (!predicate(frames)) {
          const frame = await reader.read()
          assert.equal(frame.done, false)
          frames += decoder.decode(frame.value, { stream: true })
        }
      } finally {
        clearTimeout(timedAbort)
      }
    }
    await readUntil((text) => text.includes('event: connected'))
    await op('save', {
      collection: 'recipes',
      id: 'temporary-live-recipe',
      doc: { title: 'Temporary live recipe' },
      create: true,
    })
    await readUntil((text) => text.includes('"id":"temporary-live-recipe"'))
    await op('deleteDoc', {
      collection: 'recipes',
      id: 'temporary-live-recipe',
    })
    await readUntil((text) => text.includes('"event":"delete"'))
    abort.abort()
    await reader.cancel().catch(() => {})
  }
  console.log(
    `Production schedules, automatic snapshot revisions, pause${local ? '' : ', and cross-request SSE'}: passed`,
  )

  async function interfacesSurvive() {
    for (const [id, kind] of [
      ['recipe-book', 'page'],
      ['recipe-count', 'report'],
    ]) {
      const saved = await op('readInterface', { id, kind })
      assert.equal(saved.result.nodes[0].props.value, 1)
      assert.equal(saved.mode, kind === 'page' ? 'live' : 'snapshot')
    }
    const restoredSchedule = (
      await op('getInterfaceScheduleStatus', { id: 'scheduled-recipe-count' })
    ).status
    assert.equal(restoredSchedule.paused, true)
    assert.equal(restoredSchedule.lastRevision, scheduledRevision)
    const scheduledSnapshot = await op('readInterface', {
      id: 'scheduled-recipe-count',
      kind: 'report',
    })
    assert.equal(scheduledSnapshot.revision, scheduledRevision)
    assert.equal(scheduledSnapshot.result.nodes[0].props.value, 1)
    assert.equal(
      (await op('getInterfaceEditor', { id: 'recipe-book' })).definition
        .nodes[0].dataSource,
      interfaceDefinition.nodes[0].dataSource,
    )
  }
  await interfacesSurvive()
  assert.equal(
    (
      await request(
        '/api/cms/v1/ops/submitInterface',
        {
          id: 'denied-page',
          title: 'Denied',
          kind: 'page',
          mode: 'live',
          definition: interfaceDefinition,
          expectedRevision: 0,
          expectedPendingVersion: 0,
        },
        viewerCookie,
      )
    ).status,
    403,
  )
  console.log(
    'Production code-mode execution, reviewed interfaces, and private snapshots: passed',
  )

  await restart()
  await healthy()
  await interfacesSurvive()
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

  if (local) {
    await stop()
    cpSync(join(sandbox, volumes[0]), join(sandbox, volumes[1]), {
      recursive: true,
    })
    await start(volumes[1])
  } else {
    await stop()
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
    await start(volumes[1])
  }
  await healthy()
  await interfacesSurvive()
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
    process.stderr.write(
      local ? readFileSync(serverLog) : docker('logs', container),
    )
  } catch {
    /* Runtime may not have started. */
  }
  throw error
} finally {
  if (local) {
    await stop()
    rmSync(sandbox, { recursive: true, force: true })
  } else {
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
}
