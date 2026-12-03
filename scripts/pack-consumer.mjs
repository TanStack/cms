// Packs every package the way `pnpm publish` would, installs the tarballs into
// a scratch app outside the workspace, and checks that the published entry
// points import, type-check, and run — catching missing files, broken export
// maps, and workspace-only resolution that in-repo tests cannot see.
//
// Usage: node scripts/pack-consumer.mjs [--no-build] [--keep]
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const args = new Set(process.argv.slice(2))
const authCanary = `cms-private-${crypto.randomUUID()}`

function run(cmd, argv, cwd, env = {}, quiet = false) {
  console.log(`$ ${cmd} ${argv.join(' ')}`)
  execFileSync(cmd, argv, {
    cwd,
    stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
    env: { ...process.env, ...env },
  })
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

const packages = readdirSync(join(root, 'packages'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => {
    const dir = join(root, 'packages', d.name)
    return { dir, pkg: readJson(join(dir, 'package.json')) }
  })

/** The version range the workspace already uses for a third-party package. */
function workspaceRange(name) {
  const manifests = [
    ...packages.map((p) => p.pkg),
    readJson(join(root, 'examples/blog/package.json')),
    readJson(join(root, 'package.json')),
  ]
  for (const m of manifests) {
    for (const field of ['dependencies', 'devDependencies']) {
      const range = m[field]?.[name]
      if (range && !range.startsWith('workspace:')) return range
    }
  }
  throw new Error(`No workspace version for ${name}`)
}

if (!args.has('--no-build')) {
  run(
    'pnpm',
    ['exec', 'nx', 'run-many', '--targets=build', '--exclude=examples/**'],
    root,
  )
}

const work = mkdtempSync(join(tmpdir(), 'tanstack-cms-consumer-'))
const tarballs = join(work, 'tarballs')
const app = join(work, 'app')
mkdirSync(tarballs)
mkdirSync(join(app, 'src'), { recursive: true })

const files = {}
for (const { dir, pkg } of packages) {
  const before = new Set(readdirSync(tarballs))
  run('pnpm', ['pack', '--pack-destination', tarballs], dir, {}, true)
  const created = readdirSync(tarballs).find((f) => !before.has(f))
  if (!created) throw new Error(`pnpm pack produced nothing for ${pkg.name}`)
  files[pkg.name] = `file:${join(tarballs, created)}`
}

const thirdParty = [
  '@mcp-b/transports',
  '@modelcontextprotocol/sdk',
  '@electric-sql/pglite',
  'pg',
  '@tanstack/ai',
  '@tanstack/ai-code-mode',
  '@tanstack/ai-isolate-quickjs',
  '@tanstack/ai-mcp',
  '@tanstack/db',
  '@tanstack/query-core',
  '@tanstack/query-db-collection',
  '@tanstack/react-router',
  '@tanstack/react-start',
  '@types/node',
  '@types/react',
  '@types/react-dom',
  'react',
  'react-dom',
  'typescript',
  '@tailwindcss/vite',
  '@vitejs/plugin-react',
  'tailwindcss',
  'vite',
  'nitro',
]
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify(
    {
      name: 'cms-consumer',
      private: true,
      type: 'module',
      dependencies: {
        ...files,
        ...Object.fromEntries(thirdParty.map((n) => [n, workspaceRange(n)])),
      },
    },
    null,
    2,
  ),
)
// Inter-package dependencies point at versions that are not on npm yet.
writeFileSync(
  join(app, 'pnpm-workspace.yaml'),
  `overrides:\n${Object.entries(files)
    .map(([name, spec]) => `  '${name}': '${spec}'\n`)
    .join('')}`,
)

writeFileSync(
  join(app, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: ['node'],
      },
      include: ['src'],
    },
    null,
    2,
  ),
)

writeFileSync(
  join(app, 'src/cms.definition.ts'),
  `import { defineCmsDefinition } from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      path: (_doc, id) => \`/post/\${id}\`,
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'published', label: 'Published', type: 'boolean' },
        { name: 'automated', label: 'Automated', type: 'boolean' },
      ],
    },
  ],
})
`,
)

writeFileSync(
  join(app, 'src/cms.config.ts'),
  `import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  dataDir: typeof process === 'undefined' ? undefined : process.env.CMS_DATA_DIR,
  blockTypes: [],
  eventHandlers: [{
    id: 'packed-automation',
    on: 'document.created',
    collection: 'post',
    run: async ({ event, cms }) => {
      if (event.documentId) await cms.updateDocument('post', event.documentId, { automated: true })
    },
  }],
  auth: { getUser: ({ request }) => request.headers.get('cookie') === 'cms_consumer=admin' && process.env.CMS_CONSUMER_AUTH_KEY ? { id: 'ci', name: 'CI', role: 'admin' } : null },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
`,
)

