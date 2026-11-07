import { afterEach, expect, it, vi } from 'vitest'
import {
  defineCms,
  defineCollection,
  normalizeSession,
} from '@tanstack/cms-core'
import {
  accessContext,
  closeStore,
  getStorage,
  publicContext,
} from '@tanstack/cms-core/server'
import { sqliteStorage } from '@tanstack/cms-core/storage'
import type { Collection } from '@tanstack/cms-core'
import type { AccessContext } from '@tanstack/cms-core/server'
import { createCmsSearch, cmsSearchFields } from '../src/index'

const collection: Collection = defineCollection({
  name: 'picks',
  label: 'Picks',
  titleField: 'name',
  search: { fields: ['name', 'notes'] },
  fields: [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'notes', label: 'Notes', type: 'text' },
    { name: 'vendor', label: 'Vendor', type: 'text', facet: true },
    {
      name: 'material',
      label: 'Material',
      type: 'text',
      facet: { type: 'hierarchy' },
    },
    {
      name: 'thickness',
      label: 'Thickness',
      type: 'number',
      facet: { type: 'range', buckets: [1, 1.5] },
    },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})
const documents = {
  ebony: {
    name: 'Ebony',
    notes: 'warm strumming',
    vendor: 'A',
    material: 'wood/ebony',
    thickness: 1,
    published: true,
  },
  maple: {
    name: 'Maple',
    notes: 'warm strumming',
    vendor: 'B',
    material: 'wood/maple',
    thickness: 1.5,
    published: true,
  },
  delrin: {
    name: 'Tortex',
    notes: 'bright rhythm',
    vendor: 'A',
    material: 'plastic/delrin',
    thickness: 0.73,
    published: true,
  },
  private: {
    name: 'Private',
    notes: 'warm strumming',
    vendor: 'Private',
    material: 'wood/secret',
    thickness: 1,
    published: false,
  },
}
function configure(override: Partial<Collection> = {}) {
  const current = { ...collection, ...override }
  defineCms({
    storage: sqliteStorage({ path: ':memory:' }),
    collections: [current],
    blockTypes: [],
    seed: { documents: { picks: documents } },
  })
  return current
}
const viewer = () =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: false,
    user: { id: 'viewer', role: 'viewer' },
  })
