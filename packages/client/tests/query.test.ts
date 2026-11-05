/**
 * Tests for @tanstack/cms-client/query
 *
 * Key invariants:
 * 1. `cmsCollectionQueryOptions` and `cmsDocumentQueryOptions` produce query
 *    keys that share the same prefix as `createCmsCollectionOptions` (./db) and
 *    `subscribeCmsCollectionEvents` — so SSE invalidations hit both caches.
 * 2. Registry typing and unregistered fallback both compile and run.
 * 3. The `queryFn` returns correctly shaped data.
 */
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
} from 'vitest'
import { QueryClient } from '@tanstack/query-core'
import { defineCms } from '@tanstack/cms-core'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api'
import { createCmsClient } from '../src/index'
import { collectionKey } from '../src/db'
import {
  cmsCollectionQueryOptions,
  cmsDocumentQueryOptions,
} from '../src/query'

let dataDir = ''
const handler = createCmsApiHandler()

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-query-'))
  defineCms({
    dataDir,
    blockTypes: [],
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'views', label: 'Views', type: 'number' },
        ],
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

function client(auth?: string) {
  return createCmsClient({
    baseUrl: 'http://cms.test/',
    fetch: (input, init) =>
      handler(new Request(input as string, init as RequestInit)),
    getAuthHeader: () => auth,
  })
}

// ---------------------------------------------------------------------------
// Key alignment: ./query keys MUST equal ./db keys
// ---------------------------------------------------------------------------

describe('key alignment between ./query and ./db', () => {
  // `./query`, `./db`, and `subscribeCmsCollectionEvents` all derive their key
  // from the shared `collectionKey` helper (src/keys.ts), so one invalidation
  // hits every cache. `./db`'s CollectionConfig does not surface its queryKey as
  // a property, so alignment is asserted here against the shared helper directly.
  it('cmsCollectionQueryOptions key === collectionKey helper', () => {
    const cms = client()
    const queryOptions = cmsCollectionQueryOptions(cms, 'post')
    expect(queryOptions.queryKey).toEqual(collectionKey(cms, 'post'))
  })

  it('two different clients produce different keys for the same collection', () => {
    const cms1 = client()
    const cms2 = client()
    const key1 = cmsCollectionQueryOptions(cms1, 'post').queryKey
    const key2 = cmsCollectionQueryOptions(cms2, 'post').queryKey
    expect(key1).not.toEqual(key2)
  })

  it('cmsDocumentQueryOptions key starts with the collection key prefix', () => {
    const cms = client()
    const colKey = cmsCollectionQueryOptions(cms, 'post').queryKey
    const docKey = cmsDocumentQueryOptions(cms, 'post', 'my-id').queryKey
    // Document key is a strict superset: ['cms', scope, 'post', 'my-id']
    expect(docKey.slice(0, 3)).toEqual(colKey)
    expect(docKey[3]).toBe('my-id')
  })

  it('invalidateQueries with collection key prefix invalidates all doc keys (exact: false)', async () => {
    const cms = client('Bearer editor')
    await commitDocument('post', 'a', { title: 'A', published: true })

    const qc = new QueryClient()
    const docOpts = cmsDocumentQueryOptions(cms, 'post', 'a')
    // Prime the cache
    await qc.fetchQuery(docOpts)

    const colKey = cmsCollectionQueryOptions(cms, 'post').queryKey
    await qc.invalidateQueries({ queryKey: colKey, exact: false })
    // After invalidation the query should be stale
    const query = qc.getQueryCache().find({ queryKey: docOpts.queryKey })
    expect(query?.isStale()).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// cmsCollectionQueryOptions — data shape
// ---------------------------------------------------------------------------

describe('cmsCollectionQueryOptions', () => {
  it('fetches published documents and returns id-merged rows', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })

    const cms = client() // anonymous
    const opts = cmsCollectionQueryOptions(cms, 'post')
    const data = await opts.queryFn()
    expect(data).toHaveLength(1)
    expect(data[0]).toMatchObject({ id: 'a', title: 'A' })
  })

  it('fetches all documents with an authenticated client', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })

    const cms = client('Bearer editor')
    const opts = cmsCollectionQueryOptions(cms, 'post')
    const data = await opts.queryFn()
    expect(data.map((r) => r.id).sort()).toEqual(['a', 'b'])
  })

  it('integrates with QueryClient.fetchQuery', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })

    const cms = client()
    const qc = new QueryClient()
    const data = await qc.fetchQuery(cmsCollectionQueryOptions(cms, 'post'))
    expect(data[0]).toMatchObject({ id: 'a', title: 'A' })
  })

  it('accepts an explicit type argument for unregistered collections', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    const cms = client()
    const opts = cmsCollectionQueryOptions<{ title: string }>(cms, 'post')
    const data = await opts.queryFn()
    expectTypeOf(data[0].title).toEqualTypeOf<string>()
    expect(data[0].title).toBe('A')
  })
})

// ---------------------------------------------------------------------------
// cmsDocumentQueryOptions — data shape
// ---------------------------------------------------------------------------

describe('cmsDocumentQueryOptions', () => {
  it('returns null for a missing document', async () => {
    const cms = client()
    const opts = cmsDocumentQueryOptions(cms, 'post', 'does-not-exist')
    expect(await opts.queryFn()).toBeNull()
  })

  it('returns the document when it exists', async () => {
    await commitDocument('post', 'hello', { title: 'Hello', published: true })
    const cms = client()
    const opts = cmsDocumentQueryOptions(cms, 'post', 'hello')
    const doc = await opts.queryFn()
    expect(doc).toMatchObject({ title: 'Hello' })
  })

  it('integrates with QueryClient.fetchQuery', async () => {
    await commitDocument('post', 'z', { title: 'Z', published: true })
    const cms = client()
    const qc = new QueryClient()
    const doc = await qc.fetchQuery(cmsDocumentQueryOptions(cms, 'post', 'z'))
    expect(doc).toMatchObject({ title: 'Z' })
  })
})
