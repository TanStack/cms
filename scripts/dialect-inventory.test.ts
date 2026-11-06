import { describe, expect, it } from 'vitest'
import { MARKERS, compareToBaseline } from './dialect-inventory'
import type { Inventory } from './dialect-inventory'
import { isTestPath } from './lib/workspace-files'

function inventory(counts: Record<string, [number, number]>): Inventory {
  return {
    markers: Object.fromEntries(
      MARKERS.map((m) => {
        const [nonTest, test] = counts[m.id] ?? [0, 0]
        return [m.id, { nonTest, test, bySurface: {} }]
      }),
    ),
  }
}

function count(id: string, text: string): number {
  const marker = MARKERS.find((m) => m.id === id)!
  return marker.count?.(text) ?? text.match(marker.pattern)?.length ?? 0
}

describe('compareToBaseline', () => {
  const baseline = {
    markers: {
      queryDocuments: { nonTest: 5, test: 2 },
      publicRead: { nonTest: 0, test: 4 },
      staged: { nonTest: 3, test: 0 },
    },
  }
  const compare = (counts: Record<string, [number, number]>) =>
    compareToBaseline(inventory(counts), baseline)

  it('reports growth of a live marker without failing', () => {
    expect(
      compare({ queryDocuments: [7, 3], publicRead: [0, 4], staged: [3, 0] }),
    ).toEqual({
      reappeared: [],
      grew: [
        'queryDocuments (nonTest): 5 -> 7',
        'queryDocuments (test): 2 -> 3',
      ],
      retirable: [],
    })
  })

  it('fails when a retired marker reappears in non-test code', () => {
    expect(
      compare({ queryDocuments: [5, 2], publicRead: [1, 4], staged: [3, 0] })
        .reappeared,
    ).toEqual(['publicRead: 1 non-test match(es)'])
  })

  it('allows a retired marker in tests', () => {
    const result = compare({
      queryDocuments: [5, 2],
      publicRead: [0, 9],
      staged: [3, 0],
    })
    expect(result.reappeared).toEqual([])
    expect(result.grew).toEqual(['publicRead (test): 4 -> 9'])
  })

  it('suggests retiring a marker once its non-test uses are gone', () => {
    expect(
      compare({ queryDocuments: [5, 2], publicRead: [0, 4], staged: [0, 1] }),
    ).toEqual({
      reappeared: [],
      grew: ['staged (test): 0 -> 1'],
      retirable: ['staged'],
    })
  })

  it('never fails on a marker missing from the baseline', () => {
    const result = compare({
      queryDocuments: [5, 2],
      publicRead: [0, 4],
      staged: [3, 0],
      pendingId: [2, 0],
    })
    expect(result).toEqual({ reappeared: [], grew: [], retirable: [] })
  })
})

describe('markers', () => {
  it('match whole identifiers only', () => {
    expect(
      count('readDocument', 'readDocument(x); readDocumentBySlug(y)'),
    ).toBe(1)
  })

  it('count `staged` as a property, not prose', () => {
    expect(
      count(
        'staged',
        'const { staged } = r; if (r.staged) {}; f({ staged: true }); // staged writes',
      ),
    ).toBe(3)
  })

  it('count Record-form collections, not CLI option specs or runtime collections', () => {
    expect(
      count(
        'collectionsRecord',
        [
          'defineCms({ collections: { post } })',
          "defineCms({ collections: { post: { name: 'post', fields: [] } } })",
          "parseArgs({ options: { collections: { type: 'string' } } })",
          'defineCms(definition, { collections: { post: { hooks } } })',
          "defineCms(definition, { collections: { 'my-post': { access } } })",
          'defineCms(definition, {\n  collections: {\n    post: {\n      // why\n      storage,\n    },\n  },\n})',
        ].join('\n'),
      ),
    ).toBe(2)
  })

  it('count the field names in the SEO cascade lists', () => {
    expect(
      count(
        'seoCascadeFields',
        "for (const key of ['a', 'b']) {}\nfor (const k of [\n  'c',\n]) {}",
      ),
    ).toBe(3)
  })
})

describe('isTestPath', () => {
  it.each([
    ['packages/core/tests/config.test.ts', true],
    ['packages/core/src/config.test-d.ts', true],
    ['app/base/e2e/smoke.spec.ts', true],
    ['packages/cli/tests/fixtures/app/cms.config.ts', true],
    ['packages/core/src/testing.ts', false],
    ['docs/api/tests.md', false],
  ])('%s → %s', (path, expected) => {
    expect(isTestPath(path)).toBe(expected)
  })
})
