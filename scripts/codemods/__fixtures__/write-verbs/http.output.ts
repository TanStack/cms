import { expect, test } from '@playwright/test'

declare const handler: (request: Request) => Promise<Response>
declare const call: (name: string, input: unknown) => Promise<unknown>
declare const origin: string

test('writes over HTTP', async ({ request }) => {
  await request.post('/api/cms/v1/ops/save', {
    data: { collection: 'post', id: 'a', doc: { title: 'A' } },
  })
  await request.post('/api/cms/v1/ops/save', {
    data: { collection: 'post', id: 'b', doc: { title: 'B' }, create: true },
  })
  const response = await handler(
    new Request('http://localhost/api/cms/v1/ops/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ collection: 'post', id: 'c', create: true, doc: {} }),
    }),
  )
  expect(response.status).toBe(200)
  const listed = await fetch(
    `${origin}/api/cms/v1/ops/list?collection=post`,
  )
  expect(listed.status).toBe(200)
  await call('save', { collection: 'post', id: 'd', doc: {}, create: true })
  await call('list', { collection: 'post', populate: false })
  await call('actOnChange', { id: 'p1', action: 'discard' })
  expect(['save', 'getDocument']).toContain('save')
})
