/**
 * The `StorageAdapter` conformance suite. Every backend runs it so swapping
 * storage never changes CMS behavior:
 *
 * ```ts
 * import { describe, expect, it } from 'vitest'
 * import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
 * import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
 * runStorageConformance('pglite', () => createPgliteStorage(), { describe, it, expect })
 * ```
 *
 * The test runner is injected so this module has no test-framework dependency.
 */
import type { StorageAdapter, StorageOps, StorageQuery } from './types'

/* oxlint-disable typescript/no-explicit-any -- minimal structural typing for an injected test runner */
export interface ConformanceRunner {
  describe: (name: string, fn: () => void) => void
  it: (name: string, fn: () => Promise<void>) => void
  expect: (value: unknown) => any
}
/* oxlint-enable typescript/no-explicit-any */

const now = '2026-01-01T00:00:00.000Z'

function index(
  title: string,
  extra: Partial<{
    published: boolean
    locale: string
    slug: string | null
    publishAt: string | null
    unpublishAt: string | null
    deletedAt: string | null
  }> = {},
) {
  return {
    published: extra.published ?? false,
    locale: extra.locale ?? 'en',
    slug: extra.slug ?? null,
    title,
    publishAt: extra.publishAt ?? null,
    unpublishAt: extra.unpublishAt ?? null,
    deletedAt: extra.deletedAt ?? null,
  }
}

async function seedPosts(s: StorageOps) {
  const docs: Array<
    [string, Record<string, unknown>, ReturnType<typeof index>]
  > = [
    [
      'a',
      { title: 'Hello world', tags: ['news'], rank: 2, published: true },
      index('Hello world', { published: true, slug: 'hello' }),
    ],
    [
      'b',
      { title: 'Second post', tags: ['release'], rank: 1, published: false },
      index('Second post', { slug: 'second' }),
    ],
    [
      'c',
      { title: 'Hallo Welt', tags: ['news', 'release'], published: true },
      index('Hallo Welt', { published: true, locale: 'de', slug: 'hallo' }),
    ],
  ]
  for (const [id, doc, idx] of docs) {
    await s.putDocument(
      { collection: 'post', id, doc: doc as never, updatedAt: now },
      idx,
    )
  }
}

