import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  configuredOps,
  defineBlock,
  defineCms,
  defineFieldType,
  defineOp,
  definePlugin,
  definePluginDefinition,
  fieldTypeDefinitions,
  getCmsConfig,
  pluginAdminNav,
  runWithCmsConfig,
} from '../src/index'
import {
  closeStore,
  commitDocument,
  onCmsEvent,
  systemContext,
  getAs,
} from '../src/server'
import type { CmsEventName } from '../src/server'
import type { BlockType, CmsEvent, Collection } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function dataDir() {
  const d = mkdtempSync(join(tmpdir(), 'tanstack-cms-plugins-'))
  dirs.push(d)
  return d
}

const post: Collection = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
}

const events: Array<CmsEvent> = []

const analyticsDefinition = definePluginDefinition({
  name: 'analytics',
  collections: [
    {
      name: 'pageview',
      label: 'Page views',
      titleField: 'path',
      fields: [{ name: 'path', label: 'Path', type: 'text' }],
    },
  ],
  adminNav: [{ label: 'Analytics', to: '/analytics' }],
})

const analyticsRuntime = {
  blockTypes: [
    {
      type: 'chart',
      label: 'Chart',
      fields: [{ name: 'metric', label: 'Metric', type: 'text' }],
    },
  ],
  fieldTypes: [
    defineFieldType({
      name: 'percent',
      schema: () => z.number().min(0).max(100),
    }),
  ],
  ops: [
    defineOp({
      name: 'topPages',
      access: 'content.read',
      description: 'Most viewed paths.',
      input: z.object({}),
      run: async () => [],
    }),
  ],
  onEvent: (e: CmsEvent) => events.push(e),
}

const analytics = definePlugin({
  definition: analyticsDefinition,
  runtime: analyticsRuntime,
})

