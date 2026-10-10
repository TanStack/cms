// Packs every package the way `pnpm publish` would, installs the tarballs into
// a scratch app outside the workspace, and checks that the published entry
// points import, type-check, and run — catching missing files, broken export
// maps, and workspace-only resolution that in-repo tests cannot see.
//
// Usage: node scripts/pack-consumer.mjs [--no-build] [--keep]
import { execFileSync } from 'node:child_process'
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
  '@libsql/client',
  '@tanstack/ai',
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
  join(app, 'src/cms.config.ts'),
  `import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  dataDir: process.env.CMS_DATA_DIR,
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      path: (_doc, id) => \`/post/\${id}\`,
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
  },
  blockTypes: [],
  auth: { getUser: () => ({ id: 'ci', name: 'CI', role: 'admin' }) },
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
import { commitDocument } from '@tanstack/cms-core/server'
import { d1Storage, markdownStorage, sqliteStorage } from '@tanstack/cms-core/storage'
import { localMedia } from '@tanstack/cms-core/media'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'
import { listDocumentSummaries } from '@tanstack/cms-api/start'
import { createCmsClient } from '@tanstack/cms-client'
import { subscribeCmsCollectionEvents } from '@tanstack/cms-client/db'
import { libsqlStorage } from '@tanstack/cms-store-libsql'
import { s3Media } from '@tanstack/cms-media-s3'
import { AdminShell, adminT } from '@tanstack/cms-ui-react'
import { BlocksView, InteractiveDocument, SiteShell } from '@tanstack/cms-ui-react/site'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { main } from '@tanstack/cms-cli'
import type { RegisteredDoc } from '@tanstack/cms-core'

const client = createCmsClient({ baseUrl: 'http://localhost' })
export async function typed(): Promise<string | undefined> {
  const res = await client.collection('post').published({ limit: 1 })
  const post: RegisteredDoc<'post'> | undefined = res.items[0]?.doc
  return post?.title
}

export const used = [
  adminPath('/content'),
  defineCollection,
  commitDocument,
  sqliteStorage,
  d1Storage,
  markdownStorage,
  localMedia,
  createCmsApiHandler,
  loadMarkdownDir,
  listDocumentSummaries,
  subscribeCmsCollectionEvents,
  libsqlStorage,
  s3Media,
  AdminShell,
  adminT,
  SiteShell,
  BlocksView,
  InteractiveDocument,
  cmsVirtualRoutes,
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
import {
  closeStore,
  commitDocument,
  readDocument,
} from '@tanstack/cms-core/server'
import { d1Storage, markdownStorage } from '@tanstack/cms-core/storage'
import { createCmsApiHandler } from '@tanstack/cms-api/http'
import { loadMarkdownDir } from '@tanstack/cms-api/markdown'
import { createCmsClient } from '@tanstack/cms-client'
import { subscribeCmsCollectionEvents } from '@tanstack/cms-client/db'
import { libsqlStorage } from '@tanstack/cms-store-libsql'
import { s3Media } from '@tanstack/cms-media-s3'
import { SiteShell } from '@tanstack/cms-ui-react/site'
import '@tanstack/cms-core/media'
import '@tanstack/cms-cli'

assert.equal(typeof d1Storage, 'function')
assert.equal(typeof markdownStorage, 'function')
assert.equal(typeof loadMarkdownDir, 'function')
assert.equal(typeof subscribeCmsCollectionEvents, 'function')
assert.equal(typeof SiteShell, 'function')

const dataDir = mkdtempSync(join(tmpdir(), 'cms-consumer-data-'))
defineCms({
  dataDir,
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  },
  blockTypes: [],
})
await commitDocument('post', 'hello', { title: 'Hello', published: true })

const handler = createCmsApiHandler()
const client = createCmsClient({
  baseUrl: 'http://consumer.test',
  fetch: (input, init) => handler(new Request(input, init)),
})
const { items } = await client.collection('post').published({ limit: 5 })
assert.deepEqual(items.map((i) => i.id), ['hello'])
await closeStore()

defineCms({
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    },
  },
  blockTypes: [],
  storage: libsqlStorage({ url: 'file:' + join(dataDir, 'libsql.db') }),
  media: s3Media({
    bucket: 'b',
    endpoint: 'https://s3.example.com',
    accessKeyId: 'x',
    secretAccessKey: 'y',
  }),
})
await commitDocument('post', 'turso', { title: 'On libSQL', published: true })
assert.equal((await readDocument('post', 'turso'))?.title, 'On libSQL')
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

if (args.has('--keep')) console.log(`Kept ${work}`)
else rmSync(work, { recursive: true, force: true })
console.log('Packed packages install and work in a fresh app.')