export function runStorageConformance(
  name: string,
  create: () => StorageAdapter | Promise<StorageAdapter>,
  { describe, it, expect }: ConformanceRunner,
): void {
  async function withStorage(fn: (s: StorageAdapter) => Promise<void>) {
    const s = await create()
    await s.init()
    try {
      await fn(s)
    } finally {
      await s.close()
    }
  }

  describe(`StorageAdapter conformance: ${name}`, () => {
    it('declares the storage-contract version', () =>
      withStorage(async (s) => {
        expect(s.version).toBe(1)
      }))

    it('init is idempotent', () =>
      withStorage(async (s) => {
        await s.init()
        await s.init()
        expect(await s.getMeta('nope')).toBeNull()
      }))

    it('puts, reads, overwrites, and deletes documents', () =>
      withStorage(async (s) => {
        await s.putDocument(
          {
            collection: 'post',
            id: 'x',
            doc: { title: 'One' },
            updatedAt: now,
          },
          index('One'),
        )
        const one = await s.getDocument('post', 'x')
        expect(one?.doc).toEqual({ title: 'One' })
        expect(one?.title).toBe('One')
        expect(one?.published).toBe(false)
        expect(one?.locale).toBe('en')

        await s.putDocument(
          {
            collection: 'post',
            id: 'x',
            doc: { title: 'Two' },
            updatedAt: now,
          },
          index('Two', { published: true }),
        )
        const two = await s.getDocument('post', 'x')
        expect(two?.doc.title).toBe('Two')
        expect(two?.published).toBe(true)
        expect(await s.getDocument('page', 'x')).toBeNull()

        await s.deleteDocument('post', 'x')
        expect(await s.getDocument('post', 'x')).toBeNull()
      }))

    it('keeps the stored doc when the index carries record fields', () =>
      withStorage(async (s) => {
        // The index arg is typed DocumentIndex, but IndexedDocumentRecord
        // extends it, so a caller can hand over a whole row — carrying a stale
        // `doc`/`collection`/`id`/`updatedAt` — and it type-checks. Those record
        // fields must never leak into the index and read back over the document.
        await s.putDocument(
          {
            collection: 'post',
            id: 'x',
            doc: { title: 'Fresh' },
            updatedAt: now,
          },
          {
            ...index('Fresh'),
            doc: { title: 'Stale' },
            collection: 'post',
            id: 'x',
            updatedAt: '2000-01-01T00:00:00.000Z',
          } as never,
        )
        const row = await s.getDocument('post', 'x')
        expect(row?.doc).toEqual({ title: 'Fresh' })
        expect(row?.updatedAt).toBe(now)
      }))

    it('batch-reads documents in the requested order', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        const rows = await s.getDocuments('post', ['c', 'missing', 'a'])
        expect(rows.map((r) => r.id)).toEqual(['c', 'a'])
        expect(await s.getDocuments('post', [])).toEqual([])
      }))

    it('finds documents by slug (leading slashes ignored)', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        expect((await s.findDocumentsBySlug('post', '/hello'))[0]?.id).toBe('a')
        expect((await s.findDocumentsBySlug('post', 'hello'))[0]?.id).toBe('a')
        expect(await s.findDocumentsBySlug('post', 'nope')).toEqual([])
      }))

    it('hides soft-deleted documents from queries and slug lookups', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        // Trash post 'a'.
        await s.putDocument(
          {
            collection: 'post',
            id: 'a',
            doc: {
              title: 'Hello world',
              published: true,
              deletedAt: now,
            } as never,
            updatedAt: now,
          },
          index('Hello world', {
            published: true,
            slug: 'hello',
            deletedAt: now,
          }),
        )
        // Default queries exclude it.
        const live = await s.queryDocuments({ collections: ['post'] })
        expect(live.total).toBe(2)
        expect(live.items.map((i) => i.id)).toEqual(['b', 'c'])
        // Slug lookup excludes it.
        expect(await s.findDocumentsBySlug('post', 'hello')).toEqual([])
        // trashedOnly returns only it, carrying deletedAt.
        const trash = await s.queryDocuments({
          collections: ['post'],
          trashedOnly: true,
        })
        expect(trash.items.map((i) => i.id)).toEqual(['a'])
        expect(trash.items[0]?.deletedAt).toBe(now)
        // includeDeleted returns everything.
        const both = await s.queryDocuments({
          collections: ['post'],
          includeDeleted: true,
        })
        expect(both.total).toBe(3)
        // A direct id read still sees the trashed document (for restore).
        expect((await s.getDocument('post', 'a'))?.deletedAt).toBe(now)
      }))

    it('queries with filters, search, sort, and pagination', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        const all = await s.queryDocuments({ collections: ['post'] })
        expect(all.total).toBe(3)
        expect(all.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])

        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              publishedOnly: true,
            })
          ).total,
        ).toBe(2)
        expect(
          (
            await s.queryDocuments({ collections: ['post'], locale: 'de' })
          ).items.map((i) => i.id),
        ).toEqual(['c'])
        // scalar equality and array-contains
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              where: [{ field: 'tags', value: 'release' }],
            })
          ).items.map((i) => i.id),
        ).toEqual(['b', 'c'])
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              where: [{ field: 'published', value: true }],
            })
          ).total,
        ).toBe(2)
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              where: [{ field: 'slug', value: '/second' }],
            })
          ).items[0]?.id,
        ).toBe('b')
        // substring search (long and short terms)
        expect(
          (
            await s.queryDocuments({ collections: ['post'], search: 'world' })
          ).items.map((i) => i.id),
        ).toEqual(['a'])
        expect(
          (
            await s.queryDocuments({ collections: ['post'], search: 'we' })
          ).items.map((i) => i.id),
        ).toEqual(['c'])
        // sort: missing values last regardless of direction
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              sort: { field: 'rank', dir: 'asc' },
            })
          ).items.map((i) => i.id),
        ).toEqual(['b', 'a', 'c'])
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              sort: { field: 'rank', dir: 'desc' },
            })
          ).items.map((i) => i.id),
        ).toEqual(['a', 'b', 'c'])
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              sort: { field: 'title', dir: 'asc' },
            })
          ).items.map((i) => i.id),
        ).toEqual(['c', 'a', 'b'])
        // pagination keeps the full total
        const page = await s.queryDocuments({
          collections: ['post'],
          sort: { field: 'id' },
          limit: 1,
          offset: 1,
        })
        expect(page.total).toBe(3)
        expect(page.items.map((i) => i.id)).toEqual(['b'])
        expect((await s.queryDocuments({ collections: [] })).total).toBe(0)
      }))

    it('filters with where operators, groups, and nested paths', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        await s.putDocument(
          {
            collection: 'post',
            id: 'd',
            doc: {
              title: 'Deep',
              rank: 5,
              seo: { title: 'Deep SEO', score: 9 },
            } as never,
            updatedAt: now,
          },
          index('Deep', { publishAt: '2026-06-01T00:00:00.000Z' }),
        )
        const ids = async (where: StorageQuery['where']) =>
          (
            await s.queryDocuments({
              collections: ['post'],
              where,
              sort: { field: 'id' },
            })
          ).items.map((i) => i.id)

        expect(await ids([{ field: 'rank', op: 'gt', value: 1 }])).toEqual([
          'a',
          'd',
        ])
        expect(await ids([{ field: 'rank', op: 'gte', value: 2 }])).toEqual([
          'a',
          'd',
        ])
        expect(await ids([{ field: 'rank', op: 'lt', value: 2 }])).toEqual([
          'b',
        ])
        expect(await ids([{ field: 'rank', op: 'lte', value: 2 }])).toEqual([
          'a',
          'b',
        ])
        // a string never compares to a number
        expect(await ids([{ field: 'title', op: 'gt', value: 0 }])).toEqual([])
        expect(await ids([{ field: 'rank', op: 'ne', value: 2 }])).toEqual([
          'b',
          'c',
          'd',
        ])
        expect(
          await ids([{ field: 'id', op: 'in', value: ['c', 'a', 'zz'] }]),
        ).toEqual(['a', 'c'])
        expect(
          await ids([{ field: 'tags', op: 'nin', value: ['news'] }]),
        ).toEqual(['b', 'd'])
        expect(
          await ids([{ field: 'title', op: 'contains', value: 'POST' }]),
        ).toEqual(['b'])
        expect(
          await ids([{ field: 'title', op: 'startsWith', value: 'Ha' }]),
        ).toEqual(['c'])
        expect(
          await ids([{ field: 'title', op: 'startsWith', value: 'ha' }]),
        ).toEqual([])
        expect(
          await ids([{ field: 'rank', op: 'exists', value: false }]),
        ).toEqual(['c'])
        expect(
          await ids([{ field: 'publishAt', op: 'exists', value: true }]),
        ).toEqual(['d'])
        expect(
          await ids([{ field: 'seo.score', op: 'gte', value: 9 }]),
        ).toEqual(['d'])
        expect(
          await ids([{ field: 'seo.title', value: 'Deep SEO', scalar: true }]),
        ).toEqual(['d'])
        expect(
          await ids([
            {
              or: [
                { field: 'locale', value: 'de' },
                { field: 'rank', op: 'gte', value: 5 },
              ],
            },
          ]),
        ).toEqual(['c', 'd'])
        expect(
          await ids([
            { not: { field: 'published', value: true } },
            { field: 'tags', value: 'release' },
          ]),
        ).toEqual(['b'])
        expect(await ids([{ and: [] }])).toEqual(['a', 'b', 'c', 'd'])
        expect(await ids([{ or: [] }])).toEqual([])
        expect(
          (
            await s.queryDocuments({
              collections: ['post'],
              sort: { field: 'seo.score', dir: 'desc' },
            })
          ).items[0]?.id,
        ).toBe('d')
        let threw = false
        try {
          await ids([{ field: 'rank', op: 'like' as never, value: 1 }])
        } catch {
          threw = true
        }
        expect(threw).toBe(true)
        threw = false
        try {
          await ids([{ field: 'bad-name', value: 1 }])
        } catch {
          threw = true
        }
        expect(threw).toBe(true)
      }))

    it('queries across collections in collection order', () =>
      withStorage(async (s) => {
        await s.putDocument(
          {
            collection: 'post',
            id: 'p',
            doc: { title: 'Post' },
            updatedAt: now,
          },
          index('Post'),
        )
        await s.putDocument(
          {
            collection: 'page',
            id: 'g',
            doc: { title: 'Page' },
            updatedAt: now,
          },
          index('Page'),
        )
        const r = await s.queryDocuments({ collections: ['page', 'post'] })
        expect(r.items.map((i) => `${i.collection}/${i.id}`)).toEqual([
          'page/g',
          'post/p',
        ])
      }))

    it('finds due scheduled drafts', () =>
      withStorage(async (s) => {
        await s.putDocument(
          { collection: 'post', id: 's', doc: { title: 'S' }, updatedAt: now },
          index('S', { publishAt: '2026-02-01T00:00:00.000Z' }),
        )
        await s.putDocument(
          { collection: 'post', id: 'p', doc: { title: 'P' }, updatedAt: now },
          index('P', {
            publishAt: '2026-01-15T00:00:00.000Z',
            published: true,
          }),
        )
        expect(await s.findDueScheduled('2026-01-31T00:00:00.000Z')).toEqual([])
        const due = await s.findDueScheduled('2026-02-02T00:00:00.000Z')
        expect(due.map((d) => d.id)).toEqual(['s'])
      }))

    it('finds published documents due to unpublish', () =>
      withStorage(async (s) => {
        await s.putDocument(
          { collection: 'post', id: 'u', doc: { title: 'U' }, updatedAt: now },
          index('U', {
            published: true,
            unpublishAt: '2026-03-01T00:00:00.000Z',
          }),
        )
        await s.putDocument(
          { collection: 'post', id: 'd', doc: { title: 'D' }, updatedAt: now },
          index('D', { unpublishAt: '2026-03-01T00:00:00.000Z' }),
        )
        expect(await s.findDueUnpublish('2026-02-28T00:00:00.000Z')).toEqual([])
        const due = await s.findDueUnpublish('2026-03-02T00:00:00.000Z')
        expect(due.map((d) => [d.id, d.unpublishAt])).toEqual([
          ['u', '2026-03-01T00:00:00.000Z'],
        ])
      }))

    it('stores pending changes and lists pending creates', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        await s.putPending({
          id: 'p1',
          collection: 'post',
          docId: 'new',
          type: 'create',
          before: null,
          after: { title: 'New', locale: 'es' },
          actor: 'mcp',
          createdAt: '2026-01-01T00:00:01.000Z',
          source: 'agent',
        })
        await s.putPending({
          id: 'p2',
          collection: 'post',
          docId: 'a',
          type: 'update',
          before: { title: 'Hello world' },
          after: { title: 'Hello again' },
          actor: 'editor',
          instruction: 'tweak',
          createdAt: '2026-01-01T00:00:02.000Z',
          source: 'draft',
          baseRevision: 3,
        })
        const p2 = await s.getPending('p2')
        if (!p2) throw new Error('pending p2 missing')
        expect(p2?.source).toBe('draft')
        expect(p2?.baseRevision).toBe(3)
        expect(p2?.instruction).toBe('tweak')
        expect((await s.getPendingFor('post', 'a'))?.id).toBe('p2')
        expect((await s.listPending()).map((p) => p.id)).toEqual(['p2', 'p1'])
        expect((await s.listPending({ limit: 1 })).map((p) => p.id)).toEqual([
          'p2',
        ])
        expect(
          (await s.listPendingCreates('post')).map((p) => p.docId),
        ).toEqual(['new'])
        expect(await s.listPendingCreates('post', 'en')).toEqual([])

        await s.putPending({ ...p2, after: { title: 'Updated' } })
        expect((await s.getPending('p2'))?.after.title).toBe('Updated')
        await s.deletePending('p2')
        expect(await s.getPending('p2')).toBeNull()
        await s.deletePendingFor('post', 'new')
        expect(await s.listPending()).toEqual([])
      }))

    it('records revisions and audit entries', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        expect(await s.maxRevision('post', 'a')).toBe(0)
        for (const revision of [1, 2]) {
          await s.insertRevision({
            id: `r${revision}`,
            collection: 'post',
            docId: 'a',
            revision,
            doc: { title: `v${revision}` },
            actor: 'human',
            createdAt: now,
          })
        }
        expect(await s.maxRevision('post', 'a')).toBe(2)
        const revs = await s.listRevisions('post', 'a')
        expect(revs.map((r) => r.revision)).toEqual([2, 1])
        expect(revs[0]?.doc.title).toBe('v2')

        await s.insertAudit({
          id: 'a1',
          collection: 'post',
          docId: 'a',
          type: 'update',
          actor: 'x',
          decision: 'approved',
          at: '2026-01-01T00:00:00.000Z',
        })
        await s.insertAudit({
          id: 'a2',
          collection: 'post',
          docId: 'a',
          type: 'delete',
          actor: 'y',
          decision: 'rejected',
          at: '2026-01-02T00:00:00.000Z',
        })
        // A generalized, non-document admin action (no collection/docId).
        await s.insertAudit({
          id: 'a3',
          actor: 'admin',
          at: '2026-01-03T00:00:00.000Z',
          action: 'apikey.create',
          target: 'CI key (tscms_ab12…)',
        })
        const all = await s.listAudit()
        expect(all.map((a) => a.id)).toEqual(['a3', 'a2', 'a1'])
        const admin = all.find((a) => a.id === 'a3')
        expect(admin?.action).toBe('apikey.create')
        expect(admin?.target).toBe('CI key (tscms_ab12…)')
        expect(admin?.collection).toBeUndefined()
        expect(admin?.docId).toBeUndefined()
        expect(admin?.decision).toBeUndefined()
        // Back-compat: the original review-decision entry round-trips.
        const review = all.find((a) => a.id === 'a1')
        expect(review?.collection).toBe('post')
        expect(review?.docId).toBe('a')
        expect(review?.type).toBe('update')
        expect(review?.decision).toBe('approved')
        expect(review?.action).toBeUndefined()
        expect((await s.listAudit({ limit: 1 })).map((a) => a.id)).toEqual([
          'a3',
        ])
      }))

    it('round-trips change-set workflow state and schedule, and finds due change sets', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        const base = {
          collection: 'post',
          type: 'update' as const,
          before: { title: 'Hello world' },
          after: { title: 'Hello again' },
          actor: 'editor',
          createdAt: now,
          source: 'review' as const,
        }
        const state = { legal: 'approved', editorial: 'pending' }
        await s.putPending({
          ...base,
          id: 'w1',
          docId: 'a',
          version: 2,
          workflow: { strategy: 'legal-review@1', state },
          publishAt: '2026-02-01T00:00:00.000Z',
        })
        await s.putPending({
          ...base,
          id: 'w2',
          docId: 'b',
          workflow: { strategy: 'review@1', state: 'pending_review' },
          publishAt: '2026-03-01T00:00:00.000Z',
        })
        await s.putPending({ ...base, id: 'w3', docId: 'c' })
        expect(await s.getPending('w1')).toMatchObject({
          version: 2,
          workflow: { strategy: 'legal-review@1', state },
          publishAt: '2026-02-01T00:00:00.000Z',
        })
        expect((await s.getPendingFor('post', 'b'))?.workflow).toEqual({
          strategy: 'review@1',
          state: 'pending_review',
        })
        const plain = await s.getPending('w3')
        expect(plain?.workflow).toBeUndefined()
        expect(plain?.publishAt).toBeUndefined()

        if (s.findDuePendingPublish) {
          expect(
            await s.findDuePendingPublish('2026-01-31T00:00:00.000Z'),
          ).toEqual([])
          expect(
            (await s.findDuePendingPublish('2026-03-02T00:00:00.000Z')).map(
              (p) => p.id,
            ),
          ).toEqual(['w1', 'w2'])
        }
        // Clearing the schedule and state on a re-put.
        const w1 = await s.getPending('w1')
        if (!w1) throw new Error('pending w1 missing')
        const { publishAt: _cleared, workflow: _gone, ...rest } = w1
        await s.putPending({ ...rest, version: 3 })
        expect(await s.getPending('w1')).toMatchObject({ version: 3 })
        expect((await s.getPending('w1'))?.publishAt).toBeUndefined()
        expect((await s.getPending('w1'))?.workflow).toBeUndefined()
        if (s.findDuePendingPublish) {
          expect(
            (await s.findDuePendingPublish('2026-03-02T00:00:00.000Z')).map(
              (p) => p.id,
            ),
          ).toEqual(['w2'])
        }
      }))

    it('round-trips audit transition fields', () =>
      withStorage(async (s) => {
        await s.insertAudit({
          id: 't1',
          collection: 'post',
          docId: 'a',
          type: 'update',
          actor: 'user:lee',
          action: 'approve:legal',
          decision: 'transitioned',
          changeSet: 'chg_9',
          from: { legal: 'pending', editorial: 'pending' },
          to: { legal: 'approved', editorial: 'pending' },
          effects: [],
          at: '2026-01-01T00:00:00.000Z',
        })
        await s.insertAudit({
          id: 't2',
          collection: 'post',
          docId: 'a',
          actor: 'agent',
          action: 'publish',
          decision: 'refused',
          from: null,
          reason: "Agents can't publish.",
          at: '2026-01-02T00:00:00.000Z',
        })
        await s.insertAudit({
          id: 't3',
          collection: 'post',
          docId: 'a',
          actor: 'human',
          action: 'discard',
          decision: 'discarded',
          changeSet: 'chg_9',
          effects: [{ type: 'discard' }, { type: 'emit', event: 'x' }],
          reason: 'stale',
          at: '2026-01-03T00:00:00.000Z',
        })
        const [discarded, refused, transitioned] = await s.listAudit()
        expect(transitioned).toMatchObject({
          changeSet: 'chg_9',
          from: { legal: 'pending', editorial: 'pending' },
          to: { legal: 'approved', editorial: 'pending' },
          effects: [],
        })
        expect(transitioned?.reason).toBeUndefined()
        expect(refused).toMatchObject({
          decision: 'refused',
          from: null,
          reason: "Agents can't publish.",
        })
        expect(refused?.to).toBeUndefined()
        expect(refused?.effects).toBeUndefined()
        expect(discarded).toMatchObject({
          reason: 'stale',
          effects: [{ type: 'discard' }, { type: 'emit', event: 'x' }],
        })
      }))

    it('stores threaded editorial comments with open counts', () =>
      withStorage(async (s) => {
        // Comment ops are an optional capability; skip adapters without them.
        const insertComment = s.insertComment
        const listComments = s.listComments
        const getComment = s.getComment
        const setCommentResolved = s.setCommentResolved
        const deleteComment = s.deleteComment
        const deleteCommentsFor = s.deleteCommentsFor
        const countOpenComments = s.countOpenComments
        if (
          !insertComment ||
          !listComments ||
          !getComment ||
          !setCommentResolved ||
          !deleteComment ||
          !deleteCommentsFor ||
          !countOpenComments
        ) {
          return
        }
        await insertComment({
          id: 'c1',
          collection: 'post',
          docId: 'a',
          fieldPath: null,
          parentId: null,
          author: 'ada',
          body: 'Needs a stronger intro.',
          createdAt: '2026-01-01T00:00:00.000Z',
          resolved: false,
          resolvedBy: null,
          resolvedAt: null,
        })
        await insertComment({
          id: 'c2',
          collection: 'post',
          docId: 'a',
          fieldPath: 'title',
          parentId: 'c1',
          author: 'linus',
          body: 'Agreed.',
          createdAt: '2026-01-02T00:00:00.000Z',
          resolved: false,
          resolvedBy: null,
          resolvedAt: null,
        })
        await insertComment({
          id: 'c3',
          collection: 'post',
          docId: 'b',
          fieldPath: null,
          parentId: null,
          author: 'ada',
          body: 'Other doc.',
          createdAt: '2026-01-03T00:00:00.000Z',
          resolved: false,
          resolvedBy: null,
          resolvedAt: null,
        })

        const list = await listComments('post', 'a')
        expect(list.map((c) => c.id)).toEqual(['c1', 'c2'])
        expect(list[1]?.parentId).toBe('c1')

        expect(await countOpenComments('post', ['a', 'b'])).toEqual({
          a: 2,
          b: 1,
        })

        await setCommentResolved('c1', true, 'editor', now)
        const resolved = await getComment('c1')
        expect(resolved?.resolved).toBe(true)
        expect(resolved?.resolvedBy).toBe('editor')
        expect(await countOpenComments('post', ['a'])).toEqual({ a: 1 })

        // Deleting a root comment removes its direct replies too.
        await deleteComment('c1')
        expect((await listComments('post', 'a')).map((c) => c.id)).toEqual([])

        await deleteCommentsFor('post', 'b')
        expect(await listComments('post', 'b')).toEqual([])
      }))

    it('combines declared-field text terms, relevance, pagination and aggregation', () =>
      withStorage(async (s) => {
        for (const [id, title, notes] of [
          ['a', 'warm', 'strumming'],
          ['b', 'warm strumming', 'warm'],
          ['c', 'bright', 'warm strumming'],
        ]) {
          await s.putDocument(
            {
              collection: 'pick',
              id,
              doc: {
                title,
                notes,
                vendor: id === 'c' ? 'B' : 'A',
                secret: 'private',
              },
              updatedAt: now,
            },
            index(title, { published: true }),
          )
        }
        const textQuery = {
          fields: ['title', 'notes'],
          terms: ['warm', 'strumming'],
        }
        const result = await s.queryDocuments({
          collections: ['pick'],
          textQuery,
          relevance: textQuery,
          limit: 1,
        })
        expect(result.total).toBe(3)
        expect(result.items.map((r) => r.id)).toEqual(['b'])
        expect(
          (
            await s.queryDocuments({
              collections: ['pick'],
              textQuery: { fields: ['title'], terms: ['private'] },
            })
          ).total,
        ).toBe(0)
        if (s.count) expect(await s.count('pick', { textQuery })).toBe(3)
        if (s.groupBy)
          expect(
            (await s.groupBy('pick', 'vendor', { textQuery })).find(
              (group) => group.value === 'A',
            )?.count,
          ).toBe(2)
        const fieldQuery = { fields: ['notes'], terms: ['strumming'] }
        expect(
          (
            await s.queryDocuments({
              collections: ['pick'],
              textQuery: fieldQuery,
              where: [{ field: 'vendor', value: 'B' }],
            })
          ).items.map((r) => r.id),
        ).toEqual(['c'])
      }))

    it('aggregates filtered counts and preserves facet value types', () =>
      withStorage(async (s) => {
        if (!s.count || !s.groupBy) return
        await seedPosts(s)
        expect(await s.count('post', { publishedOnly: true })).toBe(2)
        expect(await s.count('post', { search: 'world' })).toBe(1)
        expect(
          await s.count('post', { where: [{ field: 'tags', value: 'news' }] }),
        ).toBe(2)
        const groups = await s.groupBy('post', 'published')
        expect(groups.find((g) => g.value === true)?.count).toBe(2)
        expect(groups.find((g) => g.value === false)?.count).toBe(1)
        const ranks = await s.groupBy('post', 'rank', { publishedOnly: true })
        expect(ranks.find((g) => g.value === 2)?.count).toBe(1)
        expect(ranks.find((g) => g.value === null)?.count).toBe(1)
        expect(await s.groupBy('empty', 'rank')).toEqual([])
      }))

    it('stores media metadata', () =>
      withStorage(async (s) => {
        await s.putMedia({
          id: 'm1',
          key: 'm1.png',
          filename: 'cat.png',
          ext: 'png',
          mime: 'image/png',
          sizeBytes: 10,
          width: 4,
          height: 3,
          createdAt: '2026-01-01T00:00:00.000Z',
        })
        await s.putMedia({
          id: 'm2',
          key: 'm2.jpg',
          filename: 'dog.jpg',
          ext: 'jpg',
          mime: 'image/jpeg',
          sizeBytes: 20,
          kind: 'image',
          alt: 'A dog',
          caption: 'Good dog',
          credit: 'Jane',
          description: 'A happy dog.',
          tags: ['pets', 'dog'],
          createdAt: '2026-01-02T00:00:00.000Z',
        })
        await s.putMedia({
          id: 'm3',
          key: 'm3.pdf',
          filename: 'spec.pdf',
          ext: 'pdf',
          mime: 'application/pdf',
          sizeBytes: 30,
          kind: 'doc',
          createdAt: '2026-01-03T00:00:00.000Z',
        })
        expect((await s.getMedia('m1'))?.width).toBe(4)
        const m2 = await s.getMedia('m2')
        expect(m2?.caption).toBe('Good dog')
        expect(m2?.credit).toBe('Jane')
        expect(m2?.description).toBe('A happy dog.')
        expect(m2?.tags).toEqual(['pets', 'dog'])
        const list = await s.listMedia()
        expect(list.total).toBe(3)
        expect(list.items.map((m) => m.id)).toEqual(['m3', 'm2', 'm1'])
        // kind filter (m1 has no kind -> treated as image)
        const images = await s.listMedia({ kind: 'image' })
        expect(images.items.map((m) => m.id).sort()).toEqual(['m1', 'm2'])
        const docs = await s.listMedia({ kind: 'doc' })
        expect(docs.items.map((m) => m.id)).toEqual(['m3'])
        // search over filename / alt / tags
        expect((await s.listMedia({ search: 'spec' })).total).toBe(1)
        expect((await s.listMedia({ search: 'A dog' })).total).toBe(1)
        expect((await s.listMedia({ search: 'pets' })).total).toBe(1)
        expect((await s.listMedia({ search: 'nope' })).total).toBe(0)
        const m1 = await s.getMedia('m1')
        if (!m1) throw new Error('media m1 missing')
        await s.putMedia({ ...m1, alt: 'A cat' })
        expect((await s.getMedia('m1'))?.alt).toBe('A cat')
        await s.deleteMedia('m1')
        expect(await s.getMedia('m1')).toBeNull()
      }))

    it('finds documents containing a string', () =>
      withStorage(async (s) => {
        await s.putDocument(
          {
            collection: 'post',
            id: 'img',
            doc: { title: 'Pic', cover: '/api/media/abc-123' },
            updatedAt: now,
          },
          index('Pic'),
        )
        await seedPosts(s)
        expect(await s.findDocumentsContaining('/api/media/abc-123')).toEqual([
          { collection: 'post', id: 'img' },
        ])
        expect(await s.findDocumentsContaining('/api/media/zzz')).toEqual([])
        expect(await s.findDocumentsContaining('')).toEqual([])
      }))

    it('enforces unique indexes per collection, ignoring empty values', () =>
      withStorage(async (s) => {
        if (!s.ensureUniqueIndexes) return
        const put = (collection: string, id: string, slug: unknown) =>
          s.putDocument(
            { collection, id, doc: { slug } as never, updatedAt: now },
            index(id),
          )
        await s.ensureUniqueIndexes([{ collection: 'post', field: 'slug' }])
        await s.ensureUniqueIndexes([{ collection: 'post', field: 'slug' }])
        await put('post', 'a', 'same')
        await put('post', 'a', 'same')
        await put('page', 'p', 'same')
        await put('post', 'e1', '')
        await put('post', 'e2', '')
        await expect(put('post', 'b', 'same')).rejects.toMatchObject({
          code: 'VALIDATION_FAILED',
        })
        await expect(
          s.transaction(async (tx) => {
            await tx.putDocument(
              {
                collection: 'post',
                id: 'c',
                doc: { slug: 'same' } as never,
                updatedAt: now,
              },
              index('c'),
            )
          }),
        ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
        expect(await s.getDocument('post', 'c')).toBeNull()

        await s.ensureUniqueIndexes([])
        await put('post', 'b', 'same')
        await expect(
          s.ensureUniqueIndexes([{ collection: 'post', field: 'slug' }]),
        ).rejects.toMatchObject({ code: 'CONFLICT' })
      }))

    it('stores locators unique per collection and locale', () =>
      withStorage(async (s) => {
        const find = s.findDocumentsByLocator
        if (!find) return
        const put = (
          ops: StorageOps,
          collection: string,
          id: string,
          locators: Array<{ locale: string; locator: string }> | undefined,
        ) =>
          ops.putDocument(
            { collection, id, doc: { title: id } as never, updatedAt: now },
            { ...index(id), locators },
          )
        const ids = async (
          collection: string,
          locator: string,
          locale?: string,
        ) =>
          (await find(collection, locator, locale))
            .map((m) => `${m.id}@${m.locale}`)
            .sort()
        await put(s, 'post', 'a', [
          { locale: 'en', locator: 'guides/intro' },
          { locale: 'fr', locator: 'guides/intro' },
        ])
        await put(s, 'post', 'home', [{ locale: 'en', locator: '' }])
        await put(s, 'page', 'p', [{ locale: 'en', locator: 'guides/intro' }])
        expect(await ids('post', 'guides/intro')).toEqual(['a@en', 'a@fr'])
        expect(await ids('post', 'guides/intro', 'fr')).toEqual(['a@fr'])
        expect(await ids('post', '')).toEqual(['home@en'])
        expect(await ids('post', 'nope')).toEqual([])

        await expect(
          put(s, 'post', 'b', [{ locale: 'en', locator: 'guides/intro' }]),
        ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
        await expect(
          s.transaction((tx) =>
            put(tx, 'post', 'c', [{ locale: 'en', locator: '' }]),
          ),
        ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
        expect(await s.getDocument('post', 'c')).toBeNull()

        // Absent locators leave the stored ones; an empty list clears them.
        await put(s, 'post', 'a', undefined)
        expect(await ids('post', 'guides/intro', 'en')).toEqual(['a@en'])
        await put(s, 'post', 'a', [{ locale: 'en', locator: 'moved' }])
        expect(await ids('post', 'guides/intro')).toEqual([])
        expect(await ids('post', 'moved')).toEqual(['a@en'])
        await put(s, 'post', 'a', [])
        expect(await ids('post', 'moved')).toEqual([])
        await put(s, 'post', 'b', [{ locale: 'en', locator: 'guides/intro' }])

        await s.deleteDocument('post', 'home')
        expect(await ids('post', '')).toEqual([])
      }))

    it('stores API keys by hash', () =>
      withStorage(async (s) => {
        // API-key ops are an optional capability; skip adapters without them.
        const putApiKey = s.putApiKey
        const getApiKeyByHash = s.getApiKeyByHash
        const listApiKeys = s.listApiKeys
        if (!putApiKey || !getApiKeyByHash || !listApiKeys) return
        await putApiKey({
          id: 'k1',
          name: 'Claude Desktop',
          prefix: 'tscms_abc',
          hash: 'deadbeef',
          role: 'author',
          collections: ['post'],
          createdAt: now,
        })
        const key = await getApiKeyByHash('deadbeef')
        if (!key) throw new Error('api key missing')
        expect(key?.collections).toEqual(['post'])
        await putApiKey({ ...key, revokedAt: now })
        expect((await getApiKeyByHash('deadbeef'))?.revokedAt).toBe(now)
        expect(await listApiKeys()).toHaveLength(1)
        expect(await getApiKeyByHash('nope')).toBeNull()
      }))

    it('stores user->role mappings, by user id and email', () =>
      withStorage(async (s) => {
        // User-role ops are an optional capability; skip adapters without them.
        const putUserRoleMapping = s.putUserRoleMapping
        const getUserRoleMappingByUserId = s.getUserRoleMappingByUserId
        const getUserRoleMappingByEmail = s.getUserRoleMappingByEmail
        const listUserRoleMappings = s.listUserRoleMappings
        const deleteUserRoleMapping = s.deleteUserRoleMapping
        if (
          !putUserRoleMapping ||
          !getUserRoleMappingByUserId ||
          !getUserRoleMappingByEmail ||
          !listUserRoleMappings ||
          !deleteUserRoleMapping
        ) {
          return
        }
        await putUserRoleMapping({
          id: 'm1',
          userId: 'user-1',
          role: 'editor',
          collections: ['post'],
          createdAt: now,
          updatedAt: now,
        })
        await putUserRoleMapping({
          id: 'm2',
          email: 'jane@example.com',
          role: 'author',
          createdAt: now,
          updatedAt: now,
        })
        const byId = await getUserRoleMappingByUserId('user-1')
        expect(byId?.role).toBe('editor')
        expect(byId?.collections).toEqual(['post'])
        expect(
          (await getUserRoleMappingByEmail('jane@example.com'))?.role,
        ).toBe('author')
        expect(await getUserRoleMappingByUserId('nope')).toBeNull()
        expect(await listUserRoleMappings()).toHaveLength(2)
        // Upsert changes the role without creating a new row.
        await putUserRoleMapping({
          id: 'm1',
          userId: 'user-1',
          role: 'viewer',
          createdAt: now,
          updatedAt: now,
        })
        expect((await getUserRoleMappingByUserId('user-1'))?.role).toBe(
          'viewer',
        )
        await deleteUserRoleMapping('m1')
        expect(await getUserRoleMappingByUserId('user-1')).toBeNull()
        expect(await listUserRoleMappings()).toHaveLength(1)
      }))

    it('stores DB-auth users by id, email, and invite token', () =>
      withStorage(async (s) => {
        // DB-auth user ops are an optional capability; skip adapters without them.
        const putAuthUser = s.putAuthUser
        const getAuthUserById = s.getAuthUserById
        const getAuthUserByEmail = s.getAuthUserByEmail
        const getAuthUserByInviteTokenHash = s.getAuthUserByInviteTokenHash
        const listAuthUsers = s.listAuthUsers
        if (
          !putAuthUser ||
          !getAuthUserById ||
          !getAuthUserByEmail ||
          !getAuthUserByInviteTokenHash ||
          !listAuthUsers
        ) {
          return
        }
        await putAuthUser({
          id: 'u1',
          email: 'owner@example.com',
          name: 'Owner',
          passwordHash: 'scrypt$x',
          role: 'admin',
          inviteTokenHash: 'tokenhash',
          createdAt: now,
          updatedAt: now,
        })
        expect((await getAuthUserById('u1'))?.email).toBe('owner@example.com')
        expect((await getAuthUserByEmail('owner@example.com'))?.role).toBe(
          'admin',
        )
        expect((await getAuthUserByInviteTokenHash('tokenhash'))?.id).toBe('u1')
        expect(await getAuthUserByEmail('nobody@example.com')).toBeNull()
        await putAuthUser({
          id: 'u1',
          email: 'owner@example.com',
          name: 'Owner',
          passwordHash: 'scrypt$x',
          role: 'admin',
          disabledAt: now,
          createdAt: now,
          updatedAt: now,
        })
        const disabled = await getAuthUserById('u1')
        expect(disabled?.disabledAt).toBe(now)
        expect(disabled?.inviteTokenHash).toBeUndefined()
        expect(await getAuthUserByInviteTokenHash('tokenhash')).toBeNull()
        expect(await listAuthUsers()).toHaveLength(1)
      }))

    it('commits transactions atomically and rolls back on error', () =>
      withStorage(async (s) => {
        await s.transaction(async (tx) => {
          await tx.setMeta('k', '1')
          await tx.putDocument(
            {
              collection: 'post',
              id: 't',
              doc: { title: 'T' },
              updatedAt: now,
            },
            index('T'),
          )
        })
        expect(await s.getMeta('k')).toBe('1')
        await expect(
          s.transaction(async (tx) => {
            await tx.setMeta('k', '2')
            await tx.deleteDocument('post', 't')
            throw new Error('boom')
          }),
        ).rejects.toThrow('boom')
        expect(await s.getMeta('k')).toBe('1')
        expect(await s.getDocument('post', 't')).not.toBeNull()
      }))

    it('honors its declared rollback semantics after an intermediate read', () =>
      withStorage(async (storage) => {
        await storage.setMeta('rollback', 'original')
        await expect(
          storage.transaction(async (tx) => {
            await tx.setMeta('rollback', 'changed')
            expect(await tx.getMeta('rollback')).toBe('changed')
            throw new Error('failure after read')
          }),
        ).rejects.toThrow('failure after read')
        expect(await storage.getMeta('rollback')).toBe(
          storage.transactionMode === 'batch' ? 'changed' : 'original',
        )
      }))

    it('serializes concurrent transactions', () =>
      withStorage(async (s) => {
        await s.setMeta('n', '0')
        await Promise.all(
          Array.from({ length: 10 }, () =>
            s.transaction(async (tx) => {
              const n = Number(await tx.getMeta('n'))
              await Promise.resolve()
              await tx.setMeta('n', String(n + 1))
            }),
          ),
        )
        expect(await s.getMeta('n')).toBe('10')
      }))

    // Released publishing (ReleaseOps). ---------------------------------
    it('sets and clears pending-release state across collections', () =>
      withStorage(async (s) => {
        await seedPosts(s)
        await s.putDocument(
          {
            collection: 'page',
            id: 'p',
            doc: { title: 'Pg' } as never,
            updatedAt: now,
          },
          index('Pg'),
        )
        expect(await s.listPendingReleaseChanges()).toEqual([])

        await s.setPendingRelease('post', 'a', { revision: 4 })
        await s.setPendingRelease('post', 'b', { unpublish: true })
        await s.setPendingRelease('page', 'p', { revision: 1 })

        const sortKey = (c: { collection: string; id: string }) =>
          `${c.collection}/${c.id}`
        const changes = (await s.listPendingReleaseChanges()).sort((a, b) =>
          sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0,
        )
        expect(changes).toEqual([
          {
            collection: 'page',
            id: 'p',
            pendingReleaseRevision: 1,
            pendingReleaseUnpublish: false,
          },
          {
            collection: 'post',
            id: 'a',
            pendingReleaseRevision: 4,
            pendingReleaseUnpublish: false,
          },
          {
            collection: 'post',
            id: 'b',
            pendingReleaseRevision: null,
            pendingReleaseUnpublish: true,
          },
        ])

        // The pending flags surface on the document record itself.
        const a = await s.getDocument('post', 'a')
        expect(a?.pendingReleaseRevision).toBe(4)
        expect(a?.pendingReleaseUnpublish).toBe(false)

        // A content write must not clobber pending state.
        await s.putDocument(
          {
            collection: 'post',
            id: 'a',
            doc: { title: 'A2' } as never,
            updatedAt: now,
          },
          index('A2', { published: true }),
        )
        expect((await s.getDocument('post', 'a'))?.pendingReleaseRevision).toBe(
          4,
        )

        await s.setPendingRelease('post', 'a', null)
        const after = await s.listPendingReleaseChanges()
        expect(after.some((c) => c.id === 'a')).toBe(false)
        expect(after).toHaveLength(2)
      }))

    it('creates, lists, reads, and transitions releases', () =>
      withStorage(async (s) => {
        const mkManifest = () => [
          {
            collection: 'post',
            id: 'a',
            action: 'publish' as const,
            revision: 4,
            previousRevision: 3,
            previousPublished: true,
          },
        ]
        const r1 = {
          id: 'rel-1',
          status: 'live' as const,
          manifest: mkManifest(),
          checksum: 'c1',
          createdBy: 'user:ada',
          createdAt: '2026-01-02T00:00:00.000Z',
          liveAt: '2026-01-02T00:00:00.000Z',
        }
        const r2 = {
          ...r1,
          id: 'rel-2',
          checksum: 'c2',
          createdAt: '2026-01-03T00:00:00.000Z',
          liveAt: '2026-01-03T00:00:00.000Z',
        }
        await s.createRelease(r1)
        expect(await s.getRelease('rel-1')).toEqual(r1)
        expect(await s.getRelease('missing')).toBeNull()
        expect(await s.getLiveRelease()).toEqual(r1)

        await s.createRelease(r2)
        // Newest first.
        expect((await s.listReleases(20)).map((r) => r.id)).toEqual([
          'rel-2',
          'rel-1',
        ])
        expect((await s.listReleases(1)).map((r) => r.id)).toEqual(['rel-2'])

        // Two live releases until the first is marked replaced.
        await s.updateReleaseStatus('rel-1', 'replaced')
        expect((await s.getRelease('rel-1'))?.status).toBe('replaced')
        expect((await s.getLiveRelease())?.id).toBe('rel-2')

        await s.updateReleaseStatus('rel-2', 'rolled-back')
        expect(await s.getLiveRelease()).toBeNull()
      }))
  })
}
