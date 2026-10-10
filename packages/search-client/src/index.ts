import type { SearchRequest, SearchResult } from '@tanstack/search-core'

export type SearchTransport<Doc> = (
  request: SearchRequest,
  signal?: AbortSignal,
) => Promise<SearchResult<Doc>>
export function createSearchClient<Doc>(options: {
  transport: SearchTransport<Doc>
}) {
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
export function createFetchTransport<Doc>(options: {
  endpoint: string
  fetch?: typeof fetch
  headers?: HeadersInit
}): SearchTransport<Doc> {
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