// Every public entry point, type-checked against the published .d.ts files.
writeFileSync(
  join(app, 'src/types.ts'),
  `import './cms.config'
import { adminPath, defineCollection } from '@tanstack/cms-core'
import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import { commitDocument } from '@tanstack/cms-core/server'
import { parseFrontmatter } from '@tanstack/cms-core/storage'
import { localMedia } from '@tanstack/cms-core/media'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import { createCmsClient } from '@tanstack/cms-client'
import { subscribeCmsCollectionEvents } from '@tanstack/cms-client/db'
import { postgresStorage } from '@tanstack/cms-store-postgres'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { s3Media } from '@tanstack/cms-media-s3'
import { AdminShell, adminT } from '@tanstack/cms-ui-react'
import { BlocksView, InteractiveDocument, SiteShell } from '@tanstack/cms-ui-react/site'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { main } from '@tanstack/cms-cli'
import type { RegisteredDoc } from '@tanstack/cms-core'

const client = createCmsClient({ baseUrl: 'http://localhost' })
export async function typed(): Promise<string | undefined> {
  const res = await client.list({ collection: 'post', limit: 1 })
  const post: RegisteredDoc<'post'> | undefined = res.items[0]?.doc
  return post?.title
}

export const used = [
  adminPath('/content'),
  defineCollection,
  defineCmsDefinition,
  commitDocument,
  parseFrontmatter,
  localMedia,
  createCmsApiHandler,
  loadMarkdownDir,
  listDocumentSummaries,
  subscribeCmsCollectionEvents,
  postgresStorage,
  createPgliteStorage,
  s3Media,
  AdminShell,
  adminT,
  SiteShell,
  BlocksView,
  InteractiveDocument,
  createRoutes,
  tanstackCms,
  main,
]
`,
)

// Runtime: the Node entry points load and serve a request end to end.
writeFileSync(
  join(app, 'src/runtime.mjs'),
  `import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineCms } from '@tanstack/cms-core'
import { defineCmsDefinition } from '@tanstack/cms-core/definition'
import {
  closeStore,
  commitDocument,
  getAs,
  publicContext,
} from '@tanstack/cms-core/server'
import { parseFrontmatter } from '@tanstack/cms-core/storage'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'
import { createCmsClient } from '@tanstack/cms-client'
import { subscribeCmsCollectionEvents } from '@tanstack/cms-client/db'
import { postgresStorage } from '@tanstack/cms-store-postgres'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { s3Media } from '@tanstack/cms-media-s3'
import { SiteShell } from '@tanstack/cms-ui-react/site'
import '@tanstack/cms-core/media'
import '@tanstack/cms-cli'

assert.equal(typeof postgresStorage, 'function')
assert.equal(postgresStorage({ connectionString: 'postgres://unused' }).name, 'postgres')
assert.equal(typeof createPgliteStorage, 'function')
assert.equal(typeof parseFrontmatter, 'function')
assert.equal(typeof loadMarkdownDir, 'function')
assert.equal(typeof subscribeCmsCollectionEvents, 'function')
assert.equal(typeof SiteShell, 'function')
assert.equal(
  defineCmsDefinition({ collections: [], admin: { basePath: 'admin/' } }).adminBasePath(),
  '/admin',
)

const dataDir = mkdtempSync(join(tmpdir(), 'cms-consumer-data-'))
defineCms({
  dataDir,
  storage: createPgliteStorage({ dataDir: join(dataDir, 'pglite') }),
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
  blockTypes: [],
})
await commitDocument('post', 'hello', { title: 'Hello', published: true })

const handler = createCmsApiHandler()
const client = createCmsClient({
  baseUrl: 'http://consumer.test',
  fetch: (input, init) => handler(new Request(input, init)),
})
const { items } = await client.list({ collection: 'post', limit: 5, populate: false })
assert.deepEqual(items.map((i) => i.id), ['hello'])
await closeStore()

defineCms({
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  ],
  blockTypes: [],
  storage: createPgliteStorage({ dataDir: join(dataDir, 'pglite') }),
  media: s3Media({
    bucket: 'b',
    endpoint: 'https://s3.example.com',
    accessKeyId: 'x',
    secretAccessKey: 'y',
  }),
})
await commitDocument('post', 'turso', { title: 'On PGlite', published: true })
assert.equal(
  (await getAs(publicContext(), { collection: 'post', id: 'turso', populate: false }))
    ?.doc.title,
  'On PGlite',
)
await closeStore()
console.log('runtime ok')
`,
)

