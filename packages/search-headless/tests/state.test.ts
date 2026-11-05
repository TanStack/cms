import { expect, it, vi } from 'vitest'
import {
  createMemoryQueryable,
  createSearchEngine,
} from '@tanstack/search-core'
import type { SearchResult } from '@tanstack/search-core'
import { createSearchStore } from '../src/index'

const fields = {
  name: { type: 'string' as const, searchable: true },
  vendor: { type: 'string' as const, facet: true as const },
  thickness: { type: 'number' as const, facet: { type: 'range' as const } },
}
const docs = [
  { name: 'warm a', vendor: 'A', thickness: 1 },
  { name: 'warm b', vendor: 'A', thickness: 2 },
  { name: 'warm c', vendor: 'B', thickness: 3 },
  { name: 'bright', vendor: 'B', thickness: 1 },
]
const engine = createSearchEngine({
  fields,
  queryable: createMemoryQueryable(docs, fields),
})
it('drives search, facet toggles, ranges, pagination and serialization without a DOM', async () => {
  const search = createSearchStore({
    facets: ['vendor', 'thickness'],
    initial: { limit: 1 },
    query: engine.search,
  })
  const listener = vi.fn(),
    unsubscribe = search.subscribe(listener)
  search.setText('warm')
  await search.refresh()
  expect(search.getSnapshot().total).toBe(3)
  search.toggleFacet('vendor', 'A')
  await search.refresh()
  expect(search.getSnapshot().total).toBe(2)
  search.setPage(1)
  await search.refresh()
  expect(search.getSnapshot().hits[0].name).toBe('warm b')
  search.setRange('thickness', { max: 1 })
  await search.refresh()
  expect(search.getSnapshot().offset).toBe(0)
  expect(search.getSnapshot().total).toBe(1)
  expect(JSON.parse(JSON.stringify(search.getRequest())).text).toBe('warm')
  search.removeFacet('thickness')
  search.toggleFacet('vendor', 'A')
  await search.refresh()
  expect(search.getSnapshot().total).toBe(3)
  expect(listener).toHaveBeenCalled()
  unsubscribe()
  search.dispose()
})
it('ignores late results from transports that do not honor abort', async () => {
  const resolvers: Array<(result: SearchResult<string>) => void> = []
  const search = createSearchStore<string>({
    query: () =>
      new Promise<SearchResult<string>>((resolve) => resolvers.push(resolve)),
    debounceMs: 100,
  })
  const first = search.refresh()
  search.setText('new')
  const second = search.refresh()
  resolvers[1]({ hits: ['new'], total: 1, facetCounts: {} })
  await second
  resolvers[0]({ hits: ['old'], total: 99, facetCounts: {} })
  await first
  expect(search.getSnapshot().hits).toEqual(['new'])
  expect(search.getSnapshot().isLoading).toBe(false)
  search.dispose()
})
it('invalidates in-flight responses immediately during debounce and catches failures', async () => {
  vi.useFakeTimers()
  let resolve!: (result: SearchResult<string>) => void
  const query = vi.fn(
    () =>
      new Promise<SearchResult<string>>((done) => {
        resolve = done
      }),
  )
  const search = createSearchStore({ query, debounceMs: 100 })
  const pending = search.refresh()
  search.setText('new')
  resolve({ hits: ['old'], total: 1, facetCounts: {} })
  await pending
  expect(search.getSnapshot().hits).toEqual([])
  query.mockRejectedValueOnce(new Error('offline'))
  await vi.advanceTimersByTimeAsync(100)
  expect(search.getSnapshot().error?.message).toBe('offline')
  search.dispose()
  vi.useRealTimers()
})
it('keeps base constraints on clear, coalesces mutations and releases listeners on dispose', async () => {
  const query = vi.fn(engine.search)
  const search = createSearchStore({
    initial: { filter: { field: 'name', text: 'warm' } },
    query,
  })
  search.toggleFacet('vendor', 'A')
  search.setRange('thickness', { max: 2 })
  search.clearFacets()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(query).toHaveBeenCalledTimes(1)
  expect(search.getSnapshot().total).toBe(3)
  const snapshot = search.getSnapshot()
  expect(search.getSnapshot()).toBe(snapshot)
  search.dispose()
  search.setText('no')
  expect(search.getSnapshot()).toBe(snapshot)
})
