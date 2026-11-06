import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms, defineEventHandler } from '@tanstack/cms-core'
import type { CmsWebhook, EventHandlerDefinition } from '@tanstack/cms-core'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  getStorage,
  listDeadLetterEvents,
  listEventSchedules,
  runEventDispatch,
  signWebhook,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
import { createPostgresStorage } from '../src'
import { newPrefix, pool, url } from './helpers'

// The engine's async event system, end to end, over the real Postgres adapter:
// outbox atomicity, the FOR UPDATE SKIP LOCKED claim, retries/dead-letters,
// cron persistence, and loop prevention.
describe.skipIf(!url)('async events over Postgres', () => {
  afterEach(async () => {
    await closeStore()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function setup(options: {
    prefix: string
    eventHandlers?: ReadonlyArray<EventHandlerDefinition>
    events?: Record<string, unknown>
    webhooks?: Array<CmsWebhook>
  }) {
    defineCms({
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
        } as never,
        {
          name: 'log',
          label: 'Log',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        } as never,
      ],
      blockTypes: [],
      storage: createPostgresStorage({ pool: pool!, prefix: options.prefix }),
      events: { dispatch: 'manual', ...options.events },
      ...(options.eventHandlers
        ? { eventHandlers: options.eventHandlers }
        : {}),
      ...(options.webhooks ? { webhooks: options.webhooks } : {}),
    })
  }

  it('commits events in the write transaction and delivers them', async () => {
    const ran: Array<string> = []
    setup({
      prefix: newPrefix(),
      eventHandlers: [
        defineEventHandler({
          on: 'document.created',
          collection: 'post',
          run: ({ event }) => {
            ran.push(event.documentId as string)
          },
        }),
      ],
    })
    await commitDocument('post', 'p1', { title: 'Hi' })
    expect(ran).toEqual([]) // off the write path
    const result = await runEventDispatch()
    expect(ran).toEqual(['p1'])
    expect(result.delivered).toBe(1)
  })

  it('carries previous + changedFields on document.updated', async () => {
    const seen: Array<any> = []
    setup({
      prefix: newPrefix(),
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
    expect((seen[0].previous as any).title).toBe('First')
    expect(seen[0].changedFields).toContain('title')
  })

  it('retries with backoff, dead-letters, and auto-disables', async () => {
    const failed: Array<any> = []
    const disabled: Array<any> = []
    setup({
      prefix: newPrefix(),
      events: {
        maxAttempts: 3,
        disableAfter: 3,
        baseRetryMs: 1,
        maxRetryMs: 5,
      },
      eventHandlers: [
        defineEventHandler({
          id: 'boom',
          on: 'document.created',
          collection: 'post',
          run: () => {
            throw new Error('boom')
          },
        }),
        defineEventHandler({
          on: 'handler.failed',
          run: ({ event }) => {
            failed.push(event.payload)
          },
        }),
        defineEventHandler({
          on: 'handler.disabled',
          run: ({ event }) => {
            disabled.push(event.payload)
          },
        }),
      ],
    })
    await commitDocument('post', 'p1', { title: 'Hi' })
    const future = '2999-01-01T00:00:00.000Z'
    expect((await runEventDispatch({ now: future })).retried).toBe(1)
    expect((await runEventDispatch({ now: future })).retried).toBe(1)
    expect((await runEventDispatch({ now: future })).deadLettered).toBe(1)
    await runEventDispatch({ now: future })
    await runEventDispatch({ now: future })

    const dead = await listDeadLetterEvents()
    expect(dead).toHaveLength(1)
    expect(dead[0]?.error).toContain('boom')
    expect(failed.length).toBeGreaterThanOrEqual(3)
    expect(disabled[0]?.handlerId).toBe('boom')
  })

  it('persists cron schedules across restart and fires once per tick', async () => {
    const prefix = newPrefix()
    const runs: Array<string> = []
    const cron = defineEventHandler({
      id: 'nightly',
      on: 'cron',
      schedule: '* * * * *',
      run: ({ event }) => {
        runs.push((event.payload as any).runAt)
      },
    })
    setup({ prefix, eventHandlers: [cron] })
    const t0 = '2026-06-01T00:00:00.000Z'
    await runEventDispatch({ now: t0 })
    // The engine also registers a built-in `asset:orphan-sweep` schedule, so
    // filter to this test's handler.
    const nightly = async () =>
      (await listEventSchedules()).filter((s) => s.handlerId === 'nightly')
    expect(await nightly()).toHaveLength(1)
    expect(runs).toEqual([])

    // Restart: a new adapter on the same prefix (same tables).
    await closeStore()
    setup({ prefix, eventHandlers: [cron] })
    expect(await nightly()).toHaveLength(1)

    // Two dispatchers racing the same due tick fire the handler once.
    const t1 = '2026-06-01T00:05:00.000Z'
    await Promise.all([
      runEventDispatch({ now: t1 }),
      runEventDispatch({ now: t1 }),
    ])
    await runEventDispatch({ now: t1 })
    expect(runs).toHaveLength(1)
  })

  it('recovers events a crashed dispatcher left claimed (at-least-once)', async () => {
    const delivered: Array<string> = []
    setup({
      prefix: newPrefix(),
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
    const storage = await getStorage()
    const claimed = await storage.claimEvents!(new Date().toISOString(), 10)
    expect(claimed.length).toBeGreaterThanOrEqual(2)
    expect(delivered).toEqual([])
    // A later sweep reclaims the stale claim and delivers.
    await runEventDispatch({ now: '2999-01-01T00:00:00.000Z' })
    expect(delivered.sort()).toEqual(['a', 'b'])
  })

  it('prevents loops via the causation depth cap', async () => {
    const created: Array<string> = []
    let n = 0
    setup({
      prefix: newPrefix(),
      eventHandlers: [
        defineEventHandler({
          on: 'document.created',
          collection: 'post',
          run: async ({ event, cms }) => {
            created.push(event.documentId as string)
            if (n++ === 0)
              await cms.createDocument('post', 'child', { title: 'Child' })
          },
        }),
      ],
    })
    await commitDocument('post', 'root', { title: 'Root' })
    for (let i = 0; i < 5; i++) {
      const r = await runEventDispatch()
      if (r.claimed === 0) break
    }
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
  })

  it('emits document.deleted with the last snapshot', async () => {
    const deletes: Array<any> = []
    setup({
      prefix: newPrefix(),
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

  it('delivers durable webhooks through the outbox (signed), retrying to dead-letter', async () => {
    const calls: Array<{
      body: string
      headers: Record<string, string>
    }> = []
    let status = 200
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({
          body: init.body as string,
          headers: init.headers as Record<string, string>,
        })
        return new Response(null, { status })
      }),
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    setup({
      prefix: newPrefix(),
      events: { maxAttempts: 2, baseRetryMs: 1, maxRetryMs: 5 },
      webhooks: [{ url: 'https://hooks.test/pg', secret: () => 'pg-secret' }],
    })

    // publish → one webhook row enqueued in the write transaction.
    await commitDocument('post', 'p1', { title: 'Hi', published: true })
    expect(calls).toEqual([]) // off the write path

    const r = await runEventDispatch()
    expect(r.delivered).toBe(1)
    expect(calls).toHaveLength(1)
    const call = calls[0]!
    expect(call.headers['x-cms-event']).toBe('document.published')
    expect(call.headers['x-cms-signature']).toBe(
      await signWebhook(
        'pg-secret',
        call.headers['x-cms-timestamp']!,
        call.body,
      ),
    )

    // Now make the receiver fail persistently: it retries then dead-letters.
    status = 500
    await commitDocument('post', 'p1', { title: 'Hi again', published: true })
    const future = '2999-01-01T00:00:00.000Z'
    expect((await runEventDispatch({ now: future })).retried).toBe(1)
    expect((await runEventDispatch({ now: future })).deadLettered).toBe(1)
    const dead = await listDeadLetterEvents()
    expect(dead.some((d) => d.type === 'webhook')).toBe(true)
  })
})
