import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  CmsError,
  defineCollection,
  defineCms,
  redirectsCollection,
  releasedPublishing,
} from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  goLive,
  runScheduledPublishing,
  rollbackRelease,
  scheduleDocument,
  stageWrite,
} from '../src/server'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function setup(
  collections: Array<ReturnType<typeof defineCollection>>,
  extra: Record<string, unknown> = {},
  transactionMode?: 'atomic' | 'batch',
) {
  const dataDir = mkdtempSync(
    join(tmpdir(), 'tanstack-cms-transactional-hook-'),
  )
  dirs.push(dataDir)
  const storage = createPgliteStorage({ dataDir: join(dataDir, 'pglite') })
  if (transactionMode) {
    Object.defineProperty(storage, 'transactionMode', {
      value: transactionMode,
    })
  }
  defineCms({
    dataDir,
    storage,
    collections,
    blockTypes: [],
    ...extra,
  })
}

it('runs beforeCommit inside the write transaction with before and after documents', async () => {
  const observed: Array<{
    id: string
    actor: string
    beforeTitle: string | null
    afterTitle: string | null
    currentTitle: string | null
  }> = []
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: {
      beforeCommit: async ({ id, actor, before, after, tx }) => {
        const current = await tx.getDocument('post', id)
        observed.push({
          id,
          actor,
          beforeTitle: typeof before?.title === 'string' ? before.title : null,
          afterTitle: typeof after?.title === 'string' ? after.title : null,
          currentTitle:
            typeof current?.doc.title === 'string' ? current.doc.title : null,
        })
      },
    },
  })
  setup([post])

  await commitDocument(
    'post',
    'one',
    { title: 'Original' },
    { actor: 'first-writer' },
  )
  await commitDocument(
    'post',
    'one',
    { title: 'Updated' },
    { actor: 'second-writer' },
  )

  expect(observed).toEqual([
    {
      id: 'one',
      actor: 'first-writer',
      beforeTitle: null,
      afterTitle: 'Original',
      currentTitle: null,
    },
    {
      id: 'one',
      actor: 'second-writer',
      beforeTitle: 'Original',
      afterTitle: 'Updated',
      currentTitle: 'Original',
    },
  ])
})

it('rolls back a commit veto and runs the hook on approved changes and deletes', async () => {
  const observed: Array<{ before: string | null; after: string | null }> = []
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: {
      beforeCommit: async ({ before, after }) => {
        const beforeTitle =
          typeof before?.title === 'string' ? before.title : null
        const afterTitle = typeof after?.title === 'string' ? after.title : null
        observed.push({ before: beforeTitle, after: afterTitle })
        if (afterTitle === 'Blocked') {
          throw new CmsError('This title is reserved.', 'VALIDATION_FAILED')
        }
        if (beforeTitle === 'Protected' && after === null) {
          throw new CmsError(
            'This document cannot be deleted.',
            'VALIDATION_FAILED',
          )
        }
      },
    },
  })
  setup([post])

  await commitDocument('post', 'live', { title: 'Live' })
  await commitDocument('post', 'protected', { title: 'Protected' })
  observed.length = 0
  await expect(
    commitDocument('post', 'live', { title: 'Blocked' }),
  ).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  })
  const staged = await stageWrite({
    collection: 'post',
    docId: 'reviewed',
    type: 'create',
    doc: { title: 'Approved' },
    actor: 'author',
  })
  await expect(deleteDocument('post', 'protected')).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  })
  expect(observed).toEqual([
    { before: 'Live', after: 'Blocked' },
    { before: 'Protected', after: null },
  ])

  await approve(staged.id, { approver: 'reviewer', publish: true })
  expect(observed.at(-1)).toEqual({ before: null, after: 'Approved' })
  await deleteDocument('post', 'reviewed', { actor: 'reviewer' })
  expect(observed.at(-1)).toEqual({ before: 'Approved', after: null })

  const { getStorage } = await import('../src/server')
  const storage = await getStorage()
  expect((await storage.getDocument('post', 'live'))?.doc.title).toBe('Live')
  expect(await storage.maxRevision('post', 'live')).toBe(1)
  expect(
    (await storage.getDocument('post', 'protected'))?.deletedAt,
  ).toBeFalsy()
  expect(await storage.maxRevision('post', 'protected')).toBe(1)
  expect(
    (await storage.getDocument('post', 'reviewed'))?.deletedAt,
  ).toBeTruthy()
})

