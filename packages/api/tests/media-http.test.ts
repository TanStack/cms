import { afterEach, describe, expect, it } from 'vitest'
import { createCmsApiHandler } from '../src/http'
import { PNG, cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function upload(role?: string, body: BodyInit = PNG as BodyInit) {
  return handler(
    req('/api/media?filename=cat.png&alt=Cat', {
      method: 'POST',
      role,
      headers: { 'content-type': 'image/png' },
      body,
    }),
  )
}

describe('media HTTP API', () => {
  it('uploads (admin only) and serves media with caching headers', async () => {
    setupCms()
    expect((await upload()).status).toBe(401)
    expect((await upload('viewer')).status).toBe(403)

    const res = await upload('admin')
    expect(res.status).toBe(201)
    const { result } = (await res.json()) as {
      result: { id: string; url: string; alt: string; width: number }
    }
    expect(result.url).toBe(`/api/media/${result.id}`)
    expect(result.alt).toBe('Cat')
    expect(result.width).toBe(2)

    const got = await handler(req(result.url))
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('cache-control')).toContain('immutable')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    const etag = got.headers.get('etag')!
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG)

    const notModified = await handler(
      req(result.url, { headers: { 'if-none-match': etag } }),
    )
    expect(notModified.status).toBe(304)

    const head = await handler(req(result.url, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')

    expect((await handler(req('/api/media/does-not-exist'))).status).toBe(404)
  })

  it('accepts multipart uploads', async () => {
    setupCms()
    const form = new FormData()
    form.set(
      'file',
      new Blob([PNG as BlobPart], { type: 'image/png' }),
      'dog.png',
    )
    form.set('alt', 'Dog')
    const res = await handler(
      req('/api/media', { method: 'POST', role: 'admin', body: form }),
    )
    expect(res.status).toBe(201)
    const { result } = (await res.json()) as {
      result: { filename: string; alt: string }
    }
    expect(result.filename).toBe('dog.png')
    expect(result.alt).toBe('Dog')
  })

  it('returns structured errors for bad uploads', async () => {
    setupCms({ uploads: { maxBytes: 8 } })
    const tooBig = await upload('admin')
    expect(tooBig.status).toBe(413)
    expect(
      ((await tooBig.json()) as { error: { code: string } }).error.code,
    ).toBe('PAYLOAD_TOO_LARGE')
    const wrongType = await upload('admin', 'MZ')
    expect(wrongType.status).toBe(415)
  })

  it('serves SVG with a locked-down CSP', async () => {
    setupCms()
    const res = await handler(
      req('/api/media', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'image/svg+xml' },
        body: '<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>',
      }),
    )
    const { result } = (await res.json()) as { result: { url: string } }
    const svg = await handler(req(result.url))
    expect(svg.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    )
    expect(await svg.text()).not.toContain('script')
  })
})
