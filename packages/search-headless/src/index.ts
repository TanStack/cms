import { Store } from '@tanstack/store'
import type {
  Filter,
  FilterValue,
  SearchRequest,
  SearchResult,
  SearchSort,
} from '@tanstack/search-core'

export type * from '@tanstack/search-core'
export { Store } from '@tanstack/store'

export interface SearchState<Doc> extends SearchRequest, SearchResult<Doc> {
  text: string
  limit: number
  offset: number
  isLoading: boolean
  error: Error | null
}
export interface SearchOptions<Doc> {
  facets?: ReadonlyArray<string>
  initial?: SearchRequest
  query: (
    request: SearchRequest,
    signal?: AbortSignal,
  ) => Promise<SearchResult<Doc>>
  /** Delay text requests; structured changes query on the next microtask. */
  debounceMs?: number
}
export interface SearchStore<Doc> {
  /**
   * The TanStack `@tanstack/store` instance backing this search. Subscribe with
   * selectors (e.g. `@tanstack/react-store`'s `useStore(search.store, selector)`)
   * for selector-level re-renders. Treat its state as read-only; drive changes
   * through the command methods below.
   */
  readonly store: Store<SearchState<Doc>>
  getSnapshot: () => SearchState<Doc>
  getServerSnapshot: () => SearchState<Doc>
  subscribe: (listener: () => void) => () => void
  getRequest: () => SearchRequest
  getQueryFilter: () => Filter | undefined
  clearQueryFilter: () => void
  getSelections: () => Array<{ field: string; filter: Filter }>
  refresh: () => Promise<void>
  setFilter: (filter?: Filter) => void
  setText: (text: string) => void
  setSort: (sort: SearchSort) => void
  setPage: (page: number) => void
  setLimit: (limit: number) => void
  toggleFacet: (field: string, value: FilterValue) => void
  setPrefix: (field: string, prefix?: string) => void
  setRange: (field: string, range: { min?: number; max?: number }) => void
  removeFacet: (field: string) => void
  clearFacets: () => void
  cancel: () => void
  dispose: () => void
}
export function createSearchStore<Doc>(
  options: SearchOptions<Doc>,
): SearchStore<Doc> {
  const clone = <T>(value: T): T => structuredClone(value)
  const initialState: SearchState<Doc> = {
    ...clone(options.initial ?? {}),
    text: options.initial?.text ?? '',
    facets: options.facets ?? options.initial?.facets ?? [],
    limit: options.initial?.limit ?? 20,
    offset: options.initial?.offset ?? 0,
    hits: [],
    facetCounts: {},
    total: 0,
    isLoading: false,
    error: null,
  }
  // TanStack-standard subscribable store with selector support. Reads go through
  // `store.state`; every mutation flows through `publish` -> `store.setState`.
  const store = new Store<SearchState<Doc>>(initialState)
  const serverState = initialState
  // Base constraints stay separate from the independently removable facet selections.
  let baseFilter = store.state.filter
  const selections = new Map<string, Filter>()
  let controller: AbortController | undefined
  let version = 0,
    scheduled = 0,
    disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function publish(patch: Partial<SearchState<Doc>>) {
    store.setState((prev) => ({ ...prev, ...patch }))
  }
  function request(): SearchRequest {
    const state = store.state
    return clone({
      text: state.text,
      filter: state.filter,
      facets: state.facets,
      sort: state.sort,
      limit: state.limit,
      offset: state.offset,
    })
  }
  async function refresh(): Promise<void> {
    if (disposed) return
    if (timer !== undefined) clearTimeout(timer)
    scheduled++
    controller?.abort()
    controller = new AbortController()
    const active = controller,
      revision = ++version
    const input = request()
    publish({ isLoading: true, error: null })
    try {
      const result = await options.query(input, active.signal)
      if (!disposed && revision === version)
        publish({ ...result, isLoading: false })
    } catch (error) {
      if (!disposed && revision === version)
        publish({
          isLoading: false,
          error: error instanceof Error ? error : new Error(String(error)),
        })
    }
  }
  function schedule(delay = 0) {
    if (disposed) return
    version++ // Invalidate a response as soon as the state changes, before debounce.
    controller?.abort()
    if (timer !== undefined) clearTimeout(timer)
    const revision = ++scheduled
    const run = () => {
      if (!disposed && revision === scheduled) void refresh()
    }
    if (delay > 0) timer = setTimeout(run, delay)
    else queueMicrotask(run)
  }
  function setSelection(field: string, filter?: Filter) {
    if (disposed) return
    if (filter) selections.set(field, clone(filter))
    else selections.delete(field)
    const children = [
      ...(baseFilter ? [baseFilter] : []),
      ...selections.values(),
    ]
    publish({
      filter: children.length ? { and: children } : undefined,
      offset: 0,
      error: null,
    })
    schedule()
  }
  return {
    store,
    getSnapshot: () => store.state,
    getServerSnapshot: () => serverState,
    subscribe(listener: () => void) {
      if (disposed) return () => {}
      // Adapt `@tanstack/store`'s value-callback + Subscription shape to the
      // no-arg listener / unsubscribe-function contract existing callers expect.
      const subscription = store.subscribe(() => listener())
      return () => subscription.unsubscribe()
    },
    getRequest: request,
    getQueryFilter: () => (baseFilter ? clone(baseFilter) : undefined),
    clearQueryFilter() {
      if (disposed) return
      baseFilter = undefined
      const children = [...selections.values()]
      publish({
        filter: children.length ? { and: children } : undefined,
        offset: 0,
      })
      schedule()
    },
    getSelections: () =>
      [...selections].map(([field, filter]) => ({
        field,
        filter: clone(filter),
      })),
    refresh,
    setFilter(filter?: Filter) {
      if (disposed) return
      baseFilter = filter ? clone(filter) : undefined
      selections.clear()
      publish({ filter: clone(baseFilter), offset: 0 })
      schedule()
    },
    setText(text: string) {
      if (!disposed) {
        publish({ text, offset: 0 })
        schedule(options.debounceMs ?? 150)
      }
    },
    setSort(sort: SearchSort) {
      if (!disposed) {
        publish({ sort: clone(sort), offset: 0 })
        schedule()
      }
    },
    setPage(page: number) {
      if (!Number.isInteger(page) || page < 0)
        throw new Error('Page must be a non-negative integer')
      if (!disposed) {
        publish({ offset: page * store.state.limit })
        schedule()
      }
    },
    setLimit(limit: number) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
        throw new Error('Limit must be between 1 and 1000')
      if (!disposed) {
        publish({ limit, offset: 0 })
        schedule()
      }
    },
    toggleFacet(field: string, value: FilterValue) {
      const previous = selections.get(field)
      const values = previous && 'in' in previous ? previous.in : []
      const next = values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value]
      setSelection(field, next.length ? { field, in: next } : undefined)
    },
    setPrefix(field: string, prefix?: string) {
      setSelection(field, prefix ? { field, prefix } : undefined)
    },
    setRange(field: string, range: { min?: number; max?: number }) {
      const bounds = Object.fromEntries(
        Object.entries(range).filter(([, value]) => value !== undefined),
      )
      setSelection(
        field,
        Object.keys(bounds).length ? { field, range: bounds } : undefined,
      )
    },
    removeFacet(field: string) {
      setSelection(field)
    },
    clearFacets() {
      if (disposed) return
      selections.clear()
      publish({ filter: clone(baseFilter), offset: 0 })
      schedule()
    },
    cancel() {
      version++
      scheduled++
      controller?.abort()
      if (timer !== undefined) clearTimeout(timer)
      if (!disposed) publish({ isLoading: false })
    },
    dispose() {
      disposed = true
      version++
      scheduled++
      controller?.abort()
      if (timer !== undefined) clearTimeout(timer)
    },
  }
}

