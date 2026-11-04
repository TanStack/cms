import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSearchStore } from '@tanstack/search-headless'
import {
  createMemoryQueryable,
  createSearchEngine,
} from '@tanstack/search-core'
import {
  ActiveFilters,
  FacetList,
  Pagination,
  RangeFacet,
  ResultCount,
  Results,
  SearchInput,
  useSearchSelector,
} from '../src/index'

afterEach(cleanup)
const fields = {
  name: { type: 'string' as const, searchable: true },
  vendor: { type: 'string' as const, facet: true as const },
  material: { type: 'string' as const, facet: { type: 'hierarchy' as const } },
  thickness: {
    type: 'number' as const,
    facet: { type: 'range' as const, buckets: [1] },
  },
}
const documents = [
  { name: 'Ebony', vendor: 'A', material: 'wood/ebony', thickness: 1 },
  { name: 'Maple', vendor: 'B', material: 'wood/maple', thickness: 2 },
  { name: 'Tortex', vendor: 'A', material: 'plastic', thickness: 0.7 },
]
it('binds accessible components to headless search through user interactions', async () => {
  const engine = createSearchEngine({
    fields,
    queryable: createMemoryQueryable(documents, fields),
  })
  const search = createSearchStore({
    query: engine.search,
    facets: ['vendor', 'material', 'thickness'],
    initial: { limit: 1 },
    debounceMs: 0,
  })
  render(
    <>
      <SearchInput search={search} />
      <FacetList search={search} field="vendor" />
      <FacetList search={search} field="material" hierarchy />
      <RangeFacet search={search} field="thickness" />
      <ActiveFilters search={search} />
      <ResultCount search={search} />
      <Results search={search}>{(doc) => <span>{doc.name}</span>}</Results>
      <Pagination search={search} />
    </>,
  )
  await act(async () => {
    await search.refresh()
  })
  expect(screen.getByRole('status').textContent).toBe('3 results')
  expect(
    screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled'),
  ).toBe(true)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await search.refresh()
  })
  expect(screen.getByText('Maple')).toBeTruthy()
  await act(async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: 'A (2)' }))
    await search.refresh()
  })
  expect(screen.getByRole('status').textContent).toBe('2 results')
  expect(
    screen.getByRole('button', { name: 'Remove vendor filter' }),
  ).toBeTruthy()
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Maximum thickness'), {
      target: { value: '0.8' },
    })
    await search.refresh()
  })
  expect(screen.getByText('Tortex')).toBeTruthy()
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove thickness filter' }),
    )
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Ebony' },
    })
    await search.refresh()
  })
  expect(screen.getByRole('status').textContent).toBe('1 result')
  await act(async () => {
    search.clearFacets()
    search.setText('')
    fireEvent.click(screen.getByRole('checkbox', { name: 'wood (1)' }))
    await search.refresh()
  })
  expect(search.getSelections()[0].filter).toEqual({
    field: 'material',
    prefix: 'wood',
  })
  expect(screen.getByRole('status').textContent).toBe('2 results')
  search.dispose()
})
it('re-renders a selector only when its selected slice changes', async () => {
  const search = createSearchStore<string>({
    query: async () => ({ hits: [], total: 0, facetCounts: {} }),
    debounceMs: 0,
  })
  let renders = 0
  function TextOnly() {
    const text = useSearchSelector(search, (state) => state.text)
    renders++
    return <span data-testid="text">{text}</span>
  }
  render(<TextOnly />)
  expect(renders).toBe(1)
  // Changing an unrelated field (limit) must not re-render a text-only selector.
  await act(async () => {
    search.setLimit(50)
  })
  expect(renders).toBe(1)
  expect(screen.getByTestId('text').textContent).toBe('')
  // Changing the selected field re-renders.
  await act(async () => {
    search.setText('warm')
  })
  expect(renders).toBe(2)
  expect(screen.getByTestId('text').textContent).toBe('warm')
  search.dispose()
})
it('displays loading, empty, and transport failure states', async () => {
  const search = createSearchStore<string>({
    query: async () => {
      throw new Error('offline')
    },
  })
  render(<Results search={search}>{(doc) => doc}</Results>)
  expect(screen.getByText('No results')).toBeTruthy()
  await act(async () => {
    await search.refresh()
  })
  expect(screen.getByRole('alert').textContent).toBe('offline')
  search.dispose()
})