run('pnpm', ['install', '--no-frozen-lockfile'], app)
run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json'], app)
run('node', ['--disable-warning=ExperimentalWarning', 'src/runtime.mjs'], app)
run('pnpm', ['exec', 'tanstack-cms', '--help'], app)
const cliData = join(work, 'cli-data')
run('pnpm', ['exec', 'tanstack-cms', 'migrate'], app, { CMS_DATA_DIR: cliData })
run('pnpm', ['exec', 'tanstack-cms', 'seed'], app, { CMS_DATA_DIR: cliData })
run('pnpm', ['exec', 'tanstack-cms', 'export', '--out', 'export.json'], app, {
  CMS_DATA_DIR: cliData,
})

writeFileSync(
  join(app, 'src/router.tsx'),
  `import './cms.config'
import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
export const getRouter = () => createRouter({ routeTree })
`,
)
writeFileSync(
  join(app, 'vite.config.ts'),
  `import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'
export default defineConfig({
  // Keep the embedded PGlite store external so Nitro traces its adjacent WASM /
  // data / extension assets (pglite.data, pg_trgm.tar.gz) into .output. Bundling
  // it drops those runtime binaries and the store can't open — the server boots
  // then throws "Extension bundle not found" / ENOENT on first request. This is
  // the documented production pattern for a TanStack Start app using the
  // embedded engine (see app/prm/vite.config.ts).
  ssr: { external: ['@electric-sql/pglite'] },
  plugins: [tanstackCms(), tailwindcss(), tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }), nitro({ traceDeps: ['@electric-sql/pglite*'] }), react()],
})
`,
)
run('pnpm', ['exec', 'vite', 'build'], app, {
  CMS_CONSUMER_AUTH_KEY: authCanary,
})
const clientDir = join(app, '.output/public')
for (const file of readdirSync(clientDir, { recursive: true })) {
  if (!/\.(js|html|json|map)$/.test(file)) continue
  assert.ok(
    !readFileSync(join(clientDir, file), 'utf8').includes(authCanary),
    `Server secret appeared in browser asset ${file}`,
  )
}
const reservation = createServer()
await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve))
const port = reservation.address().port
await new Promise((resolve) => reservation.close(resolve))
const server = spawn(process.execPath, ['.output/server/index.mjs'], {
  cwd: app,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    CMS_DATA_DIR: join(work, 'production-data'),
    CMS_CONSUMER_AUTH_KEY: authCanary,
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const origin = `http://127.0.0.1:${port}`
// Every request is bounded: a server that boots but can't serve (e.g. a store
// that accepts the connection but never responds) would otherwise hang `fetch`
// forever — Node's fetch has no default timeout — turning a broken build into a
// silent wedge instead of a prompt failure.
const fetchT = (url, init = {}) =>
  fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(10_000) })
try {
  let ready = false
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null)
      throw new Error('Packed production server exited before readiness')
    try {
      if ((await fetchT(origin, { signal: AbortSignal.timeout(3_000) })).ok) {
        ready = true
        break
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  assert.ok(ready, 'Packed production Start app did not become ready')
  assert.equal((await fetchT(`${origin}/api/cms/v1/health`)).status, 200)
  const input = {
    collection: 'post',
    id: 'production',
    doc: { title: 'Packed production', published: true },
    create: true,
  }
  const write = (cookie) =>
    fetchT(`${origin}/api/cms/v1/ops/save`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(input),
    })
  assert.equal((await write()).status, 401)
  assert.equal((await write('cms_consumer=admin')).status, 200)
  let automated = false
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetchT(
      `${origin}/api/cms/v1/ops/list?collection=post`,
    )
    assert.equal(response.status, 200)
    const { result } = await response.json()
    if (
      result.items.some(
        (item) => item.id === 'production' && item.doc.automated === true,
      )
    ) {
      automated = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(
    automated,
    'Automatic event dispatch must survive the packed production build',
  )
  const page = await fetchT(`${origin}/post/production`)
  assert.equal(page.status, 200)
  assert.ok((await page.text()).includes('Packed production'))
  console.log(
    'Packed production Start app boots, enforces auth, delivers automatic events and renders persisted content.',
  )
} finally {
  const stopped = new Promise((resolve) => server.once('exit', resolve))
  if (server.exitCode === null) {
    server.kill('SIGTERM')
    await stopped
  }
}

if (args.has('--keep')) console.log(`Kept ${work}`)
else rmSync(work, { recursive: true, force: true })
console.log('Packed packages install and work in a fresh app.')
