import { describe, expect, it } from 'vitest'
import { Pool } from 'pg'
import { CmsError, defineCms, runWithCmsConfig } from '@tanstack/cms-core'
import {
  commitDocument,
  deleteDocument,
  stageWrite,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { sqliteStorage } from '@tanstack/cms-core/storage'
import {
  LATEST_POSTGRES_SCHEMA_VERSION as LATEST,
  POSTGRES_MIGRATIONS,
  createPostgresStorage,
} from '../src'
import type { PostgresOps } from '../src'
import {
  createStorage,
  index,
  newPrefix,
  now,
  pool,
  readyStorage,
  url,
} from './helpers'

it('validates configuration without opening a connection', () => {
  expect(() => createPostgresStorage({})).toThrow('connectionString')
  for (const prefix of [
    'bad-name',
    'x;DROP TABLE documents',
    'X_',
    '',
    'x'.repeat(33),
  ]) {
    expect(() =>
      createPostgresStorage({ connectionString: 'unused', prefix }),
    ).toThrow('prefix')
  }
  let reads = 0
  const storage = createPostgresStorage({
    connectionString: () => {
      reads++
      return 'unused'
    },
  })
  expect(storage.name).toBe('postgres')
  expect(reads).toBe(0)
  expect(() =>
    createPostgresStorage({
      connectionString: 'unused',
      acquisitionTimeoutMs: 0,
    }),
  ).toThrow('positive')
})

describe.skipIf(!url)('Postgres integrity and transactions', () => {
  it('escapes DDL constants and literal searches with nondefault host string settings', async () => {
    const s = createPostgresStorage({
      connectionString: url,
      prefix: newPrefix(),
      poolOptions: { options: '-c standard_conforming_strings=off' },
    })
    const collection = "post\\'; SELECT 1; --"
    try {
      await s.init()
      await s.ensureUniqueIndexes([{ collection, field: 'slug' }])
      await s.putDocument(
        {
          collection,
          id: 'a',
          doc: { slug: 'same', body: 'back\\slash 100%' } as never,
          updatedAt: now,
        },
        index('back\\slash 100%'),
      )
      expect(
        (
          await s.queryDocuments({
            collections: [collection],
            search: 'back\\slash',
          })
        ).total,
      ).toBe(1)
      expect(
        await s.count(collection, {
          where: [{ field: 'body', op: 'contains', value: '100%' }],
        }),
      ).toBe(1)
      await expect(
        s.putDocument(
          { collection, id: 'b', doc: { slug: 'same' }, updatedAt: now },
          index('B'),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    } finally {
      await s.close()
    }
  })

  it('cascades revisions, pending changes, and document events through SQL FKs', async () => {
    const prefix = newPrefix()
    const s = createStorage(prefix)
    await s.init()
    for (const collection of ['post', 'page']) {
      await s.putDocument(
        { collection, id: 'a', doc: { title: 'A' }, updatedAt: now },
        index('A'),
      )
      await s.insertRevision({
        id: `rev-${collection}`,
        collection,
        docId: 'a',
        revision: 1,
        doc: { title: 'A' },
        actor: 'human',
        createdAt: now,
      })
      await s.putPending({
        id: `pending-${collection}`,
        collection,
        docId: 'a',
        type: 'update',
        before: { title: 'A' },
        after: { title: 'B' },
        actor: 'agent',
        source: 'agent',
        createdAt: now,
      })
      await s.insertOutboxEvent({
        id: `event-${collection}`,
        collection,
        docId: 'a',
        event: 'change',
        payload: {},
        createdAt: now,
      })
    }
    // Bypass all engine/adapter cleanup: PostgreSQL itself must cascade.
    await pool?.query(
      `DELETE FROM "${prefix}documents" WHERE collection = 'post' AND id = 'a'`,
    )
    expect(await s.listRevisions('post', 'a')).toEqual([])
    expect(await s.getPendingFor('post', 'a')).toBeNull()
    expect(await s.listOutboxEvents({ collection: 'post' })).toEqual([])
    expect(await s.listRevisions('page', 'a')).toHaveLength(1)
    expect(await s.getPendingFor('page', 'a')).not.toBeNull()
    expect(await s.listOutboxEvents({ collection: 'page' })).toHaveLength(1)
    await expect(
      s.insertRevision({
        id: 'orphan',
        collection: 'post',
        docId: 'missing',
        revision: 1,
        doc: {},
        actor: 'human',
        createdAt: now,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('supports pending creates, attaches them when committed, and retains delete events', async () => {
    const s = await readyStorage()
    await s.putPending({
      id: 'p',
      collection: 'post',
      docId: 'new',
      type: 'create',
      before: null,
      after: { title: 'New' },
      actor: 'agent',
      source: 'agent',
      createdAt: now,
    })
    expect(await s.listPendingCreates('post')).toHaveLength(1)
    await s.putDocument(
      { collection: 'post', id: 'new', doc: { title: 'New' }, updatedAt: now },
      index('New'),
    )
    expect(await s.listPendingCreates('post')).toEqual([])
    await s.deleteDocument('post', 'new')
    expect(await s.getPending('p')).toBeNull()
    await s.insertOutboxEvent({
      id: 'delete',
      collection: 'post',
      docId: 'new',
      event: 'delete',
      payload: {},
      createdAt: now,
    })
    expect(
      await s.listOutboxEvents({ collection: 'post', docId: 'new' }),
    ).toHaveLength(1)
    await expect(
      s.putPending({
        id: 'orphan',
        collection: 'post',
        docId: 'missing',
        type: 'update',
        before: {},
        after: {},
        actor: 'a',
        source: 'agent',
        createdAt: now,
      }),
    ).rejects.toBeInstanceOf(CmsError)
  })

  it('rolls back documents, revisions, events, and base-adapter calls together', async () => {
    const s = await readyStorage()
    await expect(
      s.transact(async (tx) => {
        await tx.putDocument(
          { collection: 'post', id: 'a', doc: { title: 'A' }, updatedAt: now },
          index('A'),
        )
        await tx.insertRevision({
          id: 'r',
          collection: 'post',
          docId: 'a',
          revision: 1,
          doc: { title: 'A' },
          actor: 'human',
          createdAt: now,
        })
        await tx.insertOutboxEvent({
          id: 'e',
          collection: 'post',
          docId: 'a',
          event: 'change',
          payload: {},
          createdAt: now,
        })
        await s.setMeta('inside', 'yes')
        throw new Error('abort')
      }),
    ).rejects.toThrow('abort')
    expect(await s.getDocument('post', 'a')).toBeNull()
    expect(await s.listRevisions('post', 'a')).toEqual([])
    expect(await s.listOutboxEvents()).toEqual([])
    expect(await s.getMeta('inside')).toBeNull()
  })

  it('uses savepoints for nested transactions and rejects escaped transaction handles', async () => {
    const s = await readyStorage()
    let escaped: PostgresOps | undefined
    await s.transact(async (tx) => {
      escaped = tx
      await tx.setMeta('outer', 'yes')
      await expect(
        s.transact(async (nested) => {
          await nested.setMeta('inner', 'no')
          throw new Error('inner abort')
        }),
      ).rejects.toThrow('inner abort')
      expect(await tx.getMeta('outer')).toBe('yes')
      expect(await tx.getMeta('inner')).toBeNull()
      await tx.transact(async (nested) => {
        await nested.setMeta('committed', 'yes')
      })
    })
    expect(await s.getMeta('committed')).toBe('yes')
    await expect(escaped?.getMeta('outer')).rejects.toThrow('no longer active')
    await expect(
      s.transact(async (tx) => {
        await tx.transact(async (nested) => {
          await nested.setMeta('rolled-back', 'yes')
        })
        throw new Error('outer abort')
      }),
    ).rejects.toThrow('outer abort')
    expect(await s.getMeta('rolled-back')).toBeNull()
  })

  it('recovers from database errors only inside savepoints and detects swallowed transaction failures', async () => {
    const s = await readyStorage()
    const event = {
      id: 'same',
      event: 'custom',
      documentScoped: false,
      payload: {},
      createdAt: now,
    }
    await s.insertOutboxEvent(event)
    await s.transact(async (tx) => {
      await expect(
        tx.transact(async (nested) => {
          await nested.insertOutboxEvent(event)
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await tx.setMeta('recovered', 'yes')
    })
    expect(await s.getMeta('recovered')).toBe('yes')
    await expect(
      s.transact(async (tx) => {
        await tx.setMeta('aborted', 'yes')
        await expect(tx.insertOutboxEvent(event)).rejects.toMatchObject({
          code: 'CONFLICT',
        })
      }),
    ).rejects.toThrow('transaction was aborted')
    expect(await s.getMeta('aborted')).toBeNull()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await s.transact(async (tx) => {
      const nested = tx.transact(async () => {
        await gate
      })
      try {
        await expect(tx.transact(async () => {})).rejects.toThrow('Overlapping')
      } finally {
        release()
        await nested
      }
      await expect(s.close()).rejects.toThrow('inside a transaction')
    })
    await expect(
      s.insertOutboxEvent({
        ...event,
        id: 'missing-scope',
        documentScoped: true,
      }),
    ).rejects.toThrow('require collection')
    expect(
      await s.listOutboxEvents({ dueAt: '2025-01-01T00:00:00.000Z', limit: 1 }),
    ).toEqual([])
    await s.deleteOutboxEvent(event.id)
    expect(await s.listOutboxEvents()).toEqual([])
  })

  it('allows independent writers concurrently and serializes writers of the same document across adapters', async () => {
    const prefix = newPrefix()
    const first = createStorage(prefix)
    const second = createStorage(prefix)
    await first.init()
    await second.init()
    await first.putDocument(
      {
        collection: 'post',
        id: 'a',
        doc: { rank: 0 } as never,
        updatedAt: now,
      },
      index('A'),
    )
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 ? first : second).transact(async (tx) => {
          const row = await tx.getDocument('post', 'a')
          await tx.putDocument(
            {
              collection: 'post',
              id: 'a',
              doc: { rank: Number(row?.doc.rank) + 1 } as never,
              updatedAt: now,
            },
            index('A'),
          )
        }),
      ),
    )
    expect((await first.getDocument('post', 'a'))?.doc.rank).toBe(10)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let signal: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      signal = resolve
    })
    const held = first.transact(async (tx) => {
      await tx.getDocument('post', 'a')
      signal()
      await gate
    })
    await started
    try {
      await second.transact(async (tx) => {
        await tx.putDocument(
          { collection: 'post', id: 'b', doc: {}, updatedAt: now },
          index('B'),
        )
      })
      expect(await second.getDocument('post', 'b')).not.toBeNull()
    } finally {
      release()
      await held
    }
  })

  it('keeps shared pools open and isolates prefixes', async () => {
    const first = await readyStorage()
    const second = await readyStorage()
    await first.setMeta('first', 'yes')
    expect(await second.getMeta('first')).toBeNull()
    await first.close()
    expect((await pool?.query('SELECT 1 AS n'))?.rows[0].n).toBe(1)
    await expect(first.getMeta('first')).rejects.toThrow('closed')
  })

  it('preserves immutable media and API-key metadata when updating records', async () => {
    const s = await readyStorage()
    const media = {
      id: 'm',
      key: 'm.png',
      filename: 'm.png',
      ext: 'png',
      mime: 'image/png',
      sizeBytes: 1,
      createdAt: now,
    }
    await s.putMedia(media)
    await s.putMedia({
      ...media,
      alt: 'Updated',
      createdAt: '2027-01-01T00:00:00.000Z',
    })
    expect(await s.getMedia('m')).toMatchObject({
      alt: 'Updated',
      createdAt: now,
    })
    const key = {
      id: 'key',
      name: 'Key',
      prefix: 'cms_old',
      hash: 'old',
      role: 'viewer',
      createdAt: now,
    }
    await s.putApiKey?.(key)
    await s.putApiKey?.({
      ...key,
      role: 'editor',
      prefix: 'new',
      hash: 'new',
      createdAt: '2027-01-01T00:00:00.000Z',
    })
    expect(await s.getApiKeyByHash?.('old')).toMatchObject({
      role: 'editor',
      prefix: 'cms_old',
      hash: 'old',
      createdAt: now,
    })
    expect(await s.getApiKeyByHash?.('new')).toBeNull()
  })

  it('opens an owned pool lazily, closes it, and fails promptly on pool exhaustion', async () => {
    let reads = 0
    const prefix = newPrefix()
    const s = createPostgresStorage({
      connectionString: () => {
        reads++
        return url
      },
      prefix,
      poolOptions: { max: 1, connectionTimeoutMillis: 75 },
    })
    expect(reads).toBe(0)
    await s.init()
    expect(reads).toBe(1)
    let signal: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      signal = resolve
    })
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = s.transact(async () => {
      signal()
      await gate
    })
    await started
    try {
      await expect(s.getMeta('outside')).rejects.toThrow('pool sizing')
    } finally {
      release()
      await held
      await s.close()
    }
    await expect(s.getMeta('closed')).rejects.toThrow('closed')
  })

  it('bounds a host pool queue and releases clients granted after timeout', async () => {
    const host = new Pool({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: 0,
    })
    const s = createPostgresStorage({
      pool: host,
      prefix: newPrefix(),
      acquisitionTimeoutMs: 25,
    })
    // Opening a physical connection can exceed 25ms on a loaded runner; only
    // the queued acquisition below should be able to time out.
    ;(await host.connect()).release()
    await s.init()
    const client = await host.connect()
    try {
      await expect(s.getMeta('queued')).rejects.toThrow('acquisition timed out')
    } finally {
      client.release()
    }
    await s.setMeta('after-timeout', 'yes')
    expect(await s.getMeta('after-timeout')).toBe('yes')
    await s.close()
    expect(host.totalCount).toBe(host.idleCount)
    await host.end()
  })

  it('maps unique errors, indexes nested paths, removes obsolete constraints, and reports existing duplicates', async () => {
    const s = await readyStorage()
    await s.ensureIndexes?.(['seo.slug', 'rank'])
    await s.ensureUniqueIndexes?.([
      { collection: "post'特殊", field: 'seo.slug' },
    ])
    const put = (id: string, slug: unknown) =>
      s.putDocument(
        {
          collection: "post'特殊",
          id,
          doc: { seo: { slug } } as never,
          updatedAt: now,
        },
        index(id),
      )
    await put('a', 'same')
    await expect(put('b', 'same')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 422,
      details: [
        {
          path: ['seo.slug'],
          message: 'Must be unique.',
          reason: 'unique_violation',
        },
      ],
    })
    await s.ensureUniqueIndexes?.([])
    await put('b', 'same')
    await expect(
      s.ensureUniqueIndexes?.([{ collection: "post'特殊", field: 'seo.slug' }]),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      s.ensureIndexes?.(['x);drop table documents']),
    ).rejects.toThrow('field path')
  })

  it('computes count and typed facet buckets with the same filters', async () => {
    const s = await readyStorage()
    for (const [id, published, score] of [
      ['a', true, 1],
      ['b', true, 1],
      ['c', false, 2],
    ] as const) {
      await s.putDocument(
        { collection: 'post', id, doc: { score } as never, updatedAt: now },
        index(id, { published }),
      )
    }
    expect(await s.count('post', { publishedOnly: true })).toBe(2)
    expect(await s.groupBy('post', 'score')).toEqual([
      { value: 1, count: 2 },
      { value: 2, count: 1 },
    ])
    expect(
      await s.groupBy('post', 'published', {
        where: [{ field: 'score', value: 1 }],
      }),
    ).toEqual([{ value: true, count: 2 }])
    await expect(s.groupBy('post', 'unsafe-field')).rejects.toThrow(
      'field path',
    )
    await s.putDocument(
      {
        collection: 'post',
        id: 'null',
        doc: { score: null } as never,
        updatedAt: now,
      },
      index('Null'),
    )
    await s.putDocument(
      { collection: 'post', id: 'missing', doc: {}, updatedAt: now },
      index('Missing'),
    )
    expect(
      (await s.groupBy('post', 'score')).find((g) => g.value === null)?.count,
    ).toBe(2)
  })

  it('preserves JSON filter types, handles empty predicates, and sorts nulls last', async () => {
    const s = await readyStorage()
    await s.putDocument(
      {
        collection: 'post',
        id: 'typed',
        doc: {
          enabled: true,
          text: 'Hello 100%',
          number: 2,
          array: [true, 2],
          missing: null,
        } as never,
        updatedAt: now,
      },
      index('Typed'),
    )
    await s.putDocument(
      { collection: 'post', id: 'empty', doc: {}, updatedAt: now },
      index('Empty'),
    )
    const ids = async (
      where: Parameters<typeof s.queryDocuments>[0]['where'],
    ) =>
      (await s.queryDocuments({ collections: ['post'], where })).items.map(
        (r) => r.id,
      )
    expect(await ids([{ field: 'enabled', op: 'gte', value: false }])).toEqual([
      'typed',
    ])
    expect(await ids([{ field: 'number', op: 'gt', value: '1' }])).toEqual([])
    expect(await ids([{ field: 'text', op: 'lte', value: 'Z' }])).toEqual([
      'typed',
    ])
    expect(await ids([{ field: 'published', op: 'gt', value: 1 }])).toEqual([])
    expect(
      await ids([{ field: 'published', op: 'startsWith', value: 't' }]),
    ).toEqual([])
    expect(await ids([{ field: 'array', value: true }])).toEqual(['typed'])
    expect(await ids([{ field: 'array', value: 2 }])).toEqual(['typed'])
    expect(await ids([{ field: 'array', value: '2' }])).toEqual([])
    expect(await ids([{ field: 'id', op: 'in', value: [] }])).toEqual([])
    expect(await ids([{ field: 'id', op: 'nin', value: [] }])).toEqual([
      'typed',
      'empty',
    ])
    expect(
      await ids([{ field: 'missing', op: 'exists', value: false }]),
    ).toEqual(['typed', 'empty'])
    expect(
      await ids([{ field: 'text', op: 'contains', value: '100%' }]),
    ).toEqual(['typed'])
    expect(
      (
        await s.queryDocuments({
          collections: ['post'],
          sort: { field: 'number', dir: 'desc' },
          offset: 1,
        })
      ).items.map((r) => r.id),
    ).toEqual(['empty'])
    expect(
      (
        await s.queryDocuments({
          collections: ['post'],
          sort: { field: '_updatedAt', dir: 'desc' },
        })
      ).items.map((r) => r.id),
    ).toEqual(['empty', 'typed'])
  })

  it('clears a translation self-reference on a direct SQL parent delete without deleting the child', async () => {
    const prefix = newPrefix()
    const s = createStorage(prefix)
    await s.init()
    await s.putDocument(
      { collection: 'post', id: 'en', doc: {}, updatedAt: now },
      index('English'),
    )
    await s.putDocument(
      {
        collection: 'post',
        id: 'fr',
        doc: { translationOf: 'en' },
        updatedAt: now,
      },
      index('French'),
    )
    await pool?.query(
      `DELETE FROM "${prefix}documents" WHERE collection = 'post' AND id = 'en'`,
    )
    expect(
      (await s.getDocument('post', 'fr'))?.doc.translationOf,
    ).toBeUndefined()
    expect((await s.getDocument('post', 'fr'))?.title).toBe('French')
  })

  it('supports real CMS commits, staged creates, deletions, and translation unlinking', async () => {
    const storage = createStorage()
    const cms = defineCms({
      storage,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'headline',
          fields: [{ name: 'headline', label: 'Headline', type: 'text' }],
        },
      ],
      blockTypes: [],
    })
    await runWithCmsConfig(cms, async () => {
      await commitDocument('post', 'en', {
        headline: 'English',
        published: true,
      })
      await commitDocument('post', 'fr', {
        headline: 'French',
        locale: 'fr',
        translationOf: 'en',
      })
      expect((await storage.getDocument('post', 'en'))?.title).toBe('English')
      await deleteDocument('post', 'en', { purge: true })
      expect(
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'en',
            staged: false,
            populate: false,
          })
        )?.doc ?? null,
      ).toBeNull()
      expect(
        (
          (
            await getAs(systemContext('test'), {
              collection: 'post',
              id: 'fr',
              staged: false,
              populate: false,
            })
          )?.doc ?? null
        )?.translationOf,
      ).toBeUndefined()
      expect(await storage.listRevisions('post', 'en')).toEqual([])
      await stageWrite({
        collection: 'post',
        docId: 'new',
        type: 'create',
        doc: { headline: 'New' },
        actor: 'agent',
      })
      await deleteDocument('post', 'new')
      expect(await storage.getPendingFor('post', 'new')).toBeNull()
    })
  })
})

