import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '../src/config'
import type {
  CmsConfig,
  CmsWebhook,
  EventHandlerDefinition,
} from '../src/index'
import { defineEventHandler } from '../src/index'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  listDeadLetterEvents,
  runEventDispatch,
  signWebhook,
  unpublishDocument,
  verifyWebhookSignature,
} from '../src/server'

/**
 * Webhook delivery rides the durable transactional outbox: enqueued in the
 * commit transaction, delivered by the dispatcher with its retry/backoff +
 * dead-letter machinery, exactly once per matching hook, with the original
 * HMAC wire contract preserved.
 */
describe('webhooks via the durable outbox', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-webhooks-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    vi.unstubAllGlobals()
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(options: {
    dataDir: string
    webhooks?: Array<CmsWebhook>
    eventHandlers?: ReadonlyArray<EventHandlerDefinition>
    events?: CmsConfig['events']
  }) {
    defineCms({
      dataDir: options.dataDir,
      collections: {
        post: {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        } as any,
        note: {
          name: 'note',
          label: 'Notes',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        } as any,
      },
      blockTypes: [],
      // Manual dispatch keeps delivery deterministic in tests.
      events: { dispatch: 'manual', ...options.events },
      ...(options.webhooks ? { webhooks: options.webhooks } : {}),
      ...(options.eventHandlers
        ? { eventHandlers: options.eventHandlers }
        : {}),
    })
  }

  interface Call {
    url: string
    body: string
    headers: Record<string, string>
    status: number
  }

  /** Stub `fetch` and record each webhook POST. `status` can be a function. */
  function captureFetch(status: number | ((call: number) => number) = 200) {
    const calls: Array<Call> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const code =
          typeof status === 'function' ? status(calls.length) : status
        calls.push({
          url,
          body: init.body as string,
          headers: init.headers as Record<string, string>,
          status: code,
        })
        return new Response(null, { status: code })
      }),
    )
    return calls
  }

  /** Drain the outbox to quiescence. */
  async function deliver(now?: string) {
    for (let i = 0; i < 20; i++) {
      const r = await runEventDispatch(now ? { now } : undefined)
      if (r.claimed === 0) break
    }
  }

  it('enqueues transactionally and delivers publish/unpublish/delete, signed', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [{ url: 'https://hooks.test/cms', secret: () => 'topsecret' }],
    })

    // publish
    await commitDocument('post', 'p', { title: 'Hello', published: true })
    // unpublish
    await unpublishDocument('post', 'p', { actor: 'human' })
    // delete
    await deleteDocument('post', 'p')

    // Nothing delivered until the dispatcher runs (off the write path).
    expect(calls).toEqual([])

    await deliver()

    const events = calls.map((c) => c.headers['x-cms-event'])
    expect(events).toEqual(['publish', 'unpublish', 'delete'])

    // Wire contract: HMAC-SHA256 over `<timestamp>.<body>`, x-cms-* headers.
    const publish = calls[0]!
    expect(publish.headers['x-cms-delivery']).toBeTruthy()
    expect(publish.headers['x-cms-timestamp']).toBeTruthy()
    expect(JSON.parse(publish.body)).toMatchObject({
      event: 'publish',
      collection: 'post',
      id: 'p',
      doc: { title: 'Hello' },
    })
    expect(publish.headers['x-cms-signature']).toBe(
      await signWebhook(
        'topsecret',
        publish.headers['x-cms-timestamp']!,
        publish.body,
      ),
    )
    expect(
      await verifyWebhookSignature({
        secret: 'topsecret',
        body: publish.body,
        timestamp: publish.headers['x-cms-timestamp']!,
        signature: publish.headers['x-cms-signature']!,
      }),
    ).toBe(true)

    // delete carries no doc.
    expect(JSON.parse(calls[2]!.body).doc).toBeUndefined()
  })

  it('does not deliver each webhook more than once', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [{ url: 'https://hooks.test/cms' }],
    })
    await commitDocument('post', 'p', { title: 'A', published: true })
    // Drain repeatedly: a delivered row is marked done, never re-claimed.
    await deliver()
    await deliver()
    await deliver()
    expect(
      calls.filter((c) => c.headers['x-cms-event'] === 'publish'),
    ).toHaveLength(1)
  })

  it('fans out one delivery per matching hook with per-hook scoping', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [
        // All events, only `post`.
        { url: 'https://a.test', collections: ['post'] },
        // Only `change`, all collections.
        { url: 'https://b.test', events: ['change'] },
        // Only `note`.
        { url: 'https://c.test', collections: ['note'] },
      ],
    })
    await commitDocument('post', 'p', { title: 'A', published: true })
    await deliver()

    const byUrl = (u: string) =>
      calls.filter((c) => c.url === u).map((c) => c.headers['x-cms-event'])
    // Hook A: default events (publish/unpublish/delete) on post → publish only.
    expect(byUrl('https://a.test')).toEqual(['publish'])
    // Hook B: change on any collection → change.
    expect(byUrl('https://b.test')).toEqual(['change'])
    // Hook C: scoped to `note`, saw nothing.
    expect(byUrl('https://c.test')).toEqual([])
  })

  it('retries then dead-letters a persistently failing webhook', async () => {
    const calls = captureFetch(500) // always a retryable 5xx
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setup({
      dataDir: makeTempDir(),
      events: { maxAttempts: 3, baseRetryMs: 1, maxRetryMs: 5 },
      webhooks: [{ url: 'https://flaky.test' }],
    })
    await commitDocument('post', 'p', { title: 'A', published: true })

    // Drive attempts from a fixed future "now" so backoff never defers a claim.
    const future = '2999-01-01T00:00:00.000Z'
    const r1 = await runEventDispatch({ now: future })
    expect(r1.retried).toBe(1)
    const r2 = await runEventDispatch({ now: future })
    expect(r2.retried).toBe(1)
    const r3 = await runEventDispatch({ now: future })
    expect(r3.deadLettered).toBe(1)

    expect(calls).toHaveLength(3)
    const dead = await listDeadLetterEvents()
    expect(dead).toHaveLength(1)
    expect(dead[0]?.type).toBe('webhook')
    expect(dead[0]?.error).toContain('HTTP 500')
  })

  it('does not retry a non-retryable 4xx (dead-letters immediately)', async () => {
    const calls = captureFetch(404)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    setup({
      dataDir: makeTempDir(),
      webhooks: [{ url: 'https://gone.test' }],
    })
    await commitDocument('post', 'p', { title: 'A', published: true })
    const r = await runEventDispatch()
    expect(r.deadLettered).toBe(1)
    expect(calls).toHaveLength(1)
    const dead = await listDeadLetterEvents()
    expect(dead).toHaveLength(1)
    expect(dead[0]?.error).toContain('HTTP 404')
  })

  it('does not fire webhooks for handler-caused (cascaded) writes (loop prevention)', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [{ url: 'https://hooks.test', events: ['change'] }],
      eventHandlers: [
        // On any post create, the handler writes a note. That cascaded write
        // is depth 1 and must NOT enqueue a webhook.
        defineEventHandler({
          id: 'spawn-note',
          on: 'document.created',
          collection: 'post',
          access: { collections: ['note'] },
          run: async ({ cms }) => {
            await cms.createDocument('note', 'n', { title: 'spawned' })
          },
        }),
      ],
    })
    await commitDocument('post', 'p', { title: 'A' })
    // Drain until quiet (the handler's write enqueues more outbox work).
    await deliver()

    // Only the direct post change fired a webhook; the cascaded note did not.
    const urls = calls.map((c) => JSON.parse(c.body).collection)
    expect(urls).toEqual(['post'])
    expect(urls).not.toContain('note')
  })
})
