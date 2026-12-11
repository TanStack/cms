import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest'
import { QueryClient } from '@tanstack/query-core'
import { createCollection, createLiveQueryCollection } from '@tanstack/db'
import type { CollectionConfig } from '@tanstack/db'
import { defineCms } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  systemContext,
  getAs,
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
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    ],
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
      if (name !== 'list')
        return Promise.resolve({ ok: true, state: { changeSet: null } })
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
  it('recovers a failed initial live query by reloading it', async () => {
    let fail = true
    const cms = {
      op: async () => {
        if (fail) throw new Error('temporarily unavailable')
        return { items: [{ id: 'a', doc: { title: 'Recovered' } }], total: 1 }
      },
    } as unknown as CmsClient
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const source = createCollection(
      createCmsCollectionOptions<{ title: string }>(cms, queryClient, 'post'),
    )
    const query = createLiveQueryCollection((q) => q.from({ post: source }))
    try {
      await expect(query.preload()).rejects.toThrow()
      expect(query.status).toBe('error')
      fail = false
      await source.utils.refetch({ throwOnError: true })
      expect(query.status).toBe('error')
      expect(source.status).toBe('error')
      await query.reload()
      expect(query.status).toBe('ready')
      expect(query.toArray).toEqual([
        expect.objectContaining({ id: 'a', title: 'Recovered' }),
      ])
    } finally {
      await query.cleanup()
      await source.cleanup()
      queryClient.clear()
    }
  })

  it('reports a successful write even if the following refresh fails, and recovers on retry', async () => {
    let failRead = false
    let saves = 0
    const cms = {
      op: async (name: string) => {
        if (name === 'save') {
          saves++
          failRead = true
          return { state: { changeSet: null } }
        }
        if (failRead) throw new Error('read unavailable')
        return {
          items: saves ? [{ id: 'a', doc: { title: 'Saved' } }] : [],
          total: saves,
        }
      },
    } as unknown as CmsClient
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const collection = createCollection(
      createCmsCollectionOptions<{ title: string }>(cms, queryClient, 'post'),
    )
    await collection.toArrayWhenReady()

    await expect(
      collection.insert({ id: 'a', title: 'Saved' }).when('settled'),
    ).resolves.toBeDefined()
    expect(saves).toBe(1)
    expect(queryClient.getQueryCache().getAll()[0]?.state.error).toBeInstanceOf(
      Error,
    )
    expect(collection.health.hasErrors).toBe(true)

    failRead = false
    await collection.utils.refetch({ throwOnError: true })
    expect(collection.get('a')).toMatchObject({ title: 'Saved' })
    expect(collection.health.hasErrors).toBe(false)
    expect(saves).toBe(1)
    await collection.cleanup()
  })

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

    await collection
      .insert({ slug: 'new' } as { slug: string; id: string })
      .when('settled')
    const create = calls.find((c) => c.name === 'save')
    expect(create?.input).toMatchObject({
      collection: 'post',
      create: true,
      doc: { slug: 'new' },
    })
    expect(String(create?.input.id)).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('reports a write left for review through onStaged, but not a draft', async () => {
    const sources: Array<string | null> = ['review', 'draft']
    const cms = {
      op: (name: string) => {
        if (name === 'list') return Promise.resolve({ items: [], total: 0 })
        const source = sources.shift()
        return Promise.resolve({
          state: { changeSet: source ? { id: `cs-${source}`, source } : null },
        })
      },
    } as unknown as CmsClient
    const onStaged = vi.fn()
    const collection = createCollection(
      createCmsCollectionOptions<{ title: string }>(
        cms,
        new QueryClient(),
        'post',
        { onStaged },
      ),
    )
    await collection.toArrayWhenReady()
    await collection.insert({ id: 'a', title: 'A' }).when('settled')
    await collection.insert({ id: 'b', title: 'B' }).when('settled')
    expect(onStaged.mock.calls).toEqual([[{ id: 'a', pendingId: 'cs-review' }]])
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
      collections: [
        {
          name: 'docs',
          label: 'Docs',
          titleField: 'title',
          readOnly: true,
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
      ],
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

    await collection
      .update('a', (d) => {
        d.title = 'A2'
      })
      .when('settled')
    const live = await cms.get({ collection: 'post', id: 'a' })
    expect(live?.doc).toMatchObject({ title: 'A2' })
    expect(collection.get('a')).toMatchObject({ title: 'A2' })

    await collection
      .insert({ id: 'c', title: 'C', published: true })
      .when('settled')
    expect((await cms.get({ collection: 'post', id: 'c' }))?.doc).toMatchObject(
      { title: 'C' },
    )
    expect(collection.get('c')).toMatchObject({ title: 'C' })

    await collection.delete('c').when('settled')
    expect(await cms.get({ collection: 'post', id: 'c' })).toBeNull()
    expect(collection.get('c')).toBeUndefined()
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
      collection
        .update('a', (doc) => {
          doc.title = 'Stale edit'
        })
        .when('settled'),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Other editor')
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
      event: 'document.created',
      collection: 'post',
      id: 'live-1',
    })
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['cms', expect.any(String), 'post'],
    })
  })

  it('no longer staples unsubscribe on the options object; SSR guard prevents SSE eagerly', async () => {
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

    // SSR: window is undefined — no SSE should be opened, no unsubscribe property
    const ssrOpts = createCmsCollectionOptions(cms, qc, 'post', { live: true })
    await new Promise((r) => setTimeout(r, 15))
    expect(sseFetchCount).toBe(0)
    // The new design never staples unsubscribe; lifecycle is sync-owned
    expect(
      (ssrOpts as unknown as Record<string, unknown>).unsubscribe,
    ).toBeUndefined()

    // Initialize the embedded Postgres (PGlite) store on the Node path before
    // faking `window`. PGlite switches to browser mode when `window` exists and
    // then calls browser-only globals (e.g. `window.encodeURIComponent`) that a
    // fake window lacks; pre-caching the instance here keeps it on the Node
    // path for the server-side handler this test drives in-process.
    await commitDocument('post', 'warm', { title: 'Warm', published: true })

    // Simulate browser environment (a Location is needed by URL resolution
    // once the live sync/SSE path runs).
    const g = globalThis as Record<string, unknown>
    g.window = { location: new URL('http://cms.test/') }
    const live: Array<{ cleanup: () => Promise<void> }> = []
    try {
      const opts1 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      const opts2 = createCmsCollectionOptions(cms, qc, 'post', { live: true })
      // SSE is NOT opened eagerly — only when sync starts (createCollection triggers it)
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(0)

      // No unsubscribe stapled onto the options
      expect(
        (opts1 as unknown as Record<string, unknown>).unsubscribe,
      ).toBeUndefined()
      expect(
        (opts2 as unknown as Record<string, unknown>).unsubscribe,
      ).toBeUndefined()

      // Once a collection is created and preloads it triggers sync → SSE opens
      const col1 = createCollection(opts1)
      live.push(col1)
      await col1.toArrayWhenReady()
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(1)

      // A second collection for the same (cms, qc, collection) reuses the connection
      const col2 = createCollection(opts2)
      live.push(col2)
      await col2.toArrayWhenReady()
      await new Promise((r) => setTimeout(r, 15))
      expect(sseFetchCount).toBe(1) // still only 1 — ref-counted
    } finally {
      // Stop the live collections' sync/SSE before teardown so no late store
      // read races afterEach's closeStore()/rmSync.
      await Promise.all(live.map((c) => c.cleanup()))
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

// ---------------------------------------------------------------------------
// Registry typing for createCmsCollectionOptions
// ---------------------------------------------------------------------------

describe('createCmsCollectionOptions registry typing', () => {
  it('never staples unsubscribe onto the options (lifecycle is sync-owned)', () => {
    const { cms } = (() => {
      const fakeCmsInst = {
        op: (name: string) => {
          if (name !== 'list') return Promise.resolve({ ok: true })
          return Promise.resolve({ items: [], total: 0 })
        },
        fetch: () => Promise.resolve(new Response()),
        call: () => Promise.resolve(),
        collection: () => ({}),
        cacheScope: undefined,
      } as unknown as CmsClient
      return { cms: fakeCmsInst }
    })()

    const qc = new QueryClient()
    const opts = createCmsCollectionOptions(cms, qc, 'post', { live: false })
    // No unsubscribe should be stapled
    expect(
      (opts as unknown as Record<string, unknown>).unsubscribe,
    ).toBeUndefined()

    const liveOpts = createCmsCollectionOptions(cms, qc, 'post', { live: true })
    // Even with live: true (SSR, window undefined) — no unsubscribe
    expect(
      (liveOpts as unknown as Record<string, unknown>).unsubscribe,
    ).toBeUndefined()
  })

  it('type-level: infers RegisteredDoc row type for a registered collection', () => {
    // This test is type-level only. The arrow function is never executed.
    const cms = createCmsClient({ baseUrl: 'http://x' })
    const qc = new QueryClient()
    expectTypeOf(() => {
      // The collection row should be typed as RegisteredDoc<'post'> & { id: string }
      // which from the Register augmentation in register.test.ts has { title, views }
      const opts = createCmsCollectionOptions(cms, qc, 'post')
      type Row =
        typeof opts extends CollectionConfig<infer R, any, any, any> ? R : never
      expectTypeOf<Row>().toHaveProperty('id')
      expectTypeOf<Row>().toHaveProperty('title')
    }).toBeFunction()
  })

  it('explicit T overload compiles and infers correctly', () => {
    const { cms } = (() => {
      const fakeCmsInst = {
        op: () => Promise.resolve({ items: [], total: 0 }),
        fetch: () => Promise.resolve(new Response()),
        call: () => Promise.resolve(),
        collection: () => ({}),
        cacheScope: undefined,
      } as unknown as CmsClient
      return { cms: fakeCmsInst }
    })()

    const qc = new QueryClient()
    // Explicit T on an arbitrary string — should not error
    const opts = createCmsCollectionOptions<{ slug: string }>(
      cms,
      qc,
      'any-collection',
    )
    type Row =
      typeof opts extends CollectionConfig<infer R, any, any, any> ? R : never
    expectTypeOf<Row>().toHaveProperty('slug')
    expect(opts).toBeDefined()
  })
})
