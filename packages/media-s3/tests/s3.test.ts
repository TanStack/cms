import { describe, expect, it } from 'vitest'
import { runMediaConformance } from '@tanstack/cms-core/media/conformance'
import { createS3Media } from '../src'

/** A tiny in-memory S3: path-style PUT/GET/DELETE + ListObjectsV2. */
function fakeS3() {
  const objects = new Map<string, { bytes: Uint8Array; type: string }>()
  const requests: Array<Request> = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init)
    requests.push(req)
    const url = new URL(req.url)
    const [, bucket, ...rest] = url.pathname.split('/')
    const key = rest.map(decodeURIComponent).join('/')
    if (bucket !== 'media') return new Response('NoSuchBucket', { status: 404 })
    if (!req.headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256')) {
      return new Response('<Error><Code>AccessDenied</Code></Error>', {
        status: 403,
      })
    }
    if (req.method === 'PUT') {
      objects.set(key, {
        bytes: new Uint8Array(await req.arrayBuffer()),
        type: req.headers.get('content-type') ?? '',
      })
      return new Response(null, { status: 200 })
    }
    if (req.method === 'DELETE') {
      objects.delete(key)
      return new Response(null, { status: 204 })
    }
    if (
      req.method === 'GET' &&
      !key &&
      url.searchParams.get('list-type') === '2'
    ) {
      const prefix = url.searchParams.get('prefix') ?? ''
      const keys = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort()
      const start = Number(url.searchParams.get('continuation-token') ?? 0)
      const page = keys.slice(start, start + 1)
      const truncated = start + 1 < keys.length
      const xml = `<ListBucketResult>${page
        .map(
          (k) =>
            `<Contents><Key>${k}</Key><Size>${objects.get(k)!.bytes.byteLength}</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`,
        )
        .join('')}<IsTruncated>${truncated}</IsTruncated>${
        truncated
          ? `<NextContinuationToken>${start + 1}</NextContinuationToken>`
          : ''
      }</ListBucketResult>`
      return new Response(xml, { status: 200 })
    }
    if (req.method === 'GET') {
      const obj = objects.get(key)
      if (!obj)
        return new Response('<Error><Code>NoSuchKey</Code></Error>', {
          status: 404,
        })
      return new Response(obj.bytes as BodyInit, {
        headers: { 'content-type': obj.type },
      })
    }
    return new Response(null, { status: 405 })
  }) as typeof fetch
  return { objects, requests, fetch: fetchImpl }
}

const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret' }

runMediaConformance(
  's3 (fake, path-style, prefixed)',
  () =>
    createS3Media({
      bucket: 'media',
      endpoint: 'https://s3.test',
      prefix: 'cms/',
      fetch: fakeS3().fetch,
      ...creds,
    }),
  { describe, it, expect },
)

describe('createS3Media', () => {
  it('signs requests, prefixes keys, and sets content type + caching', async () => {
    const s3 = fakeS3()
    const m = createS3Media({
      bucket: 'media',
      endpoint: 'https://s3.test/',
      prefix: 'cms/',
      fetch: s3.fetch,
      ...creds,
    })
    await m.put('x.png', new Uint8Array([1]), { contentType: 'image/png' })
    expect(s3.objects.get('cms/x.png')?.type).toBe('image/png')
    const put = s3.requests[0]!
    expect(put.url).toBe('https://s3.test/media/cms/x.png')
    expect(put.headers.get('cache-control')).toContain('immutable')
    expect(put.headers.get('x-amz-date')).toBeTruthy()
  })

  it('builds virtual-hosted AWS URLs without an endpoint', async () => {
    const seen: Array<string> = []
    const m = createS3Media({
      bucket: 'b',
      region: 'eu-west-1',
      fetch: (async (req: Request) => {
        seen.push(req.url)
        return new Response(null, { status: 404 })
      }) as typeof fetch,
      ...creds,
    })
    expect(await m.get('k.png')).toBeNull()
    expect(seen[0]).toBe('https://b.s3.eu-west-1.amazonaws.com/k.png')
  })

  it('exposes public URLs when configured', () => {
    const m = createS3Media({
      bucket: 'media',
      endpoint: 'https://s3.test',
      prefix: 'cms/',
      publicUrl: 'https://cdn.example.com/',
      ...creds,
    })
    expect(m.publicUrl?.('a b.png')).toBe(
      'https://cdn.example.com/cms/a%20b.png',
    )
    const plain = createS3Media({ bucket: 'media', ...creds })
    expect(plain.publicUrl).toBeUndefined()
  })

  it('rejects unsafe keys and surfaces S3 errors', async () => {
    const m = createS3Media({
      bucket: 'other',
      endpoint: 'https://s3.test',
      fetch: (async () =>
        new Response('<Error><Code>AccessDenied</Code></Error>', {
          status: 403,
        })) as typeof fetch,
      ...creds,
    })
    await expect(
      m.put('../etc/passwd', new Uint8Array([1]), { contentType: 'x' }),
    ).rejects.toThrow('Invalid media key')
    await expect(
      m.put('ok.png', new Uint8Array([1]), { contentType: 'image/png' }),
    ).rejects.toThrow('403 AccessDenied')
  })

  it('reads credentials lazily from the environment', async () => {
    const s3 = fakeS3()
    const m = createS3Media({
      bucket: 'media',
      endpoint: 'https://s3.test',
      fetch: s3.fetch,
    })
    process.env.S3_ACCESS_KEY_ID = 'env-key'
    process.env.S3_SECRET_ACCESS_KEY = 'env-secret'
    try {
      await m.put('e.png', new Uint8Array([1]), { contentType: 'image/png' })
      expect(s3.requests[0]!.headers.get('authorization')).toContain('env-key')
    } finally {
      delete process.env.S3_ACCESS_KEY_ID
      delete process.env.S3_SECRET_ACCESS_KEY
    }
  })
})
