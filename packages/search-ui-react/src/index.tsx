'use client'

import { useId } from 'react'
import { useStore } from '@tanstack/react-store'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import type { SearchState, SearchStore } from '@tanstack/search-headless'
import type {
  Filter,
  BucketCount,
  FilterValue,
  ValueCount,
} from '@tanstack/search-core'

// Re-export headless (and, via headless, all of search-core) so that
// @tanstack/search-ui-react is the single install a UI consumer needs.
export * from '@tanstack/search-headless'

/**
 * Subscribe to the whole search state. Re-renders on any state change. Prefer
 * `useSearchSelector` when a component only cares about part of the state.
 */
export function useSearchState<Doc>(
  search: SearchStore<Doc>,
): SearchState<Doc> {
  return useStore(search.store)
}

/**
 * Subscribe to a selected slice of the search state via `@tanstack/react-store`.
 * The component only re-renders when the selected value changes, so unrelated
 * state changes (e.g. `isLoading`) won't trigger a render when not selected.
 */
export function useSearchSelector<Doc, T>(
  search: SearchStore<Doc>,
  selector: (state: SearchState<Doc>) => T,
): T {
  return useStore(search.store, selector)
}
interface Bound<Doc> {
  search: SearchStore<Doc>
  className?: string
}
export function SearchInput<Doc>({
  search,
  label = 'Search',
  className,
  ...props
}: Bound<Doc> & { label?: string } & Omit<
    ComponentPropsWithoutRef<'input'>,
    'value' | 'onChange' | 'type'
  >) {
  const state = useSearchState(search),
    generatedId = useId(),
    id = props.id ?? generatedId
  return (
    <label className={className} htmlFor={id}>
      {label}
      <input
        {...props}
        id={id}
        type="search"
        value={state.text}
        onChange={(event) => search.setText(event.target.value)}
      />
    </label>
  )
}
export function FacetList<Doc>({
  search,
  field,
  label = field,
  hierarchy = false,
  className,
  formatValue = String,
}: Bound<Doc> & {
  field: string
  label?: string
  hierarchy?: boolean
  formatValue?: (value: FilterValue) => ReactNode
}) {
  const state = useSearchState(search)
  const selection = search
    .getSelections()
    .find((item) => item.field === field)?.filter
  const values = (state.facetCounts[field] ?? []).filter(
    (item): item is ValueCount => 'value' in item,
  )
  // Keep selected values removable even when refinement gives them zero results.
  if (selection && 'in' in selection)
    for (const value of selection.in)
      if (!values.some((item) => item.value === value))
        values.push({ value, count: 0 })
  if (
    selection &&
    'prefix' in selection &&
    !values.some((item) => item.value === selection.prefix)
  )
    values.push({ value: selection.prefix, count: 0 })
  return (
    <fieldset className={className}>
      <legend>{label}</legend>
      <ul>
        {values.map(({ value, count }) => {
          const checked =
            !!selection &&
            (('in' in selection && selection.in.includes(value)) ||
              ('prefix' in selection && selection.prefix === value))
          return (
            <li key={JSON.stringify(value)}>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    hierarchy && typeof value === 'string'
                      ? search.setPrefix(field, checked ? undefined : value)
                      : search.toggleFacet(field, value)
                  }
                />
                {formatValue(value)}{' '}
                <span className="search-facet-count">({count})</span>
              </label>
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}
export function RangeFacet<Doc>({
  search,
  field,
  label = field,
  className,
  step = 'any',
}: Bound<Doc> & { field: string; label?: string; step?: number | 'any' }) {
  const state = useSearchState(search)
  const selection = search
    .getSelections()
    .find((item) => item.field === field)?.filter
  const range = selection && 'range' in selection ? selection.range : {}
  const buckets = (state.facetCounts[field] ?? []).filter(
    (item): item is BucketCount => 'bucket' in item,
  )
  function update(bound: 'min' | 'max', value: string) {
    search.setRange(field, {
      ...range,
      [bound]: value === '' ? undefined : Number(value),
    })
  }
  return (
    <fieldset className={className}>
      <legend>{label}</legend>
      <label>
        Minimum {label}
        <input
          type="number"
          step={step}
          value={range.min ?? ''}
          onChange={(event) => update('min', event.target.value)}
        />
      </label>
      <label>
        Maximum {label}
        <input
          type="number"
          step={step}
          value={range.max ?? ''}
          onChange={(event) => update('max', event.target.value)}
        />
      </label>
      <ul>
        {buckets.map((bucket) => (
          <li key={bucket.bucket}>
            {bucket.bucket}{' '}
            <span className="search-facet-count">({bucket.count})</span>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}
function describeFilter(filter: Filter): string {
  if ('and' in filter)
    return filter.and.map(describeFilter).join(' and ') || 'all picks'
  if ('or' in filter)
    return filter.or.map(describeFilter).join(' or ') || 'no picks'
  if ('not' in filter) return `excluding (${describeFilter(filter.not)})`
  const name = filter.field.replace(/_/g, ' ')
  if ('eq' in filter) return `${name}: ${String(filter.eq)}`
  if ('in' in filter) return `${name}: ${filter.in.map(String).join(', ')}`
  if ('text' in filter) return `${name} contains “${filter.text}”`
  if ('prefix' in filter) return `${name}: ${filter.prefix}`
  return `${name}: ${filter.range.min ?? 'any'}–${filter.range.max ?? 'any'}`
}
export function ActiveFilters<Doc>({ search, className }: Bound<Doc>) {
  useSearchState(search)
  const queryFilter = search.getQueryFilter()
  return (
    <ul className={className} aria-label="Active filters">
      {queryFilter && (
        <li>
          <button
            type="button"
            aria-label="Remove query filter"
            onClick={() => search.clearQueryFilter()}
          >
            Query: {describeFilter(queryFilter)} ×
          </button>
        </li>
      )}
      {search.getSelections().map(({ field, filter }) => {
        const value =
          'in' in filter
            ? filter.in.map(String).join(', ')
            : 'prefix' in filter
              ? filter.prefix
              : 'range' in filter
                ? `${filter.range.min ?? 'any'}–${filter.range.max ?? 'any'}`
                : ''
        return (
          <li key={field}>
            <button
              type="button"
              onClick={() => search.removeFacet(field)}
              aria-label={`Remove ${field} filter`}
            >
              {field}: {value} ×
            </button>
          </li>
        )
      })}
    </ul>
  )
}
export function Results<Doc>({
  search,
  children,
  className,
  empty = 'No results',
  loading = 'Searching…',
  getKey,
}: Bound<Doc> & {
  children: (doc: Doc, index: number) => ReactNode
  getKey?: (doc: Doc, index: number) => string | number
  empty?: ReactNode
  loading?: ReactNode
}) {
  const state = useSearchState(search)
  return (
    <div className={className} aria-busy={state.isLoading}>
      {state.error ? (
        <p role="alert">{state.error.message}</p>
      ) : state.isLoading && !state.hits.length ? (
        loading
      ) : state.hits.length ? (
        <ul>
          {state.hits.map((doc, index) => (
            <li key={getKey?.(doc, index) ?? index}>{children(doc, index)}</li>
          ))}
        </ul>
      ) : (
        empty
      )}
    </div>
  )
}
export function ResultCount<Doc>({ search, className }: Bound<Doc>) {
  const state = useSearchState(search)
  return (
    <p className={className} role="status" aria-live="polite">
      {state.isLoading
        ? 'Searching…'
        : `${state.total} result${state.total === 1 ? '' : 's'}`}
    </p>
  )
}
export function Pagination<Doc>({ search, className }: Bound<Doc>) {
  const state = useSearchState(search),
    page = Math.floor(state.offset / state.limit),
    pages = Math.max(1, Math.ceil(state.total / state.limit))
  return (
    <nav className={className} aria-label="Search pagination">
      <button
        type="button"
        disabled={page === 0 || state.isLoading}
        onClick={() => search.setPage(page - 1)}
      >
        Previous
      </button>
      <span>
        Page {page + 1} of {pages}
      </span>
      <button
        type="button"
        disabled={page + 1 >= pages || state.isLoading}
        onClick={() => search.setPage(page + 1)}
      >
        Next
      </button>
    </nav>
  )
}
