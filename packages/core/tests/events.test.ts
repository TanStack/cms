import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineEventHandler, slugify } from '../src/index'
import type { CmsConfig, EventHandlerDefinition } from '../src/index'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  getStorage,
  listDeadLetterEvents,
  listEventSchedules,
  runEventDispatch,
  systemContext,
  getAs,
} from '../src/server'
import { defineCms } from '../src/config'

describe('async events: outbox, dispatcher, hooks', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-events-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(options: {
    dataDir: string
    eventHandlers?: ReadonlyArray<EventHandlerDefinition>
    events?: CmsConfig['events']
    hooks?: Record<string, unknown>
  }) {
    defineCms({
      dataDir: options.dataDir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          slugField: 'slug',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
          ...(options.hooks ? { hooks: options.hooks } : {}),
        } as any,
        {
          name: 'log',
          label: 'Log',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        } as any,
      ],
      blockTypes: [],
      // Manual dispatch keeps delivery deterministic in tests.
      events: { dispatch: 'manual', ...options.events },
      ...(options.eventHandlers
        ? { eventHandlers: options.eventHandlers }
        : {}),
    })
  }

  // --- Acceptance #1: sync preValidate mutation is persisted --------------
  it('runs a preValidate hook that slugifies before validation', async () => {
    setup({
      dataDir: makeTempDir(),
      hooks: {
        preValidate: ({ doc }: any) => ({ slug: slugify(String(doc.title)) }),
      },
    })
    await commitDocument('post', 'p1', { title: 'Hello There World' })
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.slug).toBe('hello-there-world')
  })

  // --- Acceptance #2: throw in postValidate rolls everything back ----------
  it('a throwing postValidate hook aborts: no doc, no revision, no outbox row', async () => {
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({ on: 'document.created', run: () => {} }),
      ],
      hooks: {
        postValidate: () => {
          throw new Error('nope')
        },
      },
    })
    await expect(commitDocument('post', 'p1', { title: 'Hi' })).rejects.toThrow(
      'nope',
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'p1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    const result = await runEventDispatch()
    // Nothing was ever enqueued.
    expect(result.claimed).toBe(0)
  })

  // --- Acceptance #3: delivery is off the write path + survives restart ---
  it('does not run handlers on the write path, and redelivers after a restart', async () => {
    const dir = makeTempDir()
    const ran: Array<string> = []
    const handler = defineEventHandler({
      on: 'document.created',
      collection: 'post',
      run: async ({ event }) => {
        ran.push(event.documentId as string)
      },
    })
    setup({ dataDir: dir, eventHandlers: [handler] })

    await commitDocument('post', 'p1', { title: 'Hi' })
    // The commit returned without waiting on the handler.
    expect(ran).toEqual([])

    // Simulate a process restart before the dispatcher ever ran.
    await closeStore()
    setup({ dataDir: dir, eventHandlers: [handler] })

    const result = await runEventDispatch()
    expect(ran).toEqual(['p1'])
    expect(result.delivered).toBe(1)
  })

  // --- Acceptance #4: document.updated carries before/after + changedFields
  it('document.updated carries previous snapshot and changedFields', async () => {
    const seen: Array<any> = []
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({
          on: 'document.updated',
          collection: 'post',
          run: ({ event }) => {
            seen.push(event)
          },
        }),
      ],
    })
    await commitDocument('post', 'p1', { title: 'First', published: false })
    await commitDocument('post', 'p1', { title: 'Second', published: false })
    await runEventDispatch()

    expect(seen).toHaveLength(1)
    const event = seen[0]
    expect((event.previous as any).title).toBe('First')
    expect((event.payload as any).title).toBe('Second')
    expect(event.changedFields).toContain('title')
    expect(event.changedFields).not.toContain('_revision')
  })

  it('hands each handler a system access context, the same one its cms reads as', async () => {
    const seen: Array<any> = []
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({
          id: 'audit',
          on: 'document.created',
          collection: 'post',
          run: async ({ access, cms }) => {
            seen.push({
              access,
              same: cms.access === access,
              doc: await cms.readDocument('post', 'p1'),
            })
          },
        }),
      ],
    })
    await commitDocument('post', 'p1', { title: 'Draft', published: false })
    await runEventDispatch()
    expect(seen).toHaveLength(1)
    expect(seen[0].access.actor).toEqual({
      kind: 'system',
      reason: 'event handler audit',
    })
    expect(seen[0].access.mode).toBe('edit')
    expect(seen[0].same).toBe(true)
    expect(seen[0].doc?.title).toBe('Draft')
  })

  // --- Acceptance #5: write-back does not refire; causationId chain visible
  it('prevents loops via a depth cap while exposing the causation chain', async () => {
    const created: Array<string> = []
    const chain: Array<{ id: string; depth?: number; causationId?: string }> =
      []
    let n = 0
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        // Fires only for direct writes (default maxDepth 0). Its own write-back
        // would be depth 1, so it never refires itself.
        defineEventHandler({
          id: 'spawn',
          on: 'document.created',
          collection: 'post',
          run: async ({ event, cms }) => {
            created.push(event.documentId as string)
            if (n++ === 0) {
              await cms.createDocument('post', 'child', { title: 'Child' })
            }
          },
        }),
        // An observer that opts into the chain so it can record the depth-1
        // event and its causationId.
        defineEventHandler({
          id: 'observe',
          on: 'document.created',
          collection: 'post',
          maxDepth: 5,
          run: ({ event }) => {
            chain.push({
              id: event.id,
              depth: event.causationDepth,
              causationId: event.causationId,
            })
          },
        }),
      ],
    })

    await commitDocument('post', 'root', { title: 'Root' })
    // Drain until quiet: the child event is enqueued mid-delivery, so it is
    // picked up on a subsequent sweep (as it would be in production).
    for (let i = 0; i < 5; i++) {
      const r = await runEventDispatch()
      if (r.claimed === 0) break
    }

    // `spawn` ran once (for root). The child it created did not refire it.
    expect(created).toEqual(['root'])
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'child',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()

    // `observe` saw both the root (depth 0) and the child (depth 1), and the
    // child event's causationId chains back to the root event.
    const depth0 = chain.find((c) => c.depth === 0)
    const depth1 = chain.find((c) => c.depth === 1)
    expect(depth0).toBeDefined()
    expect(depth1).toBeDefined()
    expect(depth1?.causationId).toBe(depth0?.id)
  })

  // --- Acceptance #6: retry with backoff, dead-letter, failed/disabled -----
  it('retries a failing handler, dead-letters it, and emits handler events', async () => {
    const failedEvents: Array<any> = []
    const disabledEvents: Array<any> = []
    setup({
      dataDir: makeTempDir(),
      events: {
        maxAttempts: 3,
        disableAfter: 3,
        baseRetryMs: 1,
        maxRetryMs: 5,
      },
      eventHandlers: [
        defineEventHandler({
          id: 'always-throws',
          on: 'document.created',
          collection: 'post',
          run: () => {
            throw new Error('boom')
          },
        }),
        defineEventHandler({
          on: 'handler.failed',
          run: ({ event }) => {
            failedEvents.push(event.payload)
          },
        }),
        defineEventHandler({
          on: 'handler.disabled',
          run: ({ event }) => {
            disabledEvents.push(event.payload)
          },
        }),
      ],
    })

    await commitDocument('post', 'p1', { title: 'Hi' })

    // Drive attempts from a fixed future "now" so each sweep re-claims the
    // event regardless of its backoff timestamp.
    const future = '2999-01-01T00:00:00.000Z'
    const r1 = await runEventDispatch({ now: future })
    expect(r1.retried).toBe(1)
    const r2 = await runEventDispatch({ now: future })
    expect(r2.retried).toBe(1)
    const r3 = await runEventDispatch({ now: future })
    expect(r3.deadLettered).toBe(1)

    // Deliver the handler.failed / handler.disabled events that were enqueued.
    await runEventDispatch({ now: future })
    await runEventDispatch({ now: future })

    const dead = await listDeadLetterEvents()
    expect(dead).toHaveLength(1)
    expect(dead[0]?.error).toContain('boom')
    expect(failedEvents.length).toBeGreaterThanOrEqual(3)
    expect(disabledEvents).toHaveLength(1)
    expect(disabledEvents[0]?.handlerId).toBe('always-throws')
  })

  // --- Acceptance #7: cron persists across restart and fires once per tick -
  it('persists cron schedules across restart and fires once per tick', async () => {
    const dir = makeTempDir()
    const runs: Array<string> = []
    const cron = defineEventHandler({
      id: 'nightly',
      on: 'cron',
      schedule: '* * * * *',
      run: ({ event }) => {
        runs.push((event.payload as any).runAt)
      },
    })
    setup({ dataDir: dir, eventHandlers: [cron] })

    const t0 = '2026-06-01T00:00:00.000Z'
    await runEventDispatch({ now: t0 })
    // The engine also registers a built-in `asset:orphan-sweep` schedule, so
    // filter to this test's handler.
    const nightlyBefore = (await listEventSchedules()).filter(
      (s) => s.handlerId === 'nightly',
    )
    expect(nightlyBefore).toHaveLength(1)
    expect(runs).toEqual([]) // not due yet

    // Restart: the schedule row must still be there.
    await closeStore()
    setup({ dataDir: dir, eventHandlers: [cron] })
    const nightlyAfter = (await listEventSchedules()).filter(
      (s) => s.handlerId === 'nightly',
    )
    expect(nightlyAfter).toHaveLength(1)
    expect(nightlyAfter[0]?.id).toBe(nightlyBefore[0]?.id)

    // Two dispatchers racing the same due tick must fire the handler once.
    const t1 = '2026-06-01T00:05:00.000Z'
    await Promise.all([
      runEventDispatch({ now: t1 }),
      runEventDispatch({ now: t1 }),
    ])
    // Deliver the single enqueued cron event.
    await runEventDispatch({ now: t1 })
    expect(runs).toHaveLength(1)
  })

  // --- Acceptance #8: at-least-once — a crash mid-batch is recovered -------
  it('recovers events a crashed dispatcher left claimed (at-least-once)', async () => {
    const delivered: Array<string> = []
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({
          on: 'document.created',
          collection: 'post',
          run: ({ event }) => {
            delivered.push(event.documentId as string)
          },
        }),
      ],
    })
    await commitDocument('post', 'a', { title: 'A' })
    await commitDocument('post', 'b', { title: 'B' })

    // Simulate a dispatcher that claimed the batch and then crashed before
    // delivering anything.
    const storage = await getStorage()
    const claimed = await storage.claimEvents!(new Date().toISOString(), 10)
    expect(claimed.length).toBeGreaterThanOrEqual(2)
    expect(delivered).toEqual([])

    // A later sweep (far enough in the future that the claim is stale)
    // reclaims and delivers them.
    const future = '2999-01-01T00:00:00.000Z'
    await runEventDispatch({ now: future })
    expect(delivered.sort()).toEqual(['a', 'b'])
  })

  // --- Scope enforcement: writes outside declared collections fail closed --
  it('fails closed when a handler writes outside its declared collections', async () => {
    const failures: Array<any> = []
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({
          id: 'scoped',
          on: 'document.created',
          collection: 'post',
          access: { collections: ['log'] },
          run: async ({ cms }) => {
            // Allowed:
            await cms.createDocument('log', 'l1', { title: 'ok' })
            // Not allowed — should throw:
            await cms.createDocument('post', 'nope', { title: 'bad' })
          },
        }),
        defineEventHandler({
          on: 'handler.failed',
          run: ({ event }) => {
            failures.push(event.payload)
          },
        }),
      ],
      events: { maxAttempts: 1 },
    })
    await commitDocument('post', 'p1', { title: 'Hi' })
    await runEventDispatch()
    await runEventDispatch()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'log',
          id: 'l1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'nope',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(
      failures.some((f) => String(f.error).includes('may not write')),
    ).toBe(true)
  })

  // --- deletes produce document.deleted with the last snapshot ------------
  it('emits document.deleted with the last snapshot', async () => {
    const deletes: Array<any> = []
    setup({
      dataDir: makeTempDir(),
      eventHandlers: [
        defineEventHandler({
          on: 'document.deleted',
          collection: 'post',
          run: ({ event }) => {
            deletes.push(event)
          },
        }),
      ],
    })
    await commitDocument('post', 'p1', { title: 'Doomed' })
    await deleteDocument('post', 'p1')
    await runEventDispatch()
    expect(deletes).toHaveLength(1)
    expect((deletes[0].payload as any).id).toBe('p1')
    expect((deletes[0].previous as any).title).toBe('Doomed')
  })
})
