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
    markers: { queryDocuments: { nonTest: 5, test: 2 } },
  }

  it('flags growth in either bucket', () => {
    expect(
      compareToBaseline(inventory({ queryDocuments: [5, 3] }), baseline).grew,
    ).toEqual(['queryDocuments (test): 2 -> 3'])
  })

  it('treats a marker missing from the baseline as zero', () => {
    expect(
      compareToBaseline(inventory({ publicRead: [1, 0] }), baseline).grew,
    ).toEqual(['publicRead (nonTest): 0 -> 1'])
  })

  it('passes shrinking counts and reports them', () => {
    expect(
      compareToBaseline(inventory({ queryDocuments: [4, 2] }), baseline),
    ).toEqual({ grew: [], shrank: true })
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