describe('defineCms({ plugins })', () => {
  it('merges collections, block types, field types, ops, and nav', () => {
    const cms = defineCms({
      dataDir: dataDir(),
      collections: [post],
      blockTypes: [],
      plugins: [analytics],
    })
    // `asset` is the built-in collection injected into every config, between
    // the app's own collections and the plugins' collections.
    expect(Object.keys(cms.collections)).toEqual(['post', 'asset', 'pageview'])
    expect(getCmsConfig().blockTypes.map((b) => b.type)).toEqual(['chart'])
    expect(fieldTypeDefinitions()).toHaveProperty('percent')
    expect(configuredOps().map((o) => o.name)).toEqual(['topPages'])
    expect(pluginAdminNav()).toEqual([{ label: 'Analytics', to: '/analytics' }])
    expectTypeOf(cms.collections).toHaveProperty('pageview')
    expectTypeOf(cms.collections).toHaveProperty('post')
  })

  it('throws on a name a plugin or the app already uses', () => {
    expect(() =>
      defineCms({
        collections: [{ ...post, name: 'pageview' }],
        blockTypes: [],
        plugins: [analytics],
      }),
    ).toThrow(/Plugin "analytics": collection "pageview" is already defined/)
    expect(() =>
      defineCms({
        collections: [],
        blockTypes: [],
        plugins: [analytics, { ...analytics, collections: undefined }],
      }),
    ).toThrow(/registered twice/)
    expect(() =>
      defineCms({
        collections: [],
        blockTypes: [],
        plugins: [
          analytics,
          definePlugin({
            definition: definePluginDefinition({ name: 'other' }),
            runtime: { ops: analytics.ops },
          }),
        ],
      }),
    ).toThrow(/op "topPages"/)
  })

  it('rejects a block type that carries a renderer component', () => {
    const quote = {
      type: 'quote',
      label: 'Quote',
      fields: [],
      component: () => null,
    } as BlockType
    expect(() => defineBlock(quote)).toThrow(
      /defineBlock: block type "quote" has a `component`.*defineRenderers\(\{ blocks: \{ quote: Component \} \}\)/,
    )
    expect(() => defineCms({ collections: [], blockTypes: [quote] })).toThrow(
      /defineCms: block type "quote" has a `component`/,
    )
    expect(() =>
      defineCms({
        collections: [],
        blockTypes: [],
        plugins: [
          definePlugin({
            definition: definePluginDefinition({ name: 'quotes' }),
            runtime: { blockTypes: [quote] },
          }),
        ],
      }),
    ).toThrow(/Plugin "quotes": block type "quote" has a `component`/)
  })

  it('sends content events to plugin onEvent hooks', async () => {
    events.length = 0
    defineCms({
      dataDir: dataDir(),
      collections: [post],
      blockTypes: [],
      plugins: [analytics],
    })
    await commitDocument('pageview', 'p1', { path: '/', published: true })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'pageview',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({ path: '/' })
    expect(events.map((e) => [e.event, e.collection, e.id])).toEqual([
      ['document.created', 'pageview', 'p1'],
      ['document.published', 'pageview', 'p1'],
    ])
  })

  it('onCmsEvent filters by document.* name and refuses the removed short names', async () => {
    defineCms({ dataDir: dataDir(), collections: [post], blockTypes: [] })
    const seen: Record<string, Array<string>> = {}
    const listen = (
      key: string,
      names: CmsEventName | ReadonlyArray<CmsEventName>,
    ) =>
      onCmsEvent(names, (event) => {
        ;(seen[key] ??= []).push(event.event)
      })
    expect(() => onCmsEvent('publish' as CmsEventName, () => {})).toThrow(
      /'publish' was removed; use 'document.published'/,
    )
    expect(() =>
      onCmsEvent(
        ['document.created', 'change'] as Array<CmsEventName>,
        () => {},
      ),
    ).toThrow(/pnpm codemod event-names/)
    const stops = [
      listen('published', 'document.published'),
      listen('change', ['document.created', 'document.updated']),
    ]
    try {
      await commitDocument('post', 'p', { title: 'A', published: true })
      await commitDocument('post', 'p', { title: 'B', published: true })
      await commitDocument('post', 'p', { title: 'B', published: false })
    } finally {
      for (const stop of stops) stop()
    }
    expect(seen).toEqual({
      published: ['document.published'],
      change: ['document.created', 'document.updated', 'document.updated'],
    })
  })

  it('applies plugins for scoped configs, with a stable identity', () => {
    const raw = { collections: [], blockTypes: [], plugins: [analytics] }
    const seen = runWithCmsConfig(raw, () => getCmsConfig())
    // The built-in `asset` collection is injected ahead of plugin collections.
    expect(Object.keys(seen.collections)).toEqual(['asset', 'pageview'])
    expect(runWithCmsConfig(raw, () => getCmsConfig())).toBe(seen)
  })
})

describe('definePlugin({ definition, runtime })', () => {
  it('flattens both halves and keeps the definition', () => {
    expect(analytics.name).toBe('analytics')
    expect(analytics.collections).toBe(analyticsDefinition.collections)
    expect(analytics.ops).toBe(analyticsRuntime.ops)
    expect(analytics.definition).toBe(analyticsDefinition)
    expectTypeOf(analytics.collections).toEqualTypeOf(
      analyticsDefinition.collections,
    )
  })

  it('takes a definition alone', () => {
    const plugin = definePlugin({ definition: analyticsDefinition })
    expect(plugin.ops).toBeUndefined()
    expect(plugin.adminNav).toEqual(analyticsDefinition.adminNav)
  })

  it('rejects the flat form and keys on the wrong side', () => {
    expect(() =>
      // @ts-expect-error the flat form was split into definition and runtime
      definePlugin({ name: 'flat', ops: [] }),
    ).toThrow(/definePlugin\(\{ definition, runtime \}\)/)
    expect(() =>
      definePlugin({
        definition: analyticsDefinition,
        // @ts-expect-error collections belong to the definition
        runtime: { collections: [] },
      }),
    ).toThrow(/`collections` belongs to the plugin's definition/)
    expect(() =>
      definePlugin({
        // @ts-expect-error ops belong to the runtime
        definition: { name: 'x', ops: [] },
      }),
    ).toThrow(/`ops` belongs to the plugin's runtime/)
    expect(() =>
      // @ts-expect-error ops belong to the runtime
      definePluginDefinition({ name: 'x', ops: [] }),
    ).toThrow(/definePluginDefinition: `ops` belongs to the plugin's runtime/)
  })
})
