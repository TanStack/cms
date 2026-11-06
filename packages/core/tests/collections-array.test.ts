import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  defineCms,
  defineCollection,
  definePlugin,
  definePluginDefinition,
  getCmsConfig,
  runWithCmsConfig,
} from '../src/index'
import type {
  CmsConfig,
  Collection,
  CollectionsByName,
  InferDoc,
  ResolvedCmsConfig,
} from '../src/index'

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

describe('defineCms({ collections: [...] })', () => {
  it('addresses collections by name, in declaration order', () => {
    const cms = defineCms({ collections: [post, author], blockTypes: [] })
    expect(Object.keys(cms.collections)).toEqual(['post', 'author', 'asset'])
    expect(cms.collections.post).toBe(post)
    expect(getCmsConfig().collections.author).toBe(author)
  })

  it('throws when two collections share a name', () => {
    expect(() =>
      defineCms({
        collections: [post, { ...author, name: 'post' }],
        blockTypes: [],
      }),
    ).toThrow('defineCms: collection "post" is defined twice.')
  })

  it('throws when a plugin repeats a name within its own collections', () => {
    expect(() =>
      defineCms({
        collections: [],
        blockTypes: [],
        plugins: [
          definePluginDefinition({
            name: 'twice',
            collections: [pageview, pageview],
          }),
        ],
      }),
    ).toThrow('Plugin "twice": collection "pageview" is defined twice.')
  })

  it('throws when a plugin reuses an app collection name', () => {
    expect(() =>
      defineCms({
        collections: [post],
        blockTypes: [],
        plugins: [
          definePluginDefinition({ name: 'clash', collections: [post] }),
        ],
      }),
    ).toThrow('Plugin "clash": collection "post" is already defined.')
  })

  it('rejects the removed object form with a pointer to the array form', () => {
    expect(() =>
      defineCms({
        // @ts-expect-error `collections` is an array; the keyed object form is gone
        collections: { post },
        blockTypes: [],
      }),
    ).toThrow(/must be an array of collections/)
  })

  it('rejects a collection without a name', () => {
    expect(() =>
      defineCms({
        collections: [{ ...post, name: '' }],
        blockTypes: [],
      }),
    ).toThrow(/every collection needs a `name`/)
  })

  it('treats a copy of a resolved config as resolved', () => {
    const cms = defineCms({ collections: [post], blockTypes: [] })
    const copy: ResolvedCmsConfig = { ...cms, dataDir: '/tmp/copy' }
    const seen = runWithCmsConfig(copy, () => getCmsConfig())
    expect(seen.collections).toBe(cms.collections)
    expect(seen.dataDir).toBe('/tmp/copy')
  })

  it('re-defines from a resolved config via Object.values', () => {
    const cms = defineCms({ collections: [post, author], blockTypes: [] })
    const again = defineCms({
      ...cms,
      collections: Object.values(cms.collections),
    })
    expect(Object.keys(again.collections)).toEqual(['post', 'author', 'asset'])
  })
})

describe('collection types', () => {
  it('keys an array of collections by their name literals', () => {
    type Map = CollectionsByName<readonly [typeof post, typeof author]>
    expectTypeOf<keyof Map>().toEqualTypeOf<'post' | 'author'>()
    expectTypeOf<Map['post']>().toEqualTypeOf<typeof post>()
    expectTypeOf<InferDoc<Map['post']>['views']>().toEqualTypeOf<number>()
  })

  it('passes a map through and loosens a non-tuple array', () => {
    type Keyed = { post: typeof post }
    expectTypeOf<CollectionsByName<Keyed>>().toEqualTypeOf<Keyed>()
    expectTypeOf<CollectionsByName<ReadonlyArray<Collection>>>().toEqualTypeOf<
      Record<string, Collection>
    >()
  })

  it('types defineCms results by name, including plugin collections', () => {
    const analytics = definePlugin({
      definition: definePluginDefinition({
        name: 'analytics',
        collections: [pageview],
      }),
    })
    expectTypeOf(() => {
      const cms = defineCms({
        collections: [post, author],
        blockTypes: [],
        plugins: [analytics],
      })
      expectTypeOf(cms.collections.post).toEqualTypeOf<typeof post>()
      expectTypeOf(cms.collections.pageview).toEqualTypeOf<typeof pageview>()
      // @ts-expect-error not a collection of this config
      void cms.collections.nope
    }).toBeFunction()
  })

  it('types the input as an array and the resolved form as a map', () => {
    expectTypeOf<CmsConfig['collections']>().toEqualTypeOf<
      ReadonlyArray<Collection>
    >()
    expectTypeOf<ResolvedCmsConfig['collections']>().toEqualTypeOf<
      Record<string, Collection>
    >()
  })
})
