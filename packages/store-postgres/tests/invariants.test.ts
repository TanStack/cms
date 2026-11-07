import { afterEach, describe, expect, it } from 'vitest'
import { defineCms, runWithCmsConfig } from '@tanstack/cms-core'
import type { CmsConfig, ResolvedCmsConfig } from '@tanstack/cms-core'
import {
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  exportContent,
  getStorage,
  importContent,
  reject,
  runEventDispatch,
  stageWrite,
  systemContext,
  listRevisionsAs,
  getAs,
} from '@tanstack/cms-core/server'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createCmsApiHandler } from '../../api/src/index'
import { createStorage, newPrefix, url } from './helpers'
import type { PostgresStorage } from '../src'

const author = {
  name: 'author',
  label: 'Authors',
  titleField: 'title',
  fields: [{ name: 'title', label: 'Title', type: 'text' as const }],
}
const post = {
  ...author,
  name: 'post',
  fields: [
    ...author.fields,
    {
      name: 'author',
      label: 'Author',
      type: 'relation' as const,
      collection: 'author',
    },
  ],
}
const singleton = { ...author, name: 'settings', isSingleton: true }
function config(
  storage: PostgresStorage,
  extra: Partial<CmsConfig> = {},
): ResolvedCmsConfig {
  return defineCms({
    collections: [post, author, singleton],
    blockTypes: [],
    storage,
    events: { dispatch: 'manual' },
    ...extra,
  })
}
function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
async function pair() {
  const prefix = newPrefix()
  const first = createStorage(prefix),
    second = createStorage(prefix)
  const a = config(first),
    b = config(second)
  await runWithCmsConfig(a, getStorage)
  await runWithCmsConfig(b, getStorage)
  return { first, second, a, b }
}
afterEach(closeStore)

