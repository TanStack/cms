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
