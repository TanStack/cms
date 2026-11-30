import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineOp } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { commitDocument, runEventDispatch } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'
import type { CmsLogger } from '@tanstack/cms-core'
import type { StorageAdapter } from '@tanstack/cms-core/storage'

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await cleanup()
})

const handler = createCmsApiHandler()

function logger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies CmsLogger
}

describe('GET /api/cms/v1/health', () => {
  it('reports ok and the schema version without auth', async () => {
    setupCms()
    const res = await handler(req('/api/cms/v1/health'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as {
      ok: boolean
      schema: { current: number; latest: number }
    }
    expect(body.ok).toBe(true)
    expect(body.schema.current).toBe(body.schema.latest)
  })

  it('answers 503 when storage fails, logging the cause', async () => {
    const log = logger()
    const broken: StorageAdapter = {
      ...createPgliteStorage(),
      name: 'broken',
      getMeta: () => Promise.reject(new Error('disk on fire')),
    }
    setupCms({ storage: broken, logger: log })
    const res = await handler(
      req('/api/cms/v1/health', { headers: { 'x-request-id': 'probe-1' } }),
    )
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false })
    expect(res.headers.get('x-request-id')).toBe('probe-1')
    expect(log.error).toHaveBeenCalledWith(
      expect.stringMatching(/probe-1.*disk on fire/),
    )
  })

  it('answers 503 when the schema needs a migration', async () => {
    const log = logger()
    const behind: StorageAdapter = {
      ...createPgliteStorage(),
      schemaStatus: () => Promise.resolve({ current: 1, latest: 99 }),
    }
    setupCms({ storage: behind, logger: log })
    const res = await handler(req('/api/cms/v1/health'))
    expect(res.status).toBe(503)
    expect(log.error).toHaveBeenCalledWith(
      expect.stringMatching(/tanstack-cms migrate/),
    )
  })
})

describe('request ids', () => {
  it('echoes a well-formed x-request-id and generates one otherwise', async () => {
    setupCms()
    const echoed = await handler(
      req('/api/cms/v1', { headers: { 'x-request-id': 'abc-123' } }),
    )
    expect(echoed.headers.get('x-request-id')).toBe('abc-123')

    const generated = await handler(
      req('/api/cms/v1', { headers: { 'x-request-id': 'bad id\n' } }),
    )
    expect(generated.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    const missing = await handler(req('/nope'))
    expect(missing.status).toBe(404)
    expect(missing.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('puts the request id in INTERNAL errors and the log', async () => {
    const log = logger()
    setupCms({
      logger: log,
      ops: [
        defineOp({
          name: 'explode',
          access: 'content.read',
          description: 'Always fails.',
          input: z.object({}),
          run: () => {
            throw new Error('kaboom')
          },
        }),
      ],
    })
    const res = await handler(
      req('/api/cms/v1/ops/explode', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'application/json', 'x-request-id': 'r-9' },
        body: '{}',
      }),
    )
    expect(res.status).toBe(500)
    const body = (await res.json()) as {
      error: { code: string; details: { requestId: string } }
    }
    expect(body.error.code).toBe('INTERNAL')
    expect(body.error.details.requestId).toBe('r-9')
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('r-9'),
      expect.objectContaining({ message: 'kaboom' }),
    )
  })
})

describe('per-process state warning', () => {
  const perProcess = /run per process/

  it('warns once in production when webhooks run without a shared store', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const log = logger()
    setupCms({
      logger: log,
      webhooks: [{ url: 'https://hooks.test/cms' }],
    })
    await handler(req('/api/cms/v1/health'))
    await handler(req('/api/cms/v1/health'))
    const warned = log.warn.mock.calls.filter(([m]) => perProcess.test(m))
    expect(warned).toHaveLength(1)
    expect(warned[0]![0]).toMatch(/^\[tanstack-cms\] webhooks run per process/)
  })

  // Three setups each spin up an embedded PGlite instance (WASM); give the
  // three inits headroom under full-suite load (D12).
  it(
    'stays quiet with a shared rate-limit store, without opt-ins, or outside production',
    { timeout: 20000 },
    async () => {
      vi.stubEnv('NODE_ENV', 'production')
      const shared = logger()
      setupCms({
        logger: shared,
        security: {
          rateLimits: { ai: { limit: 5, windowMs: 1000 } },
          rateLimitStore: { hit: () => 1 },
        },
      })
      await handler(req('/api/cms/v1/health'))
      const plain = logger()
      setupCms({ logger: plain })
      await handler(req('/api/cms/v1/health'))
      vi.stubEnv('NODE_ENV', 'test')
      const dev = logger()
      setupCms({ logger: dev, webhooks: [{ url: 'https://hooks.test/cms' }] })
      await handler(req('/api/cms/v1/health'))
      for (const log of [shared, plain, dev]) {
        expect(
          log.warn.mock.calls.filter(([m]) => perProcess.test(m)),
        ).toHaveLength(0)
      }
    },
  )
})

describe('logger', () => {
  it('receives webhook delivery failures', async () => {
    const log = logger()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('nope', { status: 400 }))),
    )
    setupCms({
      logger: log,
      // Webhooks ride the durable outbox; drain it explicitly to deliver.
      events: { dispatch: 'manual' },
      webhooks: [
        { url: 'https://hooks.test/cms', events: ['document.created'] },
      ],
    })
    await commitDocument('post', 'a', { title: 'A' })
    await runEventDispatch()
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /webhook document.created → https:\/\/hooks.test\/cms failed/,
      ),
      { event: 'document.created', collection: 'post', id: 'a' },
    )
  })
})
