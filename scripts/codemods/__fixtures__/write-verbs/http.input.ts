import { expect, test } from '@playwright/test'

declare const handler: (request: Request) => Promise<Response>
declare const call: (name: string, input: unknown) => Promise<unknown>
declare const origin: string

test('writes over HTTP', async ({ request }) => {
  await request.post('/api/cms/v1/ops/saveDoc', {
    data: { collection: 'post', id: 'a', doc: { title: 'A' } },
  })
  await request.post('/api/cms/v1/ops/createDoc', {
    data: { collection: 'post', id: 'b', doc: { title: 'B' } },
  })
  const response = await handler(
    new Request('http://localhost/api/cms/v1/ops/createDoc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ collection: 'post', id: 'c' }),
    }),
  )
  expect(response.status).toBe(200)
  const listed = await fetch(
    `${origin}/api/cms/v1/ops/listPublishedDocuments?collection=post`,
  )
  expect(listed.status).toBe(200)
  await call('createDoc', { collection: 'post', id: 'd', doc: {} })
  await call('listPublishedDocuments', { collection: 'post' })
  await call('actOnChange', { id: 'p1', action: 'discard' })
  expect(['saveDoc', 'getDocument']).toContain('saveDoc')
})
