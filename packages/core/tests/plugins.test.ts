import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  configuredOps,
  defineCms,
  defineFieldType,
  defineOp,
  definePlugin,
  fieldTypeDefinitions,
  getCmsConfig,
  pluginAdminNav,
  runWithCmsConfig,
} from '../src/index'
import { closeStore, commitDocument, readDocument } from '../src/server'
import type { CmsEvent, Collection } from '../src/index'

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

const analytics = definePlugin({
  name: 'analytics',
  collections: {
    pageview: {
      name: 'pageview',
      label: 'Page views',
      titleField: 'path',
      fields: [{ name: 'path', label: 'Path', type: 'text' }],
    },
  },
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
  adminNav: [{ label: 'Analytics', to: '/analytics' }],
  onEvent: (e) => events.push(e),
})

describe('defineCms({ plugins })', () => {
  it('merges collections, block types, field types, ops, and nav', () => {
    const cms = defineCms({
      dataDir: dataDir(),
      collections: { post },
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
        collections: { pageview: post },
        blockTypes: [],
        plugins: [analytics],
      }),
    ).toThrow(/Plugin "analytics": collection "pageview" is already defined/)
    expect(() =>
      defineCms({
        collections: {},
        blockTypes: [],
        plugins: [analytics, { ...analytics, collections: undefined }],
      }),
    ).toThrow(/registered twice/)
    expect(() =>
      defineCms({
        collections: {},
        blockTypes: [],
        plugins: [
          analytics,
          definePlugin({ name: 'other', ops: analytics.ops }),
        ],
      }),
    ).toThrow(/op "topPages"/)
  })

  it('sends content events to plugin onEvent hooks', async () => {
    events.length = 0
    defineCms({
      dataDir: dataDir(),
      collections: { post },
      blockTypes: [],
      plugins: [analytics],
    })
    await commitDocument('pageview', 'p1', { path: '/', published: true })
    expect(await readDocument('pageview', 'p1')).toMatchObject({ path: '/' })
    expect(events.map((e) => [e.event, e.collection, e.id])).toEqual([
      ['change', 'pageview', 'p1'],
      ['publish', 'pageview', 'p1'],
    ])
  })

  it('applies plugins for scoped configs, with a stable identity', () => {
    const raw = { collections: {}, blockTypes: [], plugins: [analytics] }
    const seen = runWithCmsConfig(raw, () => getCmsConfig())
    // The built-in `asset` collection is injected ahead of plugin collections.
    expect(Object.keys(seen.collections)).toEqual(['asset', 'pageview'])
    expect(runWithCmsConfig(raw, () => getCmsConfig())).toBe(seen)
  })
})
