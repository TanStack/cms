import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { defineCms } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  readDocument,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api'
import { createCmsClient } from '../src/index'
import type { CmsClient } from '../src/index'
import {
  createCmsCollectionOptions,
  subscribeCmsCollectionEvents,
} from '../src/db'

let dataDir = ''
const handler = createCmsApiHandler()

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-db-'))
  defineCms({
    dataDir,
    blockTypes: [],
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    },
    auth: {
      getUser: ({ request }) =>
        request.headers.get('authorization') === 'Bearer editor'
          ? { id: 'e', name: 'Ed', role: 'editor' }
          : null,
    },
  })
})

afterEach(async () => {
  await closeStore()
  rmSync(dataDir, { recursive: true, force: true })
})

function posts(auth?: string) {
  const cms = createCmsClient({
    baseUrl: 'http://cms.test/',
    fetch: (input, init) =>
      handler(new Request(input as string, init as RequestInit)),
    getAuthHeader: () => auth,
  })
  return createCollection(
    createCmsCollectionOptions<{ title: string; published?: boolean }>(
      cms,
      new QueryClient(),
      'post',
    ),
  )
}

type Call = { name: string; input: Record<string, unknown> }

function fakeCms(total: number) {
  const calls: Array<Call> = []
  const cms = {
    op: (name: string, input: Record<string, unknown>) => {
      calls.push({ name, input })
      if (name !== 'listPublishedDocuments')
        return Promise.resolve({ ok: true })
      const offset = Number(input.offset)
      const count = Math.max(0, Math.min(Number(input.limit), total - offset))
      return Promise.resolve({
        items: Array.from({ length: count }, (_, i) => ({
          id: `d${offset + i}`,
          doc: { slug: `s${offset + i}` },
        })),
        total,
      })
    },
  } as unknown as CmsClient
  return { cms, calls }
}

