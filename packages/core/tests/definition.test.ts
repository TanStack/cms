import { spawnSync } from 'node:child_process'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  createCms,
  defineCms,
  defineCollection,
  defineOp,
  definePlugin,
  getCmsConfig,
} from '../src/index'
import {
  CMS_ROUTE_KEYS,
  defineCmsDefinition,
  isCmsDefinition,
} from '../src/definition'
import type { CmsConfig, CmsRuntimeConfig } from '../src/index'
import type { CmsRouteKey } from '../src/definition'
import * as rootEntry from '../src/index'
import * as definitionEntry from '../src/definition'

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'views', label: 'Views', type: 'number' },
  ],
})

const author = defineCollection({
  name: 'author',
  label: 'Authors',
  titleField: 'name',
  fields: [{ name: 'name', label: 'Name', type: 'text' }],
})

const pageview = defineCollection({
  name: 'pageview',
  label: 'Page views',
  titleField: 'path',
  fields: [{ name: 'path', label: 'Path', type: 'text' }],
})

const expectedRouteKeyCount = Object.values(CMS_ROUTE_KEYS).flat().length

const statsRoute = { type: 'route', path: '/stats', file: 'stats.tsx' }
const dashboardRoute = {
  type: 'route',
  path: '/analytics',
  file: 'analytics.tsx',
}

const analytics = definePlugin({
  name: 'analytics',
  collections: [pageview],
  routes: [statsRoute],
  adminRoutes: [dashboardRoute],
})

describe('defineCmsDefinition', () => {
  it('derives the accessors from the config', () => {
    const definition = defineCmsDefinition({
      collections: [post, author],
      admin: { basePath: 'admin/' },
      plugins: [analytics],
    })
    expect(isCmsDefinition(definition)).toBe(true)
    expect(definition.adminBasePath()).toBe('/admin')
    expect(definition.collections()).toEqual([
      { name: 'post' },
      { name: 'author' },
      { name: 'pageview' },
    ])
    expect(definition.pluginRoutes()).toEqual({
      routes: [{ plugin: 'analytics', route: statsRoute }],
      adminRoutes: [{ plugin: 'analytics', route: dashboardRoute }],
    })
    expect(definition.routeKeys()).toEqual([
      ...CMS_ROUTE_KEYS.public,
      ...CMS_ROUTE_KEYS.admin,
      ...CMS_ROUTE_KEYS.api,
    ])
    expect(definition.routeKeys()).toContain('review')
  })

  it('returns stable, frozen values', () => {
    const definition = defineCmsDefinition({ collections: [post] })
    expect(definition.adminBasePath()).toBe('')
    expect(definition.collections()).toBe(definition.collections())
    expect(Object.isFrozen(definition.collections())).toBe(true)
    expect(Object.isFrozen(definition.routeKeys())).toBe(true)
    expect(definition.pluginRoutes()).toEqual({ routes: [], adminRoutes: [] })
  })

  it('throws on the same name clashes as defineCms', () => {
    expect(() =>
      defineCmsDefinition({ collections: [post, { ...author, name: 'post' }] }),
    ).toThrow('defineCmsDefinition: collection "post" is defined twice.')
    expect(() =>
      defineCmsDefinition({
        collections: [post],
        plugins: [definePlugin({ name: 'clash', collections: [post] })],
      }),
    ).toThrow('Plugin "clash": collection "post" is already defined.')
    expect(() =>
      defineCmsDefinition({
        collections: [],
        plugins: [analytics, analytics],
      }),
    ).toThrow('Plugin "analytics" is registered twice.')
  })

  it('is not a definition unless built by defineCmsDefinition', () => {
    expect(isCmsDefinition({ collections: [post] })).toBe(false)
    expect(isCmsDefinition(null)).toBe(false)
  })
})

