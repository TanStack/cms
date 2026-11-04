import { afterEach, expect, it } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { closeStore } from '@tanstack/cms-core/server'
import { createSqliteStorage } from '@tanstack/cms-core/storage'
import { createCmsSearch } from '@tanstack/search-cms'
import { createSearchStore } from '@tanstack/search-headless'
import { picks } from '../src/collection'
import { pickDocuments } from '../src/seed'
afterEach(closeStore)
it('searches the public seed catalog through SQLite and a full headless refinement flow', async () => {
  defineCms({
    storage: createSqliteStorage({ path: ':memory:' }),
    collections: { picks },
    blockTypes: [],
    seed: { documents: { picks: pickDocuments } },
  })
  const engine = createCmsSearch({ collection: picks })
  const search = createSearchStore({
    query: engine.search,
    facets: ['vendor', 'material', 'thickness_mm'],
    initial: { limit: 2 },
  })
  await search.refresh()
  expect(search.getSnapshot().total).toBe(10)
  search.setPrefix('material', 'plastic/acrylic')
  await search.refresh()
  expect(
    search
      .getSnapshot()
      .hits.map((hit) => hit.id)
      .sort(),
  ).toEqual(['honey-kirinite-150', 'honey-kirinite-200'])
  search.setRange('thickness_mm', { max: 1.5 })
  await search.refresh()
  expect(search.getSnapshot().total).toBe(1)
  expect(
    search.getSnapshot().facetCounts.thickness_mm.map((item) => item.count),
  ).toEqual([0, 0, 0, 1, 1])
  search.clearFacets()
  search.setText('warm strumming')
  await search.refresh()
  expect(search.getSnapshot().hits.map((hit) => hit.id)).toEqual([
    'fender-medium',
  ])
  search.setText('')
  search.setPrefix('material', 'wood')
  await search.refresh()
  expect(search.getSnapshot().hits[0].id).toBe('fretlook-ebony')
  search.clearFacets()
  search.setSort({ field: 'thickness_mm', dir: 'asc' })
  search.setPage(1)
  await search.refresh()
  expect(search.getSnapshot().hits.map((hit) => hit.doc.thickness_mm)).toEqual([
    0.88, 1,
  ])
  search.dispose()
})