it('rejects guarded live writes on a batch adapter before persisting them', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: { beforeCommit: () => {} },
  })
  setup([post], {}, 'batch')

  await expect(
    commitDocument('post', 'batch-doc', { title: 'Not persisted' }),
  ).rejects.toMatchObject({ code: 'NOT_CONFIGURED' })
  const { getStorage } = await import('../src/server')
  expect(await (await getStorage()).getDocument('post', 'batch-doc')).toBeNull()
})

it('rejects release activation on a batch adapter before applying the release', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: { beforeCommit: () => {} },
  })
  setup([post], { publishing: releasedPublishing() })

  const pending = await stageWrite({
    collection: 'post',
    docId: 'release-doc',
    type: 'create',
    doc: { title: 'Pending release', published: true },
    actor: 'author',
  })
  await approve(pending.id, { approver: 'publisher', publish: true })

  const { getStorage } = await import('../src/server')
  const storage = await getStorage()
  const before = await storage.getDocument('post', 'release-doc')
  Object.defineProperty(storage, 'transactionMode', { value: 'batch' })
  await expect(goLive({ actor: 'publisher' })).rejects.toMatchObject({
    code: 'NOT_CONFIGURED',
  })
  expect(await storage.getDocument('post', 'release-doc')).toEqual(before)
  expect(await storage.getLiveRelease()).toBeNull()
  expect(await storage.listPendingReleaseChanges()).toContainEqual(
    expect.objectContaining({ id: 'release-doc' }),
  )
})

it('vetoes generated redirect writes and leaves the published URL unchanged', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    path: (doc) => (typeof doc.slug === 'string' ? `/posts/${doc.slug}` : null),
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'slug' },
    ],
  })
  const redirect = defineCollection({
    ...redirectsCollection(),
    hooks: {
      beforeCommit: ({ after }) => {
        if (after?.to === '/posts/next') {
          throw new CmsError('Redirect is reserved.', 'VALIDATION_FAILED')
        }
      },
    },
  })
  setup([post, redirect])

  await commitDocument('post', 'article', {
    title: 'Article',
    slug: 'old',
    published: true,
  })
  await expect(
    commitDocument('post', 'article', {
      title: 'Article',
      slug: 'next',
      published: true,
    }),
  ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

  const { getStorage } = await import('../src/server')
  const storage = await getStorage()
  expect((await storage.getDocument('post', 'article'))?.doc.slug).toBe('old')
  expect(
    (await storage.queryDocuments({ collections: ['redirect'] })).items,
  ).toEqual([])
})

it('guards translation unlink writes during a forced purge', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: {
      beforeCommit: ({ id, after }) => {
        if (id === 'fr' && after && !after.translationOf) {
          throw new CmsError(
            'This translation cannot be unlinked.',
            'VALIDATION_FAILED',
          )
        }
      },
    },
  })
  setup([post])

  await commitDocument('post', 'en', {
    title: 'Hello',
    translations: { fr: 'fr' },
  })
  await commitDocument('post', 'fr', {
    title: 'Bonjour',
    translationOf: 'en',
    locale: 'fr',
  })

  await expect(
    deleteDocument('post', 'en', { purge: true, force: true }),
  ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  const { getStorage } = await import('../src/server')
  const storage = await getStorage()
  expect((await storage.getDocument('post', 'en'))?.doc.title).toBe('Hello')
  expect((await storage.getDocument('post', 'fr'))?.doc.translationOf).toBe(
    'en',
  )
})

it('runs for release activation and rollback inside their shared transaction', async () => {
  const observed: Array<{ before: boolean | null; after: boolean | null }> = []
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
    hooks: {
      beforeCommit: async ({ before, after, tx }) => {
        const current = await tx.getDocument('post', 'release-post')
        expect(current?.published ?? null).toBe(after?.published ?? null)
        observed.push({
          before:
            typeof before?.published === 'boolean' ? before.published : null,
          after: typeof after?.published === 'boolean' ? after.published : null,
        })
      },
    },
  })
  setup([post], { publishing: releasedPublishing() })

  await commitDocument('post', 'release-post', {
    title: 'First',
    published: true,
  })
  expect(observed).toEqual([])
  const { release } = await goLive({ actor: 'publisher' })
  expect(observed).toEqual([{ before: false, after: true }])

  await rollbackRelease({ actor: 'publisher', releaseId: release.id })
  expect(observed).toEqual([
    { before: false, after: true },
    { before: true, after: false },
  ])
})

