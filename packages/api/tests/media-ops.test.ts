import { afterEach, describe, expect, it } from 'vitest'
import { createCmsApiHandler } from '../src/http'
import { PNG, cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function op(name: string, input: unknown, role = 'admin') {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  return { status: res.status, body: (await res.json()) as any }
}

describe('data URL uploads and the library listing', () => {
  const pngDataUrl = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`

  it('uploads through both data URL ops, then lists, searches, and filters', async () => {
    setupCms()
    const image = await op('uploadImage', {
      dataUrl: pngDataUrl,
      filename: 'dot.png',
      alt: 'A dot',
      tags: ['tiny'],
    })
    expect(image.status).toBe(200)
    expect(image.body.result.item).toMatchObject({
      alt: 'A dot',
      tags: ['tiny'],
    })
    const media = await op('uploadMedia', {
      dataUrl: pngDataUrl,
      filename: 'other.png',
    })
    expect(media.status).toBe(200)

    const all = await op('listUploadedMedia', {}, 'viewer')
    expect(all.body.result.total).toBe(2)
    const searched = await op('listUploadedMedia', { search: 'dot' }, 'viewer')
    expect(
      searched.body.result.items.map((i: { url: string }) => i.url),
    ).toEqual([image.body.result.url])
    expect(
      (await op('listUploadedMedia', { kind: 'video' }, 'viewer')).body.result
        .total,
    ).toBe(0)
  })

  it('rejects malformed, non-media, and oversized data URLs', async () => {
    setupCms({ uploads: { maxBytes: 16 } })
    expect((await op('uploadImage', { dataUrl: 'hello' })).status).toBe(400)
    expect(
      (await op('uploadMedia', { dataUrl: 'data:application/pdf;base64,JVBE' }))
        .status,
    ).toBe(400)
    expect((await op('uploadImage', { dataUrl: pngDataUrl })).status).toBe(413)
    expect((await op('uploadMedia', { dataUrl: pngDataUrl })).status).toBe(413)
  })

  it('reports a missing image model', async () => {
    setupCms()
    const res = await op('aiImage', { instruction: 'A red square' })
    expect(res.body.error.code).toBe('NOT_CONFIGURED')
  })
})

describe('media alt text', () => {
  it('reads one item and updates its alt text', async () => {
    setupCms()
    const up = await handler(
      req('/api/media?filename=a.png', {
        method: 'POST',
        role: 'admin',
        headers: { 'content-type': 'image/png' },
        body: PNG as BodyInit,
      }),
    )
    const { url } = ((await up.json()) as { result: { url: string } }).result

    const read = await handler(
      req(
        `/api/cms/v1/ops/getUploadedMedia?input=${encodeURIComponent(
          JSON.stringify({ urlOrId: url }),
        )}`,
        { role: 'viewer' },
      ),
    )
    expect(read.status).toBe(200)
    expect(
      ((await read.json()) as { result: { url: string } }).result.url,
    ).toBe(url)

    expect(
      (await op('updateUploadedMedia', { urlOrId: url, alt: 'x' }, 'viewer'))
        .status,
    ).toBe(403)
    const updated = await op('updateUploadedMedia', {
      urlOrId: url,
      alt: 'A dot',
    })
    expect(updated.body.result.alt).toBe('A dot')

    const missing = await handler(
      req(
        `/api/cms/v1/ops/getUploadedMedia?input=${encodeURIComponent(
          JSON.stringify({ urlOrId: '/api/media/nope.png' }),
        )}`,
        { role: 'admin' },
      ),
    )
    expect(((await missing.json()) as { result: unknown }).result).toBeNull()
  })
})
