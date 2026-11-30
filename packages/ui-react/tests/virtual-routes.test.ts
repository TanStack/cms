import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CMS_ROUTE_KEYS,
  defineCmsDefinition,
  defineCollection,
  definePluginDefinition,
} from '@tanstack/cms-core/definition'
import type { CmsDefinitionConfig } from '@tanstack/cms-core/definition'
import { createRoutes, rendererModule } from '../src/virtual-routes'
import type { CreateRoutesSpec } from '../src/virtual-routes'
import { tanstackCms } from '../src/vite'
import { route } from '@tanstack/virtual-file-routes'
import type { VirtualRouteNode } from '@tanstack/virtual-file-routes'

const dirs: Array<string> = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tmp() {
  const d = mkdtempSync(path.join(tmpdir(), 'cms-routes-'))
  dirs.push(d)
  return d
}

let routesDirectory: string
let generatedDirectory: string
beforeEach(() => {
  routesDirectory = tmp()
  generatedDirectory = tmp()
  tanstackCms({ routesDirectory, generatedDirectory })
})

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})

function definition(config: Partial<CmsDefinitionConfig> = {}) {
  return defineCmsDefinition({ collections: [post], ...config })
}

function paths(children: Array<VirtualRouteNode> | undefined) {
  return (children ?? []).map((c) =>
    c.type === 'route' ? c.path : c.type === 'index' ? '/' : c.type,
  )
}

function fileOf(children: Array<VirtualRouteNode> | undefined, p: string) {
  const node = (children ?? []).find((c) => c.type === 'route' && c.path === p)
  return node && 'file' in node ? node.file : undefined
}

const ALL = [
  '/',
  '/p/$id',
  '/post/$id',
  '/preview/$collection/$id',
  '/sitemap.xml',
  '/robots.txt',
  '/$',
  '/content',
  '/edit/$collection/$id',
  '/agent',
  '/review',
  '/settings',
  '/media',
  '/profile',
  '/api/cms',
  '/api/cms/v1/$',
  '/api/mcp',
  '/api/media',
  '/api/media/$name',
]

