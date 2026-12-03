import { afterEach, describe, expect, it } from 'vitest'
import { cmsMcp } from '../src/mcp'
import { createCmsApiHandler } from '../src/http'
import { PNG, cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler({ mcp: cmsMcp })

function save(headers: Record<string, string>, role = 'admin') {
  return handler(
    req('/api/cms/v1/ops/save', {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        collection: 'post',
        id: 'p1',
        doc: { title: 'T', published: true },
      }),
    }),
  )
}

function upload(role = 'admin') {
  return handler(
    req('/api/media?filename=a.png', {
      method: 'POST',
      role,
      headers: { 'content-type': 'image/png' },
      body: PNG as BodyInit,
    }),
  )
}

describe('CSRF origin check', () => {
  it('blocks cookie-authenticated writes from other origins', async () => {
    setupCms()
    const cross = await save({ origin: 'https://evil.example' })
    expect(cross.status).toBe(403)
    expect(
      ((await cross.json()) as { error: { message: string } }).error.message,
    ).toMatch(/Cross-origin/)
    expect((await save({ origin: 'null' })).status).toBe(403)
    expect((await save({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  })

  it('allows same-origin, header-less, and allow-listed origins', async () => {
    setupCms({
      security: {
        allowedOrigins: ['https://admin.example.com'],
        trustForwardedHost: true,
      },
    })
    expect((await save({ origin: 'http://localhost' })).status).toBe(200)
    expect((await save({})).status).toBe(200)
    expect((await save({ 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await save({ origin: 'https://admin.example.com' })).status).toBe(
      200,
    )
    expect(
      (
        await save({
          origin: 'https://public.example.com',
          'x-forwarded-host': 'public.example.com',
        })
      ).status,
    ).toBe(200)
  })

  it('does not apply to reads or header-authenticated requests', async () => {
    setupCms()
    const read = await handler(
      req('/api/cms/v1/ops/listDocumentSummaries?collection=post', {
        role: 'admin',
        headers: { origin: 'https://evil.example' },
      }),
    )
    expect(read.status).toBe(200)
    // A bad bearer token isn't a CSRF problem; it's simply unauthenticated.
    const bearer = await save({
      origin: 'https://evil.example',
      authorization: 'Bearer tscms_nope',
    })
    expect(bearer.status).not.toBe(403)
  })

  it('keeps checking cookie-authenticated writes that carry a non-key Authorization header', async () => {
    setupCms()
    const res = await save({
      origin: 'https://evil.example',
      authorization: 'Bearer whatever',
    })
    expect(res.status).toBe(403)
  })

  it('marks op responses private and uncacheable', async () => {
    setupCms()
    const res = await save({})
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('vary')).toMatch(/Cookie/)
  })

  it('covers uploads and MCP', async () => {
    setupCms()
    const up = await handler(
      req('/api/media', {
        method: 'POST',
        role: 'admin',
        headers: {
          'content-type': 'image/png',
          origin: 'https://evil.example',
        },
        body: PNG as BodyInit,
      }),
    )
    expect(up.status).toBe(403)
    const mcp = await handler(
      req('/api/mcp', {
        method: 'POST',
        role: 'admin',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: '{}',
      }),
    )
    expect(mcp.status).toBe(403)
  })
})

describe('request size', () => {
  it('rejects oversized JSON bodies', async () => {
    setupCms({ security: { maxJsonBytes: 64 } })
    const res = await save({})
    expect(res.status).toBe(413)
  })

  it('counts upload bytes even when Content-Length understates them', async () => {
    setupCms({ uploads: { maxBytes: 16 } })
    const big = new Uint8Array(200 * 1024)
    big.set(PNG.slice(0, 8))
    const res = await handler(
      req('/api/media?filename=a.png', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'image/png', 'content-length': '10' },
        body: big as BodyInit,
      }),
    )
    expect(res.status).toBe(413)
  })
})

describe('rate limits', () => {
  it('limits uploads per client and sets Retry-After', async () => {
    setupCms({
      security: { rateLimits: { upload: { limit: 2, windowMs: 60_000 } } },
    })
    expect((await upload()).status).toBe(201)
    expect((await upload()).status).toBe(201)
    const limited = await upload()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('60')
    expect(
      ((await limited.json()) as { error: { code: string } }).error.code,
    ).toBe('RATE_LIMITED')
    // A different user has their own budget.
    expect((await upload('editor')).status).toBe(201)
  })

  it('can be disabled per bucket', async () => {
    setupCms({ security: { rateLimits: { upload: false } } })
    for (let i = 0; i < 5; i++) expect((await upload()).status).toBe(201)
  })

  it('throttles failed API key attempts', async () => {
    setupCms({
      security: { rateLimits: { auth: { limit: 2, windowMs: 60_000 } } },
    })
    const attempt = () =>
      handler(
        req('/api/cms/v1/ops/listDocumentSummaries?collection=post', {
          headers: {
            authorization: 'Bearer tscms_wrong',
            'x-forwarded-for': '203.0.113.9',
          },
        }),
      )
    expect((await attempt()).status).toBe(401)
    expect((await attempt()).status).toBe(401)
    expect((await attempt()).status).toBe(429)
  })

  it('accepts a custom store', async () => {
    const hits: Array<string> = []
    setupCms({
      security: {
        rateLimits: { upload: { limit: 1, windowMs: 1000 } },
        rateLimitStore: {
          hit: (key) => {
            hits.push(key)
            return hits.length
          },
        },
      },
    })
    expect((await upload()).status).toBe(201)
    expect((await upload()).status).toBe(429)
    expect(hits[0]).toBe('upload:user:u-admin')
  })
})