describe.skipIf(!url)('Postgres migrations', () => {
  const versions = POSTGRES_MIGRATIONS.map((m) => m.version)
  it('round trips up/down and serializes concurrent migrators', async () => {
    const prefix = newPrefix()
    const first = createStorage(prefix)
    const second = createStorage(prefix)
    expect(await first.schemaStatus()).toEqual({ current: 0, latest: LATEST })
    const applied = await Promise.all([first.migrate(), second.migrate()])
    expect(applied.flat()).toEqual(versions)
    expect(await first.schemaStatus()).toEqual({
      current: LATEST,
      latest: LATEST,
    })
    expect(await first.migrateTo(0)).toEqual([...versions].reverse())
    expect(await first.schemaStatus()).toEqual({ current: 0, latest: LATEST })
    await first.init()
    expect(await first.schemaStatus()).toEqual({
      current: LATEST,
      latest: LATEST,
    })
    await expect(first.migrateTo(99)).rejects.toThrow('Invalid')
    await first.transact(async () => {
      await expect(first.migrate()).rejects.toThrow(
        'outside document transactions',
      )
    })
  })

  it('numbers migrations in order and upgrades a v7 database through every later one', async () => {
    expect(versions).toEqual(versions.map((_, i) => i + 1))
    const s = createStorage(newPrefix())
    expect(await s.migrateTo(7)).toEqual(versions.filter((v) => v <= 7))
    expect(await s.migrate()).toEqual(versions.filter((v) => v > 7))
    expect(await s.schemaStatus()).toEqual({ current: LATEST, latest: LATEST })
  })

  it('adds an empty locator index that the engine fills on first use', async () => {
    const locatorVersion = POSTGRES_MIGRATIONS.find((m) =>
      m.name.startsWith('locators'),
    )!.version
    const before = Math.max(
      ...versions.filter((version) => version < locatorVersion),
    )
    const prefix = newPrefix()
    const s = createStorage(prefix)
    await s.migrateTo(before)
    const put = (
      id: string,
      extra: { slug?: string | null; locale?: string },
    ) =>
      s.putDocument(
        {
          collection: 'post',
          id,
          doc: {
            headline: id,
            locale: extra.locale ?? 'en',
            ...(extra.slug ? { slug: extra.slug } : {}),
          },
          updatedAt: now,
        },
        index(id, extra),
      )
    await put('a', { slug: 'hello' })
    await put('b', { slug: 'hello' })
    await put('c', { slug: null })
    await put('f', { slug: 'hello', locale: 'fr' })
    await s.setMeta('seeded', '1')
    expect(await s.migrate()).toEqual([locatorVersion])
    const located = async (locator: string, locale?: string) =>
      (await s.findDocumentsByLocator!('post', locator, locale))
        .map((m) => `${m.id}@${m.locale}`)
        .sort()
    expect(await located('hello')).toEqual([])

    const warnings: Array<string> = []
    const cms = defineCms({
      storage: s,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'headline',
          fields: [
            { name: 'headline', label: 'Headline', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'slug' },
          ],
        },
      ],
      blockTypes: [],
      i18n: { locales: [{ code: 'en' }, { code: 'fr' }], defaultLocale: 'en' },
      logger: { warn: (m: string) => warnings.push(m), error: () => {} },
    })
    await runWithCmsConfig(cms, async () => {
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
        )?.headline,
      ).toBe('a')
      expect(await located('hello')).toEqual(['a@en', 'f@fr'])
      expect(await located('c')).toEqual(['c@en'])
      expect(warnings.join('\n')).toContain('post (en) "hello": a, b')
      await expect(
        commitDocument('post', 'b', { headline: 'b', slug: 'hello' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
      await deleteDocument('post', 'a', { purge: true })
      expect(await located('hello')).toEqual(['f@fr'])
    })
    expect(await s.migrateTo(before)).toEqual([locatorVersion])
  })

  it('times out on a held migration lock and recovers after release', async () => {
    const prefix = newPrefix()
    const client = await pool?.connect()
    await client?.query(
      'SELECT pg_advisory_lock(hashtext(current_database()), hashtext($1))',
      [prefix + 'migrations'],
    )
    const s = createPostgresStorage({
      pool,
      prefix,
      migrationLockTimeoutMs: 50,
    })
    try {
      await expect(s.init()).rejects.toThrow('migration lock')
    } finally {
      await client?.query(
        'SELECT pg_advisory_unlock(hashtext(current_database()), hashtext($1))',
        [prefix + 'migrations'],
      )
      client?.release()
    }
    try {
      await s.init()
      expect(await s.schemaStatus()).toEqual({
        current: LATEST,
        latest: LATEST,
      })
    } finally {
      await s.close()
    }
  })

  it('uses a separate migration connection and leaves a supplied migration pool open', async () => {
    const direct = new Pool({ connectionString: url, max: 1 })
    const s = createPostgresStorage({
      pool,
      migrationPool: direct,
      prefix: newPrefix(),
    })
    try {
      await s.init()
      await s.close()
      expect((await direct.query('SELECT 1 AS n')).rows[0].n).toBe(1)
    } finally {
      await direct.end()
    }
    let reads = 0
    const owned = createPostgresStorage({
      pool,
      migrationConnectionString: () => {
        reads++
        return url
      },
      prefix: newPrefix(),
    })
    try {
      expect(
        (await Promise.all([owned.migrate(), owned.migrate()])).flat(),
      ).toEqual(versions)
      expect(reads).toBe(1)
    } finally {
      await owned.close()
    }
    await expect(owned.migrate()).rejects.toThrow('closed')
  })
})

