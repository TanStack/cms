import { expect, it, vi } from 'vitest'
import { createFetchTransport, createSearchClient } from '../src/index'

it('sends one typed request over the injected transport', async () => {
  const transport = vi.fn(async () => ({
    hits: ['a'],
    total: 1,
    facetCounts: {},
  }))
  const client = createSearchClient({ transport })
  const signal = new AbortController().signal
  expect(await client.search({ text: 'warm' }, signal)).toEqual({
    hits: ['a'],
    total: 1,
    facetCounts: {},
  })
  expect(transport).toHaveBeenCalledWith({ text: 'warm' }, signal)
})
it('posts JSON, propagates abort, and surfaces HTTP status', async () => {
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ hits: [], total: 0, facetCounts: {} })),
  )
  const transport = createFetchTransport({
    endpoint: '/search',
    fetch,
    headers: { 'x-custom': 'yes' },
  })
  const signal = new AbortController().signal
  await transport({ filter: { field: 'vendor', eq: 'A' } }, signal)
  expect(fetch).toHaveBeenCalledWith(
    '/search',
    expect.objectContaining({
      method: 'POST',
      signal,
      body: '{"filter":{"field":"vendor","eq":"A"}}',
    }),
  )
  fetch.mockResolvedValueOnce(new Response('', { status: 403 }))
  await expect(transport({})).rejects.toMatchObject({ status: 403 })
})