describe('createRoutes', () => {
  it('mounts every surface with no spec', () => {
    expect(paths(createRoutes(definition()).children)).toEqual(ALL)
  })

  it('mounts a surface left out of the spec', () => {
    const root = createRoutes(definition(), {
      custom: [route('/top', 'top.tsx')],
    })
    expect(paths(root.children)).toEqual([...ALL, '/top'])
  })

  it('takes true, false, a key list, or per-key overrides per surface', () => {
    const root = createRoutes(definition(), {
      public: { notFound: false, page: './my-page.tsx', post: true },
      admin: ['review'],
      api: false,
    })
    const p = paths(root.children)
    expect(p).toEqual([
      '/',
      '/p/$id',
      '/post/$id',
      '/preview/$collection/$id',
      '/sitemap.xml',
      '/robots.txt',
      '/review',
    ])
    expect(fileOf(root.children, '/p/$id')).toBe('./my-page.tsx')
    expect(fileOf(root.children, '/post/$id')).toMatch(/post\.\$id\.tsx$/)
  })

  it('maps PRM-style admin + API + custom routes', () => {
    const root = createRoutes(definition(), {
      public: false,
      custom: [route('/', './index.tsx'), route('/people', './people.tsx')],
    })
    const p = paths(root.children)
    expect(p.slice(0, 5)).toEqual([
      '/content',
      '/edit/$collection/$id',
      '/agent',
      '/review',
      '/settings',
    ])
    expect(p.slice(-2)).toEqual(['/', '/people'])
    expect(p).not.toContain('/$')
  })

  it('resolves an absolute replacement and rootFile against the routes directory', () => {
    const file = path.join(routesDirectory, 'nested', 'agent.tsx')
    const root = createRoutes(definition(), {
      admin: { agent: file },
      rootFile: path.join(routesDirectory, '__root.tsx'),
    })
    expect(fileOf(root.children, '/agent')).toBe(
      path.join('nested', 'agent.tsx'),
    )
    expect(root.file).toBe('__root.tsx')
  })

  it('reads the admin base path from the definition and generates prefixed copies', () => {
    const root = createRoutes(definition({ admin: { basePath: 'admin/' } }), {
      api: ['apiV1'],
    })
    const p = paths(root.children)
    expect(p).toContain('/admin/content')
    expect(p).toContain('/admin/edit/$collection/$id')
    expect(p).toContain('/post/$id')
    expect(p).toContain('/api/cms/v1/$')
    expect(p).not.toContain('/api/mcp')
    expect(p).not.toContain('/content')

    const file = fileOf(root.children, '/admin/content')
    expect(file).toBeDefined()
    const generated = path.resolve(routesDirectory, file ?? '')
    expect(generated.startsWith(generatedDirectory)).toBe(true)
    const source = readFileSync(generated, 'utf8')
    expect(source).toContain('createRoutes()')
    expect(source).toContain("createFileRoute('/admin/content')")
    expect(source).not.toMatch(/from '\.\.?\//)
    expect(source).toMatch(/from '\/.*\/primitives'/)
    expect(source).toMatch(/import '\/.*\/src\/app-renderers'/)
  })

  it('replaces a prefixed admin route with the app file as given', () => {
    const root = createRoutes(definition({ admin: { basePath: '/cms' } }), {
      admin: { agent: './agent.tsx' },
    })
    expect(fileOf(root.children, '/cms/agent')).toBe('./agent.tsx')
  })

  it("attaches the definition's plugin routes before the app's custom routes", () => {
    const pkg = tmp()
    const shipped = path.join(pkg, 'report.tsx')
    writeFileSync(
      shipped,
      "import { x } from './x'\nexport const Route = createFileRoute('/report')({})\n",
    )
    const analytics = definePluginDefinition({
      name: '@acme/analytics',
      routes: [route('/feed.xml', 'feed.ts')],
      adminRoutes: [
        route('/analytics', 'analytics.tsx'),
        route('/report', shipped),
      ],
    })
    const empty = definePluginDefinition({ name: 'empty' })

    const flat = createRoutes(definition({ plugins: [analytics, empty] }), {
      custom: [route('/pricing', 'pricing.tsx')],
    })
    const fp = paths(flat.children)
    expect(fileOf(flat.children, '/analytics')).toBe('analytics.tsx')
    expect(fp.indexOf('/feed.xml')).toBeLessThan(fp.indexOf('/pricing'))

    const root = createRoutes(
      definition({ admin: { basePath: '/admin' }, plugins: [analytics] }),
    )
    const p = paths(root.children)
    expect(p).toContain('/feed.xml')
    expect(fileOf(root.children, '/admin/analytics')).toBe('analytics.tsx')
    const copy = path.resolve(
      routesDirectory,
      fileOf(root.children, '/admin/report') ?? '',
    )
    expect(copy.startsWith(path.join(generatedDirectory, 'plugins'))).toBe(true)
    const source = readFileSync(copy, 'utf8')
    expect(source).toContain("createFileRoute('/admin/report')")
    expect(source).toContain(`from '${pkg.split(path.sep).join('/')}/x'`)
    expect(readFileSync(shipped, 'utf8')).toContain(
      "createFileRoute('/report')",
    )
  })

  it('covers every route key in core', () => {
    const keys = [
      ...CMS_ROUTE_KEYS.public,
      ...CMS_ROUTE_KEYS.admin,
      ...CMS_ROUTE_KEYS.api,
    ]
    // With an admin base, every key mounts exactly once — including the admin
    // index (`dashboard`), which lands on the base itself.
    const root = createRoutes(definition({ admin: { basePath: '/cms' } }))
    expect(paths(root.children)).toHaveLength(keys.length)
  })

  it('mounts the media library under the admin base', () => {
    const root = createRoutes(definition({ admin: { basePath: '/cms' } }))
    expect(paths(root.children)).toContain('/cms/media')
    expect(fileOf(root.children, '/cms/media')).toMatch(/media/)
  })

  it('mounts the profile screen under the admin base', () => {
    const root = createRoutes(definition({ admin: { basePath: '/cms' } }))
    expect(paths(root.children)).toContain('/cms/profile')
    expect(fileOf(root.children, '/cms/profile')).toMatch(/profile/)
  })

  it('mounts the dashboard as the admin index at the base', () => {
    const root = createRoutes(definition({ admin: { basePath: '/cms' } }))
    expect(paths(root.children)).toContain('/cms')
    expect(fileOf(root.children, '/cms')).toMatch(/dashboard/)
  })

  it('omits the admin index when there is no admin base', () => {
    const root = createRoutes(definition())
    const dash = (root.children ?? []).find(
      (c) =>
        c.type === 'route' && 'file' in c && /dashboard/.test(c.file ?? ''),
    )
    expect(dash).toBeUndefined()
    // Only the public index remains at root; no second index is introduced.
    expect(paths(root.children).filter((x) => x === '/')).toHaveLength(1)
  })

  it('rejects a key from another surface, an unknown key, and a bad value', () => {
    const d = definition()
    expect(() =>
      createRoutes(d, { public: ['review'] } as unknown as CreateRoutesSpec),
    ).toThrow(/"review" is an admin route; set it under `admin`/)
    expect(() =>
      createRoutes(d, {
        admin: { nope: false },
      } as unknown as CreateRoutesSpec),
    ).toThrow(/"nope" is not a route key. `admin` takes: content, edit/)
    expect(() =>
      createRoutes(d, { api: { apiMcp: 1 } } as unknown as CreateRoutesSpec),
    ).toThrow(/`api.apiMcp` must be true, false, or a route file path/)
    expect(() =>
      createRoutes(d, { admin: 'review' } as unknown as CreateRoutesSpec),
    ).toThrow(/`admin` must be true, false, an array/)
  })

  it('names the replacement for each removed option', () => {
    const d = definition()
    const spec = (s: object) => s as unknown as CreateRoutesSpec
    expect(() => createRoutes(d, spec({ include: { public: false } }))).toThrow(
      /`include` is no longer an option; set each surface/,
    )
    expect(() => createRoutes(d, spec({ adminBasePath: '/admin' }))).toThrow(
      /admin: \{ basePath \}/,
    )
    expect(() => createRoutes(d, spec({ children: [] }))).toThrow(/`custom`/)
    expect(() => createRoutes(d, spec({ routesDirectory: 'x' }))).toThrow(
      /tanstackCms\(\{ routesDirectory \}\)/,
    )
    expect(() => createRoutes(d, spec({ extra: [] }))).toThrow(
      /unknown option `extra`/,
    )
  })

  it('rejects something other than a definition', () => {
    expect(() =>
      createRoutes({ admin: { basePath: '/admin' } } as never),
    ).toThrow(/pass the `defineCmsDefinition` result/)
  })
})

describe('renderers module', () => {
  const src = (file: string) =>
    fileURLToPath(new URL(`../src/${file}`, import.meta.url))
  const appRenderers = src('app-renderers.ts')

  it('hands the named module to the CMS routes through the plugin', () => {
    const app = tmp()
    const routes = path.join(app, 'src', 'routes')
    mkdirSync(routes, { recursive: true })
    const plugin = tanstackCms({ routesDirectory: routes, generatedDirectory })
    const file = path.join(app, 'src', 'cms.renderers.tsx')
    writeFileSync(file, 'export const renderers = {}\n')
    createRoutes(definition(), { renderers: '../cms.renderers.tsx' })
    expect(rendererModule()).toBe(file)

    const source = plugin.load(`${appRenderers}?v=1`)
    expect(source).toContain(
      `import { renderers } from ${JSON.stringify(file.split(path.sep).join('/'))}`,
    )
    expect(source).toContain('bindRenderers(renderers)')
    expect(plugin.load(src('vite.ts'))).toBeUndefined()
  })

  it('keeps the module when tanstackCms runs again, and clears it without one', () => {
    const file = path.join(routesDirectory, 'r.tsx')
    writeFileSync(file, 'export const renderers = {}\n')
    createRoutes(definition(), { renderers: file })
    tanstackCms()
    expect(rendererModule()).toBe(file)

    createRoutes(definition())
    expect(rendererModule()).toBeUndefined()
    expect(tanstackCms().load(appRenderers)).toBeUndefined()
  })

  it('rejects a missing file and a non-path', () => {
    expect(() =>
      createRoutes(definition(), { renderers: './nope.tsx' }),
    ).toThrow(/renderers module not found: .*nope\.tsx/)
    expect(() =>
      createRoutes(definition(), {
        renderers: {},
      } as unknown as CreateRoutesSpec),
    ).toThrow(/`renderers` is the path of your renderers module; got/)
  })
})

describe('createRoutes collection catch-alls', () => {
  const docs = defineCollection({
    name: 'docs',
    label: 'Docs',
    titleField: 'title',
    publicPrefix: '/docs/',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
  })
  const page = defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    publicPrefix: '/',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
  })
  const shadowed = () =>
    (globalThis as Record<symbol, unknown>)[
      Symbol.for('@tanstack/cms-core/shadowed-locators')
    ]

  it('mounts {publicPrefix}/$ from a generated copy of the package catch-all', () => {
    const root = createRoutes(definition({ collections: [post, docs] }))
    expect(paths(root.children)).toContain('/docs/$')
    const copy = path.resolve(
      routesDirectory,
      fileOf(root.children, '/docs/$') ?? '',
    )
    expect(
      copy.startsWith(path.join(generatedDirectory, 'collections', 'docs')),
    ).toBe(true)
    const source = readFileSync(copy, 'utf8')
    expect(source).toContain("createFileRoute('/docs/$')")
    expect(source).not.toMatch(/from '\.\.?\//)
    expect(definition({ collections: [docs] }).collections()).toEqual([
      { name: 'docs', publicPrefix: '/docs' },
    ])
  })

  it('takes true, false, a name list, or per-collection overrides', () => {
    const d = definition({ collections: [post, docs] })
    expect(paths(createRoutes(d, { public: false }).children)).not.toContain(
      '/docs/$',
    )
    expect(
      paths(createRoutes(d, { public: false, collections: true }).children),
    ).toContain('/docs/$')
    expect(
      paths(createRoutes(d, { collections: false }).children),
    ).not.toContain('/docs/$')
    expect(
      paths(createRoutes(d, { collections: ['docs'] }).children),
    ).toContain('/docs/$')
    expect(
      fileOf(
        createRoutes(d, { collections: { docs: './docs.$.tsx' } }).children,
        '/docs/$',
      ),
    ).toBe('./docs.$.tsx')
    expect(() => createRoutes(d, { collections: ['post'] })).toThrow(
      /"post" has no `publicPrefix`/,
    )
    expect(() => createRoutes(d, { collections: { nope: false } })).toThrow(
      /"nope" is not a collection/,
    )
  })

  it('mounts a site-root collection in place of notFound', () => {
    const d = definition({ collections: [page] })
    const root = createRoutes(d)
    const p = paths(root.children)
    expect(p.filter((x) => x === '/$')).toHaveLength(1)
    expect(fileOf(root.children, '/$')).toMatch(/collections[\\/]page/)
    expect(() =>
      createRoutes(d, { public: { notFound: './404.tsx' } }),
    ).toThrow(/mounts at the site root \(\/\$\), where your `public.notFound`/)
  })

  it('rejects a catch-all on a taken path or inside the admin or API', () => {
    expect(() =>
      createRoutes(definition({ collections: [docs] }), {
        custom: [route('/docs/$', 'mine.tsx')],
      }),
    ).toThrow(/"docs" mounts at \/docs\/\$, which another route already has/)
    const api = { ...docs, name: 'api', publicPrefix: '/api' }
    expect(() => createRoutes(definition({ collections: [api] }))).toThrow(
      /inside the CMS admin or API routes \(\/api\)/,
    )
    const admin = { ...docs, name: 'admin', publicPrefix: '/admin/docs' }
    expect(() =>
      createRoutes(
        definition({ collections: [admin], admin: { basePath: '/admin' } }),
      ),
    ).toThrow(/inside the CMS admin or API routes \(\/admin\)/)
    expect(() =>
      defineCmsDefinition({
        collections: [docs, { ...docs, name: 'other', publicPrefix: 'docs' }],
      }),
    ).toThrow(/"docs" and "other" both have publicPrefix "\/docs"/)
  })

  it('hands the locators other routes shadow to the server and the build', () => {
    const d = definition({
      collections: [page, docs],
      admin: { basePath: '/admin' },
      plugins: [
        definePluginDefinition({
          name: 'feed',
          routes: [route('/feed.xml', 'feed.ts')],
        }),
      ],
    })
    createRoutes(d, {
      custom: [
        route('/pricing', 'pricing.tsx'),
        route('/docs/changelog', 'changelog.tsx'),
      ],
    })
    expect(shadowed()).toEqual({
      page: [
        'admin',
        'api',
        'docs',
        'feed.xml',
        'p',
        'post',
        'preview',
        'pricing',
        'robots.txt',
        'sitemap.xml',
      ],
      docs: ['changelog'],
    })
    const plugin = tanstackCms({ routesDirectory, generatedDirectory })
    expect(plugin.config().define).toBeUndefined()
    createRoutes(d)
    const define = plugin.config().define
    expect(define).toBeDefined()
    expect(
      JSON.parse(define?.__TANSTACK_CMS_SHADOWED_LOCATORS__ ?? ''),
    ).toEqual({ page: expect.arrayContaining(['admin', 'docs']) })
  })
})

describe('tanstackCms route build options', () => {
  it('defaults the routes directory to <cwd>/src/routes', () => {
    tanstackCms()
    const root = createRoutes(definition())
    expect(path.resolve(process.cwd(), 'src/routes', root.file)).toMatch(
      /src[\\/]routes[\\/]__root\.tsx$/,
    )
  })

  it('throws when createRoutes read the defaults before tanstackCms set directories', () => {
    const g = globalThis as Record<symbol, unknown>
    delete g[Symbol.for('@tanstack/cms-ui-react/route-build')]
    createRoutes(definition())
    expect(() => tanstackCms({ routesDirectory })).toThrow(
      /must run before createRoutes\(\)/,
    )
    tanstackCms()
  })
})