afterEach(closeStore)
it('runs full search and refined facets on SQLite, excluding drafts for anonymous readers', async () => {
  const search = createCmsSearch({ collection: configure() })
  const result = await search.search({
    text: 'warm strumming',
    filter: {
      and: [
        { field: 'vendor', eq: 'A' },
        { field: 'material', prefix: 'wood' },
      ],
    },
    facets: ['vendor', 'material', 'thickness'],
  })
  expect(result.hits.map((hit) => hit.id)).toEqual(['ebony'])
  expect(result.facetCounts.vendor).toEqual([
    { value: 'A', count: 1 },
    { value: 'B', count: 1 },
  ])
  expect(result.facetCounts.material).toEqual([
    { value: 'wood', count: 1 },
    { value: 'wood/ebony', count: 1 },
  ])
  expect(result.total).toBe(1)
  expect(result.facetCounts.thickness.map((item) => item.count)).toEqual([
    0, 1, 0,
  ])
})
it('uses native groups for the public published catalog', async () => {
  const search = createCmsSearch({ collection: configure() })
  const storage = await getStorage()
  const groupBy = vi.spyOn(storage, 'groupBy')
  await search.search({ facets: ['vendor', 'material'] })
  expect(groupBy).toHaveBeenCalledTimes(2)
})
it('searches as the access context it is given', async () => {
  const current = configure()
  const total = async (access?: AccessContext) =>
    (
      await createCmsSearch({
        collection: current,
        ...(access && { access }),
      }).search({ text: 'warm strumming' })
    ).total
  expect(await total()).toBe(2)
  expect(await total(publicContext())).toBe(2)
  expect(await total(accessContext({ session: viewer(), mode: 'edit' }))).toBe(
    3,
  )
  expect(await total(accessContext({ session: viewer(), mode: 'live' }))).toBe(
    2,
  )
  expect(
    (
      await createCmsSearch({
        collection: current,
        access: accessContext({ session: viewer(), mode: 'edit' }),
      }).search({ text: 'warm strumming' })
    ).total,
  ).toBe(3)
})
it('applies document-dependent access to totals and all facet counts', async () => {
  const current = configure({
    access: { read: ({ doc }) => !doc || doc.vendor === 'A' },
  })
  const result = await createCmsSearch({
    collection: current,
    access: accessContext({ session: viewer() }),
  }).search({ facets: ['vendor', 'material'] })
  expect(result.total).toBe(2)
  expect(result.facetCounts.vendor).toEqual([{ value: 'A', count: 2 }])
  expect(result.facetCounts.material).not.toContainEqual({
    value: 'wood/maple',
    count: 1,
  })
})
it('rejects filters, requested facets, and text queries on unreadable fields', async () => {
  const current = configure({
    fields: collection.fields.map((field) =>
      field.name === 'vendor'
        ? { ...field, access: { read: ['admin'] } }
        : field,
    ),
  })
  const search = createCmsSearch({
    collection: current,
    access: accessContext({ session: viewer() }),
  })
  await expect(search.search({ facets: ['vendor'] })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  })
  await expect(
    search.search({ facets: [], filter: { field: 'vendor', eq: 'A' } }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  const notesHidden = configure({
    fields: collection.fields.map((field) =>
      field.name === 'notes'
        ? { ...field, access: { read: ['admin'] } }
        : field,
    ),
  })
  await expect(
    createCmsSearch({
      collection: notesHidden,
      access: accessContext({ session: viewer() }),
    }).search({
      text: 'warm',
      facets: [],
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
})
it('rejects undeclared fields before reaching the store', async () => {
  const search = createCmsSearch({ collection: configure() })
  await expect(
    search.search({ filter: { field: 'secret', eq: 'x' } }),
  ).rejects.toThrow('Unknown search field')
})
it('redacts complete hits for anonymous and authenticated viewers, after read hooks', async () => {
  const current = configure({
    hooks: { postRead: ({ doc }) => ({ ...doc, notes: 'private-canary' }) },
    fields: collection.fields.map((field) =>
      field.name === 'notes'
        ? { ...field, access: { read: ['admin'] } }
        : field,
    ),
  })
  for (const access of [
    publicContext(),
    accessContext({ session: viewer() }),
  ]) {
    const result = await createCmsSearch({
      collection: current,
      access,
    }).search({ facets: [] })
    expect(result.total).toBe(3)
    expect(result.hits).toHaveLength(3)
    expect(JSON.stringify(result)).not.toContain('private-canary')
    expect(result.hits.every((hit) => hit.doc.notes === undefined)).toBe(true)
  }
})
it('preserves numeric range and hierarchy segment semantics in SQL', async () => {
  const search = createCmsSearch({ collection: configure() })
  const result = await search.search({
    filter: {
      and: [
        { field: 'material', prefix: 'wood' },
        { field: 'thickness', range: { min: 1, max: 1.5 } },
      ],
    },
    facets: [],
  })
  expect(result.hits.map((hit) => hit.id)).toEqual(['ebony', 'maple'])
  expect(
    (
      await search.search({
        filter: {
          not: {
            or: [
              { field: 'vendor', eq: 'A' },
              { field: 'thickness', range: { min: 1.4 } },
            ],
          },
        },
        facets: [],
      })
    ).total,
  ).toBe(0)
})
it('supports scalar nested schema fields and rejects unsupported searchable arrays', () => {
  expect(
    cmsSearchFields({
      ...collection,
      search: { fields: ['details.notes'] },
      fields: [
        {
          name: 'details',
          label: 'Details',
          type: 'group',
          fields: [{ name: 'notes', label: 'Notes', type: 'text' }],
        },
      ],
    }),
  ).toEqual({ 'details.notes': { type: 'string', searchable: true } })
  expect(() =>
    cmsSearchFields({
      ...collection,
      search: { fields: ['tags'] },
      fields: [{ name: 'tags', label: 'Tags', type: 'multiselect' }],
    }),
  ).toThrow('Unsupported')
})

// Characterization (D9): pin the field-type × searchable/facet mapping across
// every branch of the rule table before/after the nested-ternary extraction.
it('characterizes cmsSearchFields for each field type × searchable/facet', () => {
  // A single `f` field alongside a searchable `name` text title. `fields` is
  // the search.fields set; `expected` is the registry entry for `f`, 'skip'
  // when `f` is absent from the registry, or 'throw' when it is rejected.
  const run = (
    f: Record<string, unknown>,
    searchFields: Array<string>,
  ): Record<string, unknown> | 'skip' | 'throw' => {
    try {
      const reg = cmsSearchFields({
        ...collection,
        titleField: 'name',
        search: { fields: searchFields },
        fields: [
          { name: 'name', label: 'Name', type: 'text' },
          f as never,
        ],
      })
      return Object.hasOwn(reg, 'f') ? reg.f : 'skip'
    } catch {
      return 'throw'
    }
  }
  const scalarStrings = [
    'text',
    'textarea',
    'markdown',
    'select',
    'slug',
    'email',
    'url',
    'color',
    'date',
    'datetime',
  ]
  // Scalar text-like types index as a searchable string.
  for (const type of scalarStrings)
    expect(run({ name: 'f', label: 'F', type }, ['name', 'f'])).toEqual({
      type: 'string',
      searchable: true,
    })
  // number / boolean map to themselves (not searchable here).
  expect(run({ name: 'f', label: 'F', type: 'number' }, ['name'])).toEqual({
    type: 'number',
    searchable: false,
  })
  expect(run({ name: 'f', label: 'F', type: 'boolean' }, ['name'])).toEqual({
    type: 'boolean',
    searchable: false,
  })
  // A single relation is a string (its id).
  expect(
    run({ name: 'f', label: 'F', type: 'relation', collection: 'x' }, ['name']),
  ).toEqual({ type: 'string', searchable: false })
  // A many relation / multiselect is a non-scalar string only as a
  // non-searchable facet; a plain one (no facet, not searchable) is skipped.
  expect(
    run(
      { name: 'f', label: 'F', type: 'relation', collection: 'x', many: true, facet: true },
      ['name'],
    ),
  ).toEqual({ type: 'string', facet: true, scalar: false, searchable: false })
  expect(
    run({ name: 'f', label: 'F', type: 'multiselect', facet: true }, ['name']),
  ).toEqual({ type: 'string', facet: true, scalar: false, searchable: false })
  expect(
    run({ name: 'f', label: 'F', type: 'multiselect' }, ['name']),
  ).toBe('skip')
  // A multiselect/relation-many as a searchable field is rejected.
  expect(
    run({ name: 'f', label: 'F', type: 'multiselect', facet: true }, [
      'name',
      'f',
    ]),
  ).toBe('throw')
})
