/**
 * `tanstack-cms init` — add TanStack CMS to an existing TanStack Start app:
 * a starter `src/cms.definition.ts` (the content model, safe to import from
 * client code) and `src/cms.config.ts` (`defineCms(definition, runtime)`),
 * the Vite plugins, the router import, and
 * `.gitignore` entries. Files it can't patch safely get printed instructions.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Io } from '../io'

export const DEFINITION_TEMPLATE = `import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      summaryField: 'excerpt',
      bylineField: 'author',
      bodyField: 'body',
      schemaType: 'BlogPosting',
      publicPrefix: '/post',
      admin: { columns: ['author'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', max: 120 },
        { name: 'slug', label: 'Slug', type: 'slug', required: false },
        { name: 'author', label: 'Author', type: 'text', required: false },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea', required: false },
        { name: 'body', label: 'Body', type: 'markdown', required: false },
      ],
    }),
  ],
})
`

export const CONFIG_TEMPLATE = `import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { definition } from './cms.definition'

export const cms = defineCms(definition, {
  blockTypes: [],
  // Embedded Postgres (PGlite) for local dev; persisted under .data/. In
  // production use a Postgres server via createPostgresStorage({ connectionString }).
  storage: createPgliteStorage({ dataDir: '.data/pglite' }),
  seed: {
    documents: {
      post: {
        'hello-world': {
          title: 'Hello world',
          slug: 'hello-world',
          body: 'Your first post. Edit it at /content.',
          published: true,
        },
      },
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
`

const viteSnippet = (definitionImport: string) =>
  `import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from '${definitionImport}'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }),
    // …
  ],
})`

const GITIGNORE_LINES = ['.data/']

export interface InitOptions {
  dir: string
  force?: boolean
}

export interface InitResult {
  created: Array<string>
  patched: Array<string>
  manual: Array<string>
  /**
   * Hard blockers that make `init` exit non-zero (D13): best-effort patching
   * stays, but when the Vite patch can't fire it fails loudly instead of
   * leaving a silent manual note.
   */
  blocked: Array<string>
}

/**
 * Insert the CMS plugins into a vite config that calls `tanstackStart()`
 * plainly. `definitionImport` is the `cms.definition` module as the vite
 * config imports it.
 */
export function patchViteConfig(
  source: string,
  definitionImport = './src/cms.definition',
): string | null {
  if (source.includes('createRoutes')) return source
  if (!/\btanstackStart\(\s*\)/.test(source)) return null
  let out = source.replace(
    /\btanstackStart\(\s*\)/,
    'tanstackCms(),\n    tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } })',
  )
  const imports =
    "import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'\n" +
    "import { tanstackCms } from '@tanstack/cms-ui-react/vite'\n" +
    `import { definition } from '${definitionImport}'\n`
  const lastImport = [...out.matchAll(/^import .*$/gm)].pop()
  out = lastImport
    ? out.slice(0, lastImport.index + lastImport[0].length) +
      '\n' +
      imports.trimEnd() +
      out.slice(lastImport.index + lastImport[0].length)
    : imports + out
  return out
}

/** Make the router module import the CMS config for its side effect. */
export function patchRouter(source: string, importPath: string): string {
  if (/cms\.config/.test(source)) return source
  const line = `// Registers the content model before any loader or server function runs.\nimport '${importPath}'\n`
  const firstImport = /^import .*$/m.exec(source)
  if (!firstImport) return line + source
  const end = firstImport.index + firstImport[0].length
  return `${source.slice(0, end)}\n${line.trimEnd()}${source.slice(end)}`
}

const CMS_INSTALL_PACKAGES =
  '@tanstack/cms-core @tanstack/cms-api @tanstack/cms-ui-react @tanstack/cms-store-postgres @electric-sql/pglite'