/** @deprecated Use `createSearchStore`. Renamed to match the SearchStore type and TanStack createNNN convention; removed before 1.0. */
export function createSearch<Doc>(
  options: SearchOptions<Doc>,
): SearchStore<Doc> {
  return createSearchStore(options)
}

// ---- Transport (D10: folded in from the former @tanstack/search-client) -----
// A `SearchTransport` is how a client search reaches the server; the default
// `createFetchTransport` POSTs the request as JSON. Kept here so there is no
// pass-through package between the headless store and its transport.

export type SearchTransport<Doc> = (
  request: SearchRequest,
  signal?: AbortSignal,
) => Promise<SearchResult<Doc>>
export interface SearchClientOptions<Doc> {
  transport: SearchTransport<Doc>
}
export interface SearchClient<Doc> {
  search: (
    request?: SearchRequest,
    signal?: AbortSignal,
  ) => Promise<SearchResult<Doc>>
}
export function createSearchClient<Doc>(
  options: SearchClientOptions<Doc>,
): SearchClient<Doc> {
  return {
    search: (request: SearchRequest = {}, signal?: AbortSignal) =>
      options.transport(request, signal),
  }
}
export class SearchHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'SearchHttpError'
  }
}
export interface FetchTransportOptions {
  endpoint: string
  fetch?: typeof fetch
  headers?: HeadersInit
}
export function createFetchTransport<Doc>(
  options: FetchTransportOptions,
): SearchTransport<Doc> {
  return async (request, signal) => {
    const headers = new Headers(options.headers)
    headers.set('content-type', 'application/json')
    const response = await (options.fetch ?? globalThis.fetch)(
      options.endpoint,
      { method: 'POST', headers, body: JSON.stringify(request), signal },
    )
    if (!response.ok)
      throw new SearchHttpError(
        response.status,
        `Search request failed (${response.status})`,
      )
    return (await response.json()) as SearchResult<Doc>
  }
}
