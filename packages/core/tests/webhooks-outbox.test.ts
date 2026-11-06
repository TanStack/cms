import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms } from '../src/config'
import type {
  CmsConfig,
  CmsContentEvent,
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
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        } as any,
        {
          name: 'note',
          label: 'Notes',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        } as any,
      ],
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
    expect(events).toEqual([
      'document.published',
      'document.unpublished',
      'document.deleted',
    ])

    // Wire contract: HMAC-SHA256 over `<timestamp>.<body>`, x-cms-* headers.
    const publish = calls[0]!
    expect(publish.headers['x-cms-delivery']).toBeTruthy()
    expect(publish.headers['x-cms-timestamp']).toBeTruthy()
    expect(JSON.parse(publish.body)).toMatchObject({
      event: 'document.published',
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
      calls.filter((c) => c.headers['x-cms-event'] === 'document.published'),
    ).toHaveLength(1)
  })

  it('fans out one delivery per matching hook with per-hook scoping', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [
        // All events, only `post`.
        { url: 'https://a.test', collections: ['post'] },
        // Only `document.created`, all collections.
        { url: 'https://b.test', events: ['document.created'] },
        // Only `note`.
        { url: 'https://c.test', collections: ['note'] },
      ],
    })
    await commitDocument('post', 'p', { title: 'A', published: true })
    await deliver()

    const byUrl = (u: string) =>
      calls.filter((c) => c.url === u).map((c) => c.headers['x-cms-event'])
    // Hook A: default events on post → the publish only, not the create.
    expect(byUrl('https://a.test')).toEqual(['document.published'])
    // Hook B: creates on any collection.
    expect(byUrl('https://b.test')).toEqual(['document.created'])
    // Hook C: scoped to `note`, saw nothing.
    expect(byUrl('https://c.test')).toEqual([])
  })

  it('refuses the removed short event names, naming the replacement', () => {
    expect(() =>
      setup({
        dataDir: makeTempDir(),
        webhooks: [
          {
            url: 'https://publish.test',
            events: ['publish'] as unknown as Array<CmsContentEvent>,
          },
        ],
      }),
    ).toThrow(/'publish' was removed; use 'document.published'/)
  })

  it('matches document.* names and delivers them', async () => {
    const calls = captureFetch()
    setup({
      dataDir: makeTempDir(),
      webhooks: [
        { url: 'https://publish.test', events: ['document.published'] },
        {
          url: 'https://change.test',
          events: ['document.created', 'document.updated'],
        },
        {
          url: 'https://unpublish.test',
          events: ['document.unpublished', 'document.deleted'],
        },
        { url: 'https://default.test' },
      ],
    })
    // Created unpublished, edited unpublished, published, edited live,
    // unpublished, deleted.
    await commitDocument('post', 'p', { title: 'A', published: false })
    await commitDocument('post', 'p', { title: 'B', published: false })
    await commitDocument('post', 'p', { title: 'B', published: true })
    await commitDocument('post', 'p', { title: 'C', published: true })
    await unpublishDocument('post', 'p', { actor: 'human' })
    await deleteDocument('post', 'p')
    await deliver()

    const byUrl = (u: string) =>
      calls.filter((c) => c.url === u).map((c) => c.headers['x-cms-event'])
    expect(byUrl('https://publish.test')).toEqual(['document.published'])
    // Every create or update commit.
    expect(byUrl('https://change.test')).toEqual([
      'document.created',
      'document.updated',
      'document.updated',
      'document.updated',
      'document.updated',
    ])
    expect(byUrl('https://unpublish.test')).toEqual([
      'document.unpublished',
      'document.deleted',
    ])
    // The default: what a public site shows changing.
    expect(byUrl('https://default.test')).toEqual([
      'document.published',
      'document.updated',
      'document.unpublished',
      'document.deleted',
    ])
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
      webhooks: [
        {
          url: 'https://hooks.test',
          events: ['document.created', 'document.updated'],
        },
      ],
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