describe('createCmsCollectionOptions options', () => {
  it('isolates same-named collections from different clients in one QueryClient', async () => {
    const first = fakeCms(1)
    const second = fakeCms(2)
    const queryClient = new QueryClient()
    const firstOptions = createCmsCollectionOptions(
      first.cms,
      queryClient,
      'post',
    )
    const secondOptions = createCmsCollectionOptions(
      second.cms,
      queryClient,
      'post',
    )
    const rows = await Promise.all([
      createCollection(firstOptions).toArrayWhenReady(),
      createCollection(secondOptions).toArrayWhenReady(),
    ])
    expect(rows.map((items) => items.length)).toEqual([1, 2])
    expect(queryClient.getQueryCache().getAll()).toHaveLength(2)
  })
  it('pages through collections larger than one page', async () => {
    const { cms, calls } = fakeCms(1001)
    const rows = await createCollection(
      createCmsCollectionOptions(cms, new QueryClient(), 'post'),
    ).toArrayWhenReady()
    expect(rows).toHaveLength(1001)
    expect(calls.map((c) => c.input.offset)).toEqual([0, 500, 1000])
  })

  it('uses a custom key and refetch interval, and generates missing ids', async () => {
    const { cms, calls } = fakeCms(1)
    const options = createCmsCollectionOptions<{ slug: string }>(
      cms,
      new QueryClient(),
      'post',
      { getKey: (row) => String(row.slug), refetchInterval: 1000 },
    )
    const collection = createCollection(options)
    await collection.toArrayWhenReady()
    expect(collection.has('s0')).toBe(true)

    await collection.insert({ slug: 'new' } as { slug: string; id: string })
      .isPersisted.promise
    const create = calls.find((c) => c.name === 'createDoc')
    expect(create?.input).toMatchObject({
      collection: 'post',
      doc: { slug: 'new' },
    })
    expect(String(create?.input.id)).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('omits mutation handlers for read-only collections', () => {
    const { cms } = fakeCms(1)
    const explicitReadOnly = createCmsCollectionOptions(
      cms,
      new QueryClient(),
      'post',
      { readOnly: true },
    )
    expect(explicitReadOnly.onInsert).toBeUndefined()
    expect(explicitReadOnly.onUpdate).toBeUndefined()
    expect(explicitReadOnly.onDelete).toBeUndefined()

    defineCms({
      dataDir,
      blockTypes: [],
      collections: {
        docs: {
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          readOnly: true,
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
      },
    })
    const autoReadOnly = createCmsCollectionOptions(
      cms,
      new QueryClient(),
      'docs',
    )
    expect(autoReadOnly.onInsert).toBeUndefined()
    expect(autoReadOnly.onUpdate).toBeUndefined()
    expect(autoReadOnly.onDelete).toBeUndefined()
  })
})

describe('createCmsCollectionOptions', () => {
  it('loads every document for content readers, drafts included', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const rows = await posts('Bearer editor').toArrayWhenReady()
    expect(rows.map((r) => r.id).sort()).toEqual(['a', 'b'])
    expect(rows.find((r) => r.id === 'a')).toMatchObject({ title: 'A' })
  })

  it('loads only published documents anonymously', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const rows = await posts().toArrayWhenReady()
    expect(rows.map((r) => r.id)).toEqual(['a'])
  })

  it('writes through the CMS operations and publishes updates', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    const collection = posts('Bearer editor')
    await collection.toArrayWhenReady()
    const cms = createCmsClient({
      baseUrl: 'http://cms.test/',
      fetch: (input, init) =>
        handler(new Request(input as string, init as RequestInit)),
    })

    await collection.update('a', (d) => {
      d.title = 'A2'
    }).isPersisted.promise
    const live = await cms.op('getPublicDocument', { slugOrId: 'a' })
    expect(live?.doc).toMatchObject({ title: 'A2' })

    await collection.insert({ id: 'c', title: 'C', published: true })
      .isPersisted.promise
    expect(
      (await cms.op('getPublicDocument', { slugOrId: 'c' }))?.doc,
    ).toMatchObject({ title: 'C' })

    await collection.delete('c').isPersisted.promise
    expect(await cms.op('getPublicDocument', { slugOrId: 'c' })).toBeNull()
  })

  it('rejects a stale optimistic update rather than overwriting another editor', async () => {
    await commitDocument('post', 'a', { title: 'Original', published: true })
    const collection = posts('Bearer editor')
    await collection.toArrayWhenReady()
    await commitDocument('post', 'a', {
      title: 'Other editor',
      published: true,
    })
    await expect(
      collection.update('a', (doc) => {
        doc.title = 'Stale edit'
      }).isPersisted.promise,
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await readDocument('post', 'a'))?.title).toBe('Other editor')
  })

  it('streams SSE events from /api/cms/v1/events and invalidates queryClient in live mode', async () => {
    const queryClient = new QueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const cms = createCmsClient({
      baseUrl: 'http://cms.test/',
      fetch: (input, init) =>
        handler(new Request(input as string, init as RequestInit)),
      getAuthHeader: () => 'Bearer editor',
    })

    const received: Array<{ event: string; collection: string; id: string }> =
      []
    const unsub = subscribeCmsCollectionEvents(cms, queryClient, 'post', {
      onEvent: (ev) => received.push(ev),
    })

    // Allow the SSE stream reader to start
    await new Promise((r) => setTimeout(r, 20))

    await commitDocument('post', 'live-1', {
      title: 'Live Post',
      published: true,
    })

    // Wait for the event frame to flush through the ReadableStream
    await new Promise((r) => setTimeout(r, 30))
    unsub()

    expect(received.length).toBeGreaterThanOrEqual(1)
    expect(received[0]).toMatchObject({
      collection: 'post',
      id: 'live-1',
    })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['cms', expect.any(String), 'post'],
    })
  })

  it('guards live SSE subscription during SSR, deduplicates per (queryClient, collection) in browser, and cleans up via unsubscribe()', async () => {
    let sseFetchCount = 0
    const cms = createCmsClient({
      baseUrl: 'http://cms.test/',
      fetch: (input, init) => {
        if (String(input).includes('/api/cms/v1/events')) {
          sseFetchCount++
        }
        return handler(new Request(input as string, init as RequestInit))
      },
      getAuthHeader: () => 'Bearer editor',
    })

    const qc = new QueryClient()
    // In Node test environment (typeof window === 'undefined'), live: true does not open SSE
    const ssrOpts = createCmsCollectionOptions(cms, qc, 'post', { live: true })
    await new Promise((r) => setTimeout(r, 15))
    expect(sseFetchCount).toBe(0)
    expect(ssrOpts.unsubscribe).toBeUndefined()

    // Simulate browser environment (window defined)
    const g = globalThis as Record<string, unknown>
    g.window = {}
    try {
      const opts1 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      const opts2 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(1)
      expect(opts1.unsubscribe).toBeTypeOf('function')
      expect(opts2.unsubscribe).toBeTypeOf('function')
      expect(opts2.unsubscribe).not.toBe(opts1.unsubscribe)

      opts1.unsubscribe?.()
      opts1.unsubscribe?.()
      const opts3 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(1)

      opts2.unsubscribe?.()
      opts3.unsubscribe?.()
      const opts4 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(2)
      opts4.unsubscribe?.()
    } finally {
      delete g.window
    }
  })

  it('reconnects a disconnected event stream and refetches missed changes', async () => {
    let calls = 0
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const cms = createCmsClient({
      baseUrl: 'http://cms.test',
      fetch: async () => {
        calls++
        return new Response(
          new ReadableStream({
            start(controller) {
              if (calls === 1) controller.close()
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    })
    const stop = subscribeCmsCollectionEvents(cms, queryClient, 'post', {
      retryDelay: 1,
    })
    try {
      await vi.waitFor(() => expect(calls).toBe(2))
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ['cms', expect.any(String), 'post'],
      })
    } finally {
      stop()
    }
  })
})
