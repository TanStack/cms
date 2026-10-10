import { describe, expect, it, vi } from 'vitest'
import {
  CMS_ERROR_CODES,
  CmsError,
  defineCms,
  isCmsError,
  normalizeSession,
  statusForCode,
} from '../src/index'
import { toCmsError } from '../src/errors'
import {
  assertTrustedOrigin,
  clientKey,
  rateLimit,
} from '../src/server/security'
import type { CmsConfig } from '../src/index'

function setup(security?: CmsConfig['security']) {
  defineCms({ collections: {}, blockTypes: [], security })
}

const post = (
  headers: Record<string, string> = {},
  url = 'https://cms.test/x',
) => new Request(url, { method: 'POST', headers })

describe('assertTrustedOrigin', () => {
  it('lets safe methods, missing requests, and credentialed headers through', () => {
    setup()
    expect(() => assertTrustedOrigin(undefined)).not.toThrow()
    expect(() =>
      assertTrustedOrigin(
        new Request('https://cms.test/x', {
          headers: { origin: 'https://evil.test' },
        }),
      ),
    ).not.toThrow()
    expect(() =>
      assertTrustedOrigin(
        post({ origin: 'https://evil.test', authorization: 'Bearer k' }),
      ),
    ).not.toThrow()
    expect(() =>
      assertTrustedOrigin(
        post({ origin: 'https://evil.test', 'x-cms-api-key': 'k' }),
      ),
    ).not.toThrow()
  })

  it('accepts same-origin, forwarded-host, host, and allowed origins', () => {
    setup({ allowedOrigins: ['https://admin.test/'] })
    expect(() =>
      assertTrustedOrigin(post({ origin: 'https://cms.test' })),
    ).not.toThrow()
    expect(() =>
      assertTrustedOrigin(
        post(
          {
            origin: 'https://public.test',
            'x-forwarded-host': 'public.test, a',
          },
          'http://internal:3000/x',
        ),
      ),
    ).not.toThrow()
    expect(() =>
      assertTrustedOrigin(
        post(
          { origin: 'https://vhost.test', host: 'vhost.test' },
          'http://10.0.0.1/x',
        ),
      ),
    ).not.toThrow()
    expect(() =>
      assertTrustedOrigin(post({ origin: 'https://admin.test' })),
    ).not.toThrow()
    expect(() => assertTrustedOrigin(post())).not.toThrow()
    expect(() =>
      assertTrustedOrigin(post({ 'sec-fetch-site': 'same-origin' })),
    ).not.toThrow()
  })

  it('blocks foreign, opaque, and malformed origins and cross-site fetches', () => {
    setup()
    for (const origin of ['https://evil.test', 'null', 'not a url']) {
      expect(() => assertTrustedOrigin(post({ origin }))).toThrowError(
        expect.objectContaining({ code: 'FORBIDDEN' }),
      )
    }
    for (const site of ['cross-site', 'same-site']) {
      expect(() =>
        assertTrustedOrigin(post({ 'sec-fetch-site': site })),
      ).toThrowError(/Cross-site request blocked/)
    }
  })

  it('can be disabled', () => {
    setup({ disableCsrfCheck: true })
    expect(() =>
      assertTrustedOrigin(post({ origin: 'https://evil.test' })),
    ).not.toThrow()
  })
})

describe('clientKey', () => {
  it('prefers the API key, then the user, then the client IP', () => {
    const user = normalizeSession({ id: 'u1', name: 'U', role: 'author' })
    expect(clientKey(undefined, { ...user, scope: { apiKeyId: 'k1' } })).toBe(
      'key:k1',
    )
    expect(clientKey(undefined, user)).toBe('user:u1')
    const ip = (headers: Record<string, string>) =>
      clientKey(new Request('https://cms.test', { headers }))
    expect(ip({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })).toBe('ip:1.1.1.1')
    expect(ip({ 'x-real-ip': '3.3.3.3' })).toBe('ip:3.3.3.3')
    expect(ip({ 'cf-connecting-ip': '4.4.4.4' })).toBe('ip:4.4.4.4')
    expect(ip({})).toBe('anon')
    expect(clientKey()).toBe('anon')
  })
})

describe('rateLimit', () => {
  const from = (ip: string) =>
    new Request('https://cms.test', { headers: { 'x-forwarded-for': ip } })

  it('counts per client and bucket in memory, and resets after the window', async () => {
    vi.useFakeTimers()
    try {
      setup({ rateLimits: { ai: { limit: 2, windowMs: 1000 } } })
      await rateLimit('ai', from('9.9.9.1'))
      await rateLimit('ai', from('9.9.9.1'))
      await expect(rateLimit('ai', from('9.9.9.1'))).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        details: {
          bucket: 'ai',
          limit: 2,
          windowMs: 1000,
          retryAfterSeconds: 1,
        },
      })
      await rateLimit('ai', from('9.9.9.2'))
      await rateLimit('upload', from('9.9.9.1'))
      vi.advanceTimersByTime(1000)
      await rateLimit('ai', from('9.9.9.1'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses defaults, honors false, and delegates to a shared store', async () => {
    setup({ rateLimits: { mcp: false } })
    for (let i = 0; i < 400; i++) await rateLimit('mcp', from('8.8.8.8'))
    for (let i = 0; i < 20; i++) await rateLimit('auth', from('8.8.8.8'))
    await expect(rateLimit('auth', from('8.8.8.8'))).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    })

    const hit = vi.fn(() => Promise.resolve(99))
    setup({ rateLimitStore: { hit } })
    await expect(rateLimit('upload', from('7.7.7.7'))).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    })
    expect(hit).toHaveBeenCalledWith('upload:ip:7.7.7.7', 60_000)
  })

  it('prunes expired windows once many keys are tracked', async () => {
    vi.useFakeTimers()
    try {
      setup({ rateLimits: { upload: { limit: 5, windowMs: 10 } } })
      for (let i = 0; i <= 10_001; i++) {
        await rateLimit('upload', from(`10.0.${i >> 8}.${i & 255}`))
      }
      vi.advanceTimersByTime(20)
      await rateLimit('upload', from('10.255.0.1'))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CmsError helpers', () => {
  it('serializes with and without details', () => {
    expect(new CmsError('bad').toJSON()).toEqual({
      error: { code: 'BAD_REQUEST', message: 'bad' },
    })
    const e = new CmsError('gone', 'NOT_FOUND', { id: 'x' })
    expect(e.status).toBe(404)
    expect(e.toJSON()).toEqual({
      error: { code: 'NOT_FOUND', message: 'gone', details: { id: 'x' } },
    })
  })

  it('recognizes CmsErrors across realms and normalizes others', () => {
    const e = new CmsError('x', 'CONFLICT')
    expect(isCmsError(e)).toBe(true)
    expect(isCmsError({ name: 'CmsError', code: 'CONFLICT' })).toBe(true)
    expect(isCmsError({ name: 'CmsError' })).toBe(false)
    expect(isCmsError(new Error('x'))).toBe(false)
    expect(isCmsError(null)).toBe(false)
    expect(toCmsError(e)).toBe(e)
    expect(toCmsError(new Error('boom'))).toMatchObject({
      code: 'INTERNAL',
      message: 'boom',
    })
    expect(toCmsError('nope')).toMatchObject({
      code: 'INTERNAL',
      message: 'Unexpected error',
    })
  })

  it('maps every code to a status', () => {
    for (const code of CMS_ERROR_CODES) {
      expect(statusForCode(code)).toBeGreaterThanOrEqual(400)
    }
    expect(statusForCode('RATE_LIMITED')).toBe(429)
  })
})