describe.skipIf(!url)(
  'engine invariants across independent Postgres adapters',
  () => {
    it('claims one singleton slot for competing document ids', async () => {
      const { first, second, a, b } = await pair()
      const entered = gate(),
        resume = gate(),
        contender = gate()
      const transaction = first.transaction.bind(first)
      first.transaction = (fn) =>
        transaction((tx) =>
          fn({
            ...tx,
            queryDocuments: async (query) => {
              const result = await tx.queryDocuments(query)
              if (query.collections[0] === 'settings') {
                entered.resolve()
                await resume.promise
              }
              return result
            },
          }),
        )
      const other = second.transaction.bind(second)
      second.transaction = (fn) =>
        other((tx) =>
          fn({
            ...tx,
            lockCollection: async (collection) => {
              contender.resolve()
              await tx.lockCollection!(collection)
            },
          }),
        )
      const winner = runWithCmsConfig(a, () =>
        commitDocument('settings', 'one', { title: 'One' }),
      )
      await entered.promise
      const loser = runWithCmsConfig(b, () =>
        commitDocument('settings', 'two', { title: 'Two' }),
      )
      await contender.promise
      resume.resolve()
      const outcomes = await Promise.allSettled([winner, loser])
      expect(outcomes.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
      expect(
        (await first.queryDocuments({ collections: ['settings'] })).total,
      ).toBe(1)
    })

    it('serializes approval and rejection of the same proposal', async () => {
      const { first, a, b } = await pair()
      await runWithCmsConfig(a, () =>
        commitDocument('post', 'one', { title: 'Original' }),
      )
      const proposal = await runWithCmsConfig(a, () =>
        stageWrite({
          collection: 'post',
          docId: 'one',
          type: 'update',
          doc: { title: 'Approved' },
          actor: 'agent',
        }),
      )
      const entered = gate(),
        resume = gate()
      const transaction = first.transaction.bind(first)
      let pause = true
      first.transaction = (fn) =>
        transaction((tx) =>
          fn({
            ...tx,
            getDocument: async (...args) => {
              const result = await tx.getDocument(...args)
              if (pause) {
                pause = false
                entered.resolve()
                await resume.promise
              }
              return result
            },
          }),
        )
      const approving = runWithCmsConfig(a, () => approve(proposal.id))
      await entered.promise
      const rejecting = runWithCmsConfig(b, () => reject(proposal.id))
      const decision = rejecting.then(
        () => 'rejected',
        () => 'conflict',
      )
      // Give the competing transaction a chance to reach the held slot.
      await Promise.race([
        decision,
        new Promise((done) => setTimeout(done, 30)),
      ])
      resume.resolve()
      expect(
        (await Promise.allSettled([approving, rejecting])).map((r) => r.status),
      ).toEqual(['fulfilled', 'rejected'])
      expect((await first.getDocument('post', 'one'))?.doc.title).toBe(
        'Approved',
      )
      expect(
        (await first.listAudit()).filter((entry) => entry.id === proposal.id),
      ).toMatchObject([{ decision: 'approved' }])
    })

    it('rechecks proposal versions after waiting for a concurrent replacement', async () => {
      const { first, second, a, b } = await pair()
      await runWithCmsConfig(a, () =>
        commitDocument('post', 'one', { title: 'Original' }),
      )
      const proposal = await runWithCmsConfig(a, () =>
        stageWrite({
          collection: 'post',
          docId: 'one',
          type: 'update',
          doc: { title: 'Old' },
          actor: 'agent',
        }),
      )
      const held = gate(),
        resume = gate(),
        reading = gate()
      const blocker = first.transaction(async (tx) => {
        await tx.getDocument('post', 'one')
        held.resolve()
        await resume.promise
        await tx.putPending({
          ...proposal,
          version: proposal.version! + 1,
          after: { title: 'Replacement' },
        })
      })
      await held.promise
      const transaction = second.transaction.bind(second)
      second.transaction = (fn) =>
        transaction((tx) =>
          fn({
            ...tx,
            getPending: (id) => {
              reading.resolve()
              return tx.getPending(id)
            },
          }),
        )
      const approving = runWithCmsConfig(b, () => approve(proposal.id))
      const refused = expect(approving).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      await reading.promise
      resume.resolve()
      await blocker
      await refused
      expect((await first.getPending(proposal.id))?.after.title).toBe(
        'Replacement',
      )
      expect((await first.getDocument('post', 'one'))?.doc.title).toBe(
        'Original',
      )
    })

    it('holds a relation target until its referencing write commits', async () => {
      const { first, a, b } = await pair()
      await runWithCmsConfig(a, () =>
        commitDocument('author', 'ann', { title: 'Ann' }),
      )
      const entered = gate(),
        resume = gate()
      const transaction = first.transaction.bind(first)
      first.transaction = (fn) =>
        transaction((tx) =>
          fn({
            ...tx,
            getDocuments: async (...args) => {
              const result = await tx.getDocuments(...args)
              if (args[0] === 'author') {
                entered.resolve()
                await resume.promise
              }
              return result
            },
          }),
        )
      const writing = runWithCmsConfig(a, () =>
        commitDocument('post', 'one', { title: 'Post', author: 'ann' }),
      )
      await entered.promise
      const deleting = runWithCmsConfig(b, () =>
        deleteDocument('author', 'ann'),
      )
      const deleted = deleting.then(
        () => true,
        () => false,
      )
      await Promise.race([deleted, new Promise((done) => setTimeout(done, 30))])
      resume.resolve()
      expect(
        (await Promise.allSettled([writing, deleting])).map((r) => r.status),
      ).toEqual(['fulfilled', 'rejected'])
      expect(await first.getDocument('author', 'ann')).not.toBeNull()
    })

    it('claims each due cron tick once across dispatchers', async () => {
      const { first, second, a, b } = await pair()
      let runs = 0
      const handlers = [
        {
          id: 'clock',
          on: 'cron',
          schedule: '* * * * *',
          run() {
            runs++
          },
        },
      ]
      a.eventHandlers = handlers
      b.eventHandlers = handlers
      await runWithCmsConfig(a, () =>
        runEventDispatch({ now: '2026-01-01T00:00:00.000Z' }),
      )
      const held = gate(),
        otherRead = gate()
      const transaction = first.transaction.bind(first)
      first.transaction = (fn) =>
        transaction((tx) =>
          fn({
            ...tx,
            dueSchedules: async (now) => {
              const rows = await tx.dueSchedules!(now)
              held.resolve()
              await otherRead.promise
              return rows
            },
          }),
        )
      const other = second.transaction.bind(second)
      second.transaction = (fn) =>
        other((tx) =>
          fn({
            ...tx,
            dueSchedules: async (now) => {
              const rows = await tx.dueSchedules!(now)
              otherRead.resolve()
              return rows
            },
          }),
        )
      const winner = runWithCmsConfig(a, () =>
        runEventDispatch({ now: '2026-01-01T00:01:00.000Z' }),
      )
      await held.promise
      const loser = runWithCmsConfig(b, () =>
        runEventDispatch({ now: '2026-01-01T00:01:00.000Z' }),
      )
      await Promise.all([winner, loser])
      expect(runs).toBe(1)
    })

    it('restores live history and workflow into fresh Postgres, including translations and keys', async () => {
      const first = createStorage()
      const source = config(first)
      await commitDocument('post', 'en', { title: 'English' })
      await commitDocument('post', 'fr', {
        title: 'French',
        locale: 'fr',
        translationOf: 'en',
      })
      await stageWrite({
        collection: 'post',
        docId: 'new',
        type: 'create',
        doc: { title: 'Pending' },
        actor: 'agent',
      })
      const rejected = await stageWrite({
        collection: 'post',
        docId: 'en',
        type: 'update',
        doc: { title: 'Rejected' },
        actor: 'agent',
      })
      await reject(rejected.id)
      await first.putApiKey?.({
        id: 'key',
        name: 'Key',
        prefix: 'test',
        hash: 'hash',
        role: 'viewer',
        createdAt: new Date().toISOString(),
      })
      const archive = await exportContent({ revisions: true, workflow: true })
      const second = createStorage()
      config(second)
      await expect(importContent(archive)).resolves.toMatchObject({
        created: 2,
        revisions: 2,
      })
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
      ).toBe('en')
      expect(
        await listRevisionsAs(systemContext('test'), 'post', 'en'),
      ).toHaveLength(1)
      expect(await second.listPending()).toHaveLength(1)
      // The restored decisions, plus the restore's own import audit.
      expect(
        (await second.listAudit())
          .map((entry) => `${entry.action} ${entry.decision}`)
          .sort(),
      ).toEqual([
        'edit approved',
        'edit approved',
        'import approved',
        'import approved',
        'reject rejected',
        'submit transitioned',
        'submit transitioned',
      ])
      expect(await second.listApiKeys?.()).toHaveLength(1)
      expect(
        (await exportContent({ revisions: true, workflow: true })).documents,
      ).toEqual(archive.documents)
      await runWithCmsConfig(source, closeStore)
    })

    it('restores a revision-bearing embedded (PGlite) archive into fresh Postgres', async () => {
      const embedded = createPgliteStorage()
      defineCms({ collections: [post], blockTypes: [], storage: embedded })
      await commitDocument('post', 'one', { title: 'One' })
      const archive = await exportContent({ revisions: true, workflow: true })
      await closeStore()
      config(createStorage())
      await expect(importContent(archive)).resolves.toMatchObject({
        created: 1,
        revisions: 1,
      })
      expect(
        (await listRevisionsAs(systemContext('test'), 'post', 'one'))[0]?.doc
          .title,
      ).toBe('One')
    })

    it('persists each handler retry ceiling and completed deliveries through adapter restart', async () => {
      const prefix = newPrefix()
      const calls = { done: 0, once: 0, twice: 0 }
      const eventHandlers = [
        {
          id: 'done',
          on: 'document.created',
          run() {
            calls.done++
          },
        },
        {
          id: 'once',
          on: 'document.created',
          maxAttempts: 1,
          run() {
            calls.once++
            throw new Error('once')
          },
        },
        {
          id: 'twice',
          on: 'document.created',
          maxAttempts: 2,
          run() {
            calls.twice++
            throw new Error('twice')
          },
        },
      ]
      const events = {
        dispatch: 'manual' as const,
        baseRetryMs: 1,
        maxRetryMs: 1,
      }
      config(createStorage(prefix), { eventHandlers, events })
      await commitDocument('post', 'one', { title: 'One' })
      expect((await runEventDispatch()).retried).toBe(1)
      await closeStore()
      config(createStorage(prefix), { eventHandlers, events })
      expect(
        (
          await runEventDispatch({
            now: new Date(Date.now() + 60_000).toISOString(),
          })
        ).deadLettered,
      ).toBe(1)
      expect(calls).toEqual({ done: 1, once: 1, twice: 2 })
    })

    it('authorizes deletion SSE from its private snapshot after history cascades', async () => {
      config(createStorage(), {
        collections: [
          {
            ...post,
            access: { read: ({ doc }) => !doc || doc.title !== 'Hidden' },
          },
        ],
        auth: { getUser: () => ({ id: 'viewer', role: 'viewer' }) },
      })
      await commitDocument('post', 'hidden', { title: 'Hidden' })
      await commitDocument('post', 'mine', { title: 'Mine' })
      const stream = await createCmsApiHandler()(
        new Request('http://localhost/api/cms/v1/events'),
      )
      const reader = stream.body!.getReader()
      await reader.read()
      await deleteDocument('post', 'hidden', { purge: true })
      await deleteDocument('post', 'mine', { purge: true })
      let body = ''
      const decoder = new TextDecoder()
      while (!body.includes('"mine"')) {
        const next = await reader.read()
        body += decoder.decode(next.value)
      }
      await reader.cancel()
      expect(body).not.toContain('"hidden"')
      expect(body).not.toContain('Mine')
      expect(
        await listRevisionsAs(systemContext('test'), 'post', 'mine'),
      ).toEqual([])
    })
  },
)