describe.skipIf(!url)('SQLite search parity', () => {
  it('returns identical sets and pagination for literal substrings, short terms, JSON metadata, and custom titles', async () => {
    const pg = await readyStorage()
    const sqlite = sqliteStorage({ path: ':memory:' })
    await sqlite.init()
    try {
      const corpus = [
        {
          headline: 'Hello world',
          body: 'a special body',
          customMetadata: 'needletag',
          tags: ['news'],
        },
        {
          headline: 'Hallo Welt',
          body: '100% useful _literal_ back\\slash',
          tags: ['release'],
        },
        {
          headline: 'Fuzzy spelling',
          body: 'helo',
          nested: { markdown: 'Some block text' },
        },
        {
          headline: 'No title key',
          body: 'A multi word phrase and quote "here"',
        },
      ]
      for (const [i, doc] of corpus.entries()) {
        const record = {
          collection: 'post',
          id: String(i),
          doc: doc as never,
          updatedAt: now,
        }
        const idx = index(doc.headline)
        await pg.putDocument(record, idx)
        await sqlite.putDocument(record, idx)
      }
      for (const search of [
        'world',
        'we',
        '%',
        '_',
        '\\',
        'needletag',
        'news',
        'block text',
        'body',
        'multi word',
        '"here"',
        'no title key',
        'hello',
        'not present',
        '',
      ]) {
        for (const pagination of [{}, { limit: 1, offset: 1 }]) {
          const query = { collections: ['post'], search, ...pagination }
          const actual = await pg.queryDocuments(query)
          const expected = await sqlite.queryDocuments(query)
          expect(
            { ids: actual.items.map((r) => r.id), total: actual.total },
            search,
          ).toEqual({
            ids: expected.items.map((r) => r.id),
            total: expected.total,
          })
        }
      }
    } finally {
      await sqlite.close()
    }
  })
})
