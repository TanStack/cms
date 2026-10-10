import { describe, expect, it, vi } from 'vitest'
import {
  createMemoryQueryable,
  createSearchEngine,
  excludeFacet,
  matchesFilter,
  shapeFacet,
  validateFilter,
} from '../src/index'
import type { FieldRegistry, Filter } from '../src/index'

const fields: FieldRegistry = {
  name: { type: 'string', searchable: true },
  notes: { type: 'string', searchable: true },
  vendor: { type: 'string', facet: true },
  material: { type: 'string', facet: { type: 'hierarchy' } },
  thickness: {
    type: 'number',
    facet: { type: 'range', buckets: [0.7, 1, 1.5] },
  },
  active: { type: 'boolean', facet: true },
}
const docs = [
  {
    name: 'Ebony',
    vendor: 'A',
    material: 'wood/ebony',
    thickness: 1,
    notes: 'warm strumming',
    active: true,
  },
  {
    name: 'Maple',
    vendor: 'B',
    material: 'wood/maple',
    thickness: 1.5,
    notes: 'warm strumming',
    active: false,
  },
  {
    name: 'Tortex',
    vendor: 'A',
    material: 'plastic/delrin',
    thickness: 0.73,
    notes: 'bright rhythm',
    active: true,
  },
  {
    name: 'Woodland',
    vendor: 'C',
    material: 'woodland',
    thickness: 2,
    notes: 'warm',
    active: true,
  },
]
const engine = createSearchEngine({
  fields,
  queryable: createMemoryQueryable(docs, fields),
})
describe('Filter language', () => {
  it.each<[Filter, Array<string>]>([
    [{ field: 'vendor', eq: 'A' }, ['Ebony', 'Tortex']],
    [{ field: 'vendor', in: ['A', 'B'] }, ['Ebony', 'Maple', 'Tortex']],
    [{ field: 'thickness', range: { min: 1, max: 1.5 } }, ['Ebony', 'Maple']],
    [{ field: 'material', prefix: 'wood' }, ['Ebony', 'Maple']],
    [{ field: 'notes', text: 'WARM' }, ['Ebony', 'Maple', 'Woodland']],
    [
      {
        and: [
          { field: 'vendor', eq: 'A' },
          { field: 'notes', text: 'warm' },
        ],
      },
      ['Ebony'],
    ],
    [
      {
        or: [
          { field: 'vendor', eq: 'B' },
          { field: 'vendor', eq: 'C' },
        ],
      },
      ['Maple', 'Woodland'],
    ],
    [{ not: { field: 'active', eq: true } }, ['Maple']],
    [{ and: [] }, ['Ebony', 'Maple', 'Tortex', 'Woodland']],
    [{ or: [] }, []],
    [{ field: 'vendor', in: [] }, []],
    [{ field: 'active', eq: false }, ['Maple']],
  ])('evaluates %j', (filter, names) => {
    const validated = validateFilter(filter, fields)
    expect(
      docs
        .filter((doc) => matchesFilter(doc, validated, fields))
        .map((doc) => doc.name),
    ).toEqual(names)
  })
  it.each([
    { field: 'secret', eq: 'x' },
    { field: '__proto__', eq: 'x' },
    null,
    [],
    {},
    { field: 'vendor', eq: 1 },
    { field: 'thickness', range: { min: NaN } },
    { field: 'thickness', range: { min: Infinity } },
    { field: 'thickness', range: { min: 2, max: 1 } },
    { field: 'thickness', range: {} },
    { field: 'vendor', range: { min: 1 } },
    { field: 'vendor', prefix: 'A' },
    { field: 'active', text: 'true' },
    { field: 'vendor', eq: 'A', text: 'A' },
    { field: 'vendor', in: ['A', 2] },
    { field: 'vendor', eq: { a: 1 } },
    { and: [null] },
    { not: {} },
  ])('rejects malformed/unknown filters %j', (filter) =>
    expect(() => validateFilter(filter, fields)).toThrow(),
  )
  it('bounds depth and node counts', () => {
    let filter: Filter = { field: 'vendor', eq: 'A' }
    for (let i = 0; i < 17; i++) filter = { not: filter }
    expect(() => validateFilter(filter, fields)).toThrow('complex')
    expect(() =>
      validateFilter(
        {
          and: Array.from({ length: 300 }, () => ({
            field: 'vendor',
            eq: 'A',
          })),
        },
        fields,
      ),
    ).toThrow('complex')
  })
  it('copies validated input and handles missing scalars', () => {
    const input: Filter = { field: 'vendor', in: ['A'] }
    const validated = validateFilter(input, fields)
    input.in.push('B')
    expect(validated).toEqual({ field: 'vendor', in: ['A'] })
    expect(matchesFilter({}, { field: 'vendor', eq: null }, fields)).toBe(true)
  })
})
describe('Planning and counts', () => {
  it('excludes each facet own filters while keeping text and other filters', async () => {
    const result = await engine.search({
      text: 'warm strumming',
      filter: {
        and: [
          { field: 'vendor', eq: 'A' },
          { field: 'material', prefix: 'wood' },
        ],
      },
      facets: ['vendor', 'material'],
    })
    expect(result.hits.map((doc) => doc.name)).toEqual(['Ebony'])
    expect(result.facetCounts.vendor).toEqual([
      { value: 'A', count: 1 },
      { value: 'B', count: 1 },
    ])
    expect(result.facetCounts.material).toEqual([
      { value: 'wood', count: 1 },
      { value: 'wood/ebony', count: 1 },
    ])
  })
  it('prunes excluded leaves in OR and NOT', () => {
    expect(
      excludeFacet({ not: { field: 'vendor', eq: 'A' } }, 'vendor'),
    ).toBeUndefined()
    expect(
      excludeFacet(
        {
          or: [
            { field: 'vendor', eq: 'A' },
            { field: 'active', eq: true },
          ],
        },
        'vendor',
      ),
    ).toEqual({ or: [{ field: 'active', eq: true }] })
  })
  it('does not paginate facet counts', async () => {
    const result = await engine.search({
      facets: ['vendor'],
      limit: 1,
      offset: 2,
    })
    expect(result.total).toBe(4)
    expect(result.hits).toHaveLength(1)
    expect(result.facetCounts.vendor).toEqual([
      { value: 'A', count: 2 },
      { value: 'B', count: 1 },
      { value: 'C', count: 1 },
    ])
  })
  it('matches text tokens across fields and sorts by relevance', async () => {
    const queryable = createMemoryQueryable(
      [
        { name: 'warm', notes: 'strumming' },
        { name: 'warm strumming', notes: 'warm' },
      ],
      fields,
    )
    const result = await createSearchEngine({ fields, queryable }).search({
      text: 'Warm strumming',
      facets: [],
    })
    expect(result.total).toBe(2)
    expect(result.hits[0].notes).toBe('warm')
  })
  it('sorts numeric fields before pagination, with missing values last', async () => {
    const result = await engine.search({
      facets: [],
      sort: { field: 'thickness', dir: 'desc' },
      limit: 2,
    })
    expect(result.hits.map((doc) => doc.thickness)).toEqual([2, 1.5])
  })
  it.each([
    { filter: { field: 'secret', eq: 'x' } },
    { facets: ['name'] },
    { facets: ['vendor', 'vendor'] },
    { sort: { field: 'secret', dir: 'asc' } },
    { limit: 0 },
    { offset: -1 },
    { text: 42 },
  ])('rejects requests before touching backend %j', async (request) => {
    const queryable = { search: vi.fn(), groupBy: vi.fn() }
    const search = createSearchEngine({ fields, queryable })
    await expect(search.search(request as never)).rejects.toThrow()
    expect(queryable.search).not.toHaveBeenCalled()
    expect(queryable.groupBy).not.toHaveBeenCalled()
  })
  it('rolls up hierarchy with custom segment separator', () => {
    expect(
      shapeFacet([{ value: 'wood.ebony.black', count: 2 }], {
        type: 'hierarchy',
        separator: '.',
      }),
    ).toEqual([
      { value: 'wood', count: 2 },
      { value: 'wood.ebony', count: 2 },
      { value: 'wood.ebony.black', count: 2 },
    ])
  })
  it('counts float boundaries exactly once and uses inclusive ad hoc ranges', () => {
    const values = [
      { value: 0.1 + 0.2, count: 1 },
      { value: 0.3, count: 2 },
      { value: 0.2, count: 4 },
    ]
    expect(
      shapeFacet(values, { type: 'range', buckets: [0.3] }).map(
        (count) => count.count,
      ),
    ).toEqual([4, 3])
    expect(
      matchesFilter(
        { thickness: 0.1 + 0.2 },
        { field: 'thickness', range: { max: 0.3 } },
        fields,
      ),
    ).toBe(true)
  })
  it('computes weighted quantiles, open buckets, and empty results', () => {
    const counts = shapeFacet(
      [
        { value: 1, count: 10 },
        { value: 2, count: 1 },
      ],
      { type: 'range' },
    )
    expect(counts.map((count) => count.count)).toEqual([0, 11])
    expect(shapeFacet([], { type: 'range' })).toEqual([])
    expect(() => shapeFacet([], { type: 'range', buckets: [1, 1] })).toThrow()
  })
})

it('preserves originally empty OR constraints during facet refinement', async () => {
  expect(excludeFacet({ or: [] }, 'vendor')).toEqual({ or: [] })
  const result = await engine.search({ filter: { or: [] }, facets: ['vendor'] })
  expect(result.total).toBe(0)
  expect(result.facetCounts.vendor).toEqual([])
})