describe('the definition entry source', { timeout: 30_000 }, () => {
  it('loads in Node with type stripping alone, as Vite config loading does', () => {
    const entry = new URL('../src/definition.ts', import.meta.url).href
    const child = spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings',
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(entry)})
         const page = m.defineCollection({
           name: 'page',
           label: 'Pages',
           titleField: 'title',
           fields: [
             { name: 'title', label: 'Title', type: 'text' },
             m.seoField(),
             m.assetField({ name: 'hero', label: 'Hero', kinds: ['image'] }),
           ],
         })
         const d = m.defineCmsDefinition({
           collections: [page, m.redirectsCollection()],
           admin: { basePath: '/cms' },
           plugins: [m.definePlugin({ name: 'p' })],
         })
         process.stdout.write([d.adminBasePath(), d.routeKeys().length, d.collections().map((c) => c.name).join()].join(' '))`,
      ],
      { encoding: 'utf8' },
    )
    expect(child.stderr).toBe('')
    expect(child.stdout.trim()).toBe(
      `/cms ${expectedRouteKeyCount} page,redirect`,
    )
  })

  it('exports the same authoring helpers as the root', () => {
    for (const name of [
      'assetField',
      'defineBlock',
      'defineCollection',
      'defineFieldType',
      'definePlugin',
      'isBuiltInFieldType',
      'isSafeRedirectTarget',
      'redirectsCollection',
      'seoField',
    ] as const) {
      expect(definitionEntry[name], name).toBeTypeOf('function')
      expect(definitionEntry[name], name).toBe(rootEntry[name])
    }
  })
})

describe('defineCms(definition, runtime)', () => {
  it('resolves the same config as the single-argument form', () => {
    const single = defineCms({
      collections: [post, author],
      blockTypes: [],
      admin: { basePath: '/admin' },
      plugins: [analytics],
      dataDir: '/tmp/single',
    })
    const definition = defineCmsDefinition({
      collections: [post, author],
      admin: { basePath: '/admin' },
      plugins: [analytics],
    })
    const split = defineCms(definition, {
      blockTypes: [],
      dataDir: '/tmp/single',
    })
    expect(split).toEqual(single)
    expect(Object.keys(split.collections)).toEqual([
      'post',
      'author',
      'asset',
      'pageview',
    ])
    expect(getCmsConfig()).toBe(split)
  })

  it('applies plugins and validates names the same way', () => {
    const op = defineOp({
      name: 'ping',
      access: 'public',
      description: 'Ping.',
      input: z.object({}),
      run: async () => 'pong',
    })
    const withOp = definePlugin({ name: 'ops', ops: [op] })
    const definition = defineCmsDefinition({
      collections: [post],
      plugins: [withOp],
    })
    defineCms(definition, { blockTypes: [] })
    expect(getCmsConfig().ops?.map((o) => o.name)).toEqual(['ping'])
    expect(() => defineCms(definition, { blockTypes: [], ops: [op] })).toThrow(
      'Plugin "ops": op "ping" is already defined.',
    )
  })

  it('validates i18n like the single-argument form', () => {
    const definition = defineCmsDefinition({ collections: [post] })
    expect(() =>
      defineCms(definition, {
        blockTypes: [],
        i18n: { locales: [{ code: 'en' }], defaultLocale: 'fr' },
      }),
    ).toThrow(/i18n.defaultLocale "fr" is not one of i18n.locales/)
  })

  it('rejects a runtime config that repeats a definition key', () => {
    const definition = defineCmsDefinition({ collections: [post] })
    expect(() =>
      // @ts-expect-error `collections` belongs to the definition
      defineCms(definition, { blockTypes: [], collections: [author] }),
    ).toThrow(/`collections` belongs to the definition/)
    expect(() =>
      // @ts-expect-error `admin` belongs to the definition
      defineCms(definition, { blockTypes: [], admin: { basePath: '/x' } }),
    ).toThrow(/`admin` belongs to the definition/)
  })

  it('rejects a definition without a runtime config, and a runtime without a definition', () => {
    const definition = defineCmsDefinition({ collections: [post] })
    // @ts-expect-error the runtime config is required next to a definition
    expect(() => defineCms(definition)).toThrow(/pass the runtime config/)
    expect(() =>
      // @ts-expect-error a plain config takes no second argument
      defineCms({ collections: [post], blockTypes: [] }, { blockTypes: [] }),
    ).toThrow(/must come from `defineCmsDefinition`/)
  })

  it('builds an instance without registering it', () => {
    const before = defineCms({ collections: [author], blockTypes: [] })
    const definition = defineCmsDefinition({ collections: [post] })
    const instance = createCms(definition, { blockTypes: [] })
    expect(Object.keys(instance.config.collections)).toEqual(['post', 'asset'])
    expect(getCmsConfig()).toBe(before)
  })
})

describe('definition types', () => {
  it('keeps the config literal and types the split result by name', () => {
    expectTypeOf(() => {
      const definition = defineCmsDefinition({
        collections: [post, author],
        admin: { basePath: '/admin' },
        plugins: [analytics],
      })
      expectTypeOf(definition.config.admin.basePath).toEqualTypeOf<'/admin'>()
      const cms = defineCms(definition, { blockTypes: [], dataDir: '.data' })
      expectTypeOf(cms.collections.post).toEqualTypeOf<typeof post>()
      expectTypeOf(cms.collections.pageview).toEqualTypeOf<typeof pageview>()
      expectTypeOf(cms.dataDir).toEqualTypeOf<'.data'>()
      // @ts-expect-error not a collection of this config
      void cms.collections.nope
    }).toBeFunction()
  })

  it('derives the route key union from CMS_ROUTE_KEYS', () => {
    expectTypeOf<'review'>().toExtend<CmsRouteKey>()
    expectTypeOf<'apiV1'>().toExtend<CmsRouteKey>()
    expectTypeOf<'nope'>().not.toExtend<CmsRouteKey>()
  })

  it('keeps the single-config overload last, so Parameters<> still sees it', () => {
    expectTypeOf<Parameters<typeof defineCms>[0]>().toEqualTypeOf<CmsConfig>()
    expectTypeOf<Parameters<typeof createCms>[0]>().toEqualTypeOf<CmsConfig>()
  })

  it('keeps definition keys out of the runtime config', () => {
    expectTypeOf<CmsRuntimeConfig['collections']>().toEqualTypeOf<undefined>()
    expectTypeOf<CmsRuntimeConfig['blockTypes']>().toEqualTypeOf<
      CmsConfig['blockTypes']
    >()
  })
})
