import { describe, expect, it } from 'vitest'
import {
  SearchHttpError,
  createFetchTransport,
  createSearchClient,
} from '../src/index'
import type { SearchResult } from '../src/index'

describe('transport (folded from search-client, D10)', () => {
  const result: SearchResult<{ id: string }> = {
    hits: [{ id: 'a', doc: { id: 'a' } }],
    total: 1,
    facets: {},
  } as SearchResult<{ id: string }>

  it('createSearchClient delegates to its transport, defaulting the request', async () => {
    let seen: unknown
    const client = createSearchClient<{ id: string }>({
      transport: (request) => {
        seen = request
        return Promise.resolve(result)
      },
    })
    expect(await client.search()).toBe(result)
    expect(seen).toEqual({})
    await client.search({ text: 'q' })
    expect(seen).toEqual({ text: 'q' })
  })

  it('createFetchTransport POSTs the request as JSON and returns the result', async () => {
    let captured: { url: string; init: RequestInit } | undefined
    const transport = createFetchTransport<{ id: string }>({
      endpoint: '/api/search',
      fetch: ((url: string, init: RequestInit) => {
        captured = { url, init }
        return Promise.resolve(
          new Response(JSON.stringify(result), { status: 200 }),
        )
      }) as typeof fetch,
    })
    const out = await transport({ text: 'hi' })
    expect(out).toEqual(result)
    expect(captured?.url).toBe('/api/search')
    expect(captured?.init.method).toBe('POST')
    expect(JSON.parse(String(captured?.init.body))).toEqual({ text: 'hi' })
  })

  it('createFetchTransport throws SearchHttpError on a non-ok response', async () => {
    const transport = createFetchTransport<{ id: string }>({
      endpoint: '/api/search',
      fetch: (() =>
        Promise.resolve(new Response('nope', { status: 503 }))) as typeof fetch,
    })
    await expect(transport({})).rejects.toBeInstanceOf(SearchHttpError)
    await expect(transport({})).rejects.toMatchObject({ status: 503 })
  })
})