it('validates a multi-document release against the complete pending transaction state', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: {
      beforeCommit: async ({ id, after, tx }) => {
        if (id !== 'first' || after?.title !== 'New first') return
        const sibling = await tx.getDocument('post', 'second')
        if (sibling?.doc.title !== 'New second') {
          throw new CmsError(
            'The related document update is missing from this release.',
            'VALIDATION_FAILED',
          )
        }
      },
    },
  })
  setup([post], { publishing: releasedPublishing() })

  await commitDocument('post', 'first', { title: 'First', published: true })
  await commitDocument('post', 'second', { title: 'Second', published: true })
  await goLive({ actor: 'publisher' })

  await commitDocument('post', 'first', { title: 'New first', published: true })
  await commitDocument('post', 'second', {
    title: 'New second',
    published: true,
  })
  await expect(goLive({ actor: 'publisher' })).resolves.toMatchObject({
    release: { status: 'live' },
  })
})

it('rolls back release writes when a beforeCommit hook vetoes the release', async () => {
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    hooks: {
      beforeCommit: ({ after }) => {
        if (after?.title === 'Blocked release') {
          throw new CmsError('This release is blocked.', 'VALIDATION_FAILED')
        }
      },
    },
  })
  setup([post], { publishing: releasedPublishing() })

  await commitDocument('post', 'release-post', {
    title: 'Published',
    published: true,
  })
  await goLive({ actor: 'publisher' })
  await commitDocument('post', 'release-post', {
    title: 'Blocked release',
    published: true,
  })

  await expect(goLive({ actor: 'publisher' })).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  })
  const { getStorage } = await import('../src/server')
  const storage = await getStorage()
  expect((await storage.getDocument('post', 'release-post'))?.doc.title).toBe(
    'Published',
  )
  expect(await storage.getLiveRelease()).toMatchObject({ status: 'live' })
  expect(await storage.listPendingReleaseChanges()).toContainEqual(
    expect.objectContaining({
      collection: 'post',
      id: 'release-post',
      pendingReleaseRevision: expect.any(Number),
    }),
  )
})

it('runs inside the transaction that publishes a due scheduled document', async () => {
  const observed: Array<{ before: boolean | null; after: boolean | null }> = []
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
    hooks: {
      beforeCommit: async ({ before, after, tx }) => {
        const current = await tx.getDocument('post', 'scheduled-post')
        expect(current?.published ?? null).toBe(before?.published ?? null)
        observed.push({
          before:
            typeof before?.published === 'boolean' ? before.published : null,
          after: typeof after?.published === 'boolean' ? after.published : null,
        })
      },
    },
  })
  setup([post])

  await commitDocument('post', 'scheduled-post', {
    title: 'Scheduled',
    published: false,
  })
  observed.length = 0
  await scheduleDocument('post', 'scheduled-post', '2026-12-22T00:00:00.000Z')
  observed.length = 0
  const results = await runScheduledPublishing('2026-12-23T00:00:00.000Z')

  expect(results).toContainEqual(
    expect.objectContaining({ id: 'scheduled-post' }),
  )
  expect(observed).toEqual([{ before: false, after: true }])
})

it('does not let a beforeCommit veto a scheduled unpublish', async () => {
  const calls: Array<boolean | null> = []
  const post = defineCollection({
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
    hooks: {
      beforeCommit: ({ after }) => {
        const published =
          typeof after?.published === 'boolean' ? after.published : null
        calls.push(published)
        if (published === false) {
          throw new CmsError(
            'This document cannot be unpublished.',
            'VALIDATION_FAILED',
          )
        }
      },
    },
  })
  setup([post])

  await commitDocument('post', 'expires', {
    title: 'Temporary',
    published: true,
    unpublishAt: '2099-01-01T00:00:00.000Z',
  })
  calls.length = 0
  const results = await runScheduledPublishing('2099-01-02T00:00:00.000Z')

  expect(results).toHaveLength(0)
  expect(calls).toEqual([])
  const { getStorage } = await import('../src/server')
  expect(
    (await (await getStorage()).getDocument('post', 'expires'))?.doc,
  ).toMatchObject({
    published: false,
  })
})