/** Install command for the lockfile (or package manager) in `dir`. */
export function installCommand(dir: string): string {
  const has = (name: string) => existsSync(path.join(dir, name))
  if (has('pnpm-lock.yaml') || has('pnpm-workspace.yaml')) {
    const workspace = has('pnpm-workspace.yaml') ? '-w ' : ''
    return `pnpm add ${workspace}${CMS_INSTALL_PACKAGES}`
  }
  if (has('yarn.lock')) return `yarn add ${CMS_INSTALL_PACKAGES}`
  if (has('bun.lockb') || has('bun.lock'))
    return `bun add ${CMS_INSTALL_PACKAGES}`
  return `npm install ${CMS_INSTALL_PACKAGES}`
}

export function init(options: InitOptions, io: Io): InitResult {
  const dir = path.resolve(options.dir)
  const result: InitResult = {
    created: [],
    patched: [],
    manual: [],
    blocked: [],
  }
  const rel = (f: string) => path.relative(dir, f) || f

  const srcDir = existsSync(path.join(dir, 'src')) ? 'src' : ''
  const scaffold = [
    [path.join(dir, srcDir, 'cms.definition.ts'), DEFINITION_TEMPLATE],
    [path.join(dir, srcDir, 'cms.config.ts'), CONFIG_TEMPLATE],
  ] as const
  const existing = scaffold.filter(([file]) => existsSync(file))
  if (existing.length && !options.force) {
    for (const [file] of existing)
      io.log(`• ${rel(file)} already exists (use --force to overwrite)`)
  } else {
    mkdirSync(path.join(dir, srcDir), { recursive: true })
    for (const [file, template] of scaffold) {
      writeFileSync(file, template)
      result.created.push(rel(file))
    }
  }

  const viteFile = ['vite.config.ts', 'vite.config.mts', 'vite.config.js']
    .map((f) => path.join(dir, f))
    .find((f) => existsSync(f))
  const definitionImport = `./${srcDir ? `${srcDir}/` : ''}cms.definition`
  if (viteFile) {
    const source = readFileSync(viteFile, 'utf8')
    const patched = patchViteConfig(source, definitionImport)
    if (patched === null) {
      // The Vite patch couldn't fire: the config exists but doesn't call
      // `tanstackStart()` plainly. Fail loudly (D13) rather than leave a silent
      // note — the app won't serve the CMS until this is done by hand.
      result.blocked.push(
        `Could not patch ${rel(viteFile)} automatically: it does not call ` +
          `tanstackStart() plainly (it may already pass options). Add the CMS ` +
          `plugins by hand:\n\n${viteSnippet(definitionImport)}`,
      )
    } else if (patched !== source) {
      writeFileSync(viteFile, patched)
      result.patched.push(rel(viteFile))
    }
  } else {
    result.manual.push(
      `No vite.config.ts found. Add the CMS plugins:\n\n${viteSnippet(definitionImport)}`,
    )
  }

  const routerFile = ['router.tsx', 'router.ts']
    .map((f) => path.join(dir, srcDir, f))
    .find((f) => existsSync(f))
  if (routerFile) {
    const source = readFileSync(routerFile, 'utf8')
    const patched = patchRouter(source, './cms.config')
    if (patched !== source) {
      writeFileSync(routerFile, patched)
      result.patched.push(rel(routerFile))
    }
  } else {
    result.manual.push(
      "Import the config from your router module: `import './cms.config'`",
    )
  }

  const gitignore = path.join(dir, '.gitignore')
  const current = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : ''
  const missing = GITIGNORE_LINES.filter(
    (l) => !current.split(/\r?\n/).includes(l),
  )
  if (missing.length) {
    const sep = current && !current.endsWith('\n') ? '\n' : ''
    writeFileSync(gitignore, `${current}${sep}${missing.join('\n')}\n`)
    result.patched.push('.gitignore')
  }

  for (const f of result.created) io.log(`✓ created ${f}`)
  for (const f of result.patched) io.log(`✓ updated ${f}`)
  for (const m of result.manual) io.log(`\n! ${m}`)
  io.log(
    `\nInstall the packages:\n\n  ${installCommand(dir)}\n\nThen run your dev server and open /content.`,
  )
  for (const b of result.blocked) io.error(`\n✗ ${b}`)
  return result
}
