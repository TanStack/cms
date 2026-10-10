import { afterEach, describe, expect, it } from 'vitest'
import { commitDocument, deleteDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/index'
import { cleanup, req, setupCms } from './helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const collections: CmsConfig['collections'] = {
  post: {
    name: 'post',
    label: 'Posts',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
  },
  secret: {
    name: 'secret',
    label: 'Secrets',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    access: { read: ['admin'] },
  },
  memo: {
    name: 'memo',
    label: 'Memos',
    titleField: 'title',
    fields: [{ name: 'title', label: 'Title', type: 'text' }],
    access: { read: ({ doc }) => doc?.title !== 'hidden' },
  },
}

async function readUntil(
  res: Response,
  done: (text: string) => boolean,
): Promise<string> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (!done(text)) {
    const { value, done: end } = await reader.read()
    if (end) break
    text += decoder.decode(value, { stream: true })
  }
  await reader.cancel()
  return text
}

describe('GET /api/cms/v1/events', () => {
  it('checks deleted document ownership from its deletion revision', async () => {
    setupCms({
      collections: {
        post: {
          ...collections.post!,
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'owner', label: 'Owner', type: 'text' },
          ],
          access: {
            read: ({ doc, session }) => !doc || doc.owner === session.user?.id,
          },
        },
      },
    })
    await commitDocument('post', 'mine', { title: 'Mine', owner: 'u-viewer' })
    await commitDocument('post', 'hidden', { title: 'Hidden', owner: 'other' })
    const stream = await createCmsApiHandler()(
      req('/api/cms/v1/events', { role: 'viewer' }),
    )
    await deleteDocument('post', 'hidden')
    await deleteDocument('post', 'mine')
    const text = await readUntil(stream, (body) => body.includes('"mine"'))
    expect(text).not.toContain('"hidden"')
    expect(text).toContain('"event":"delete"')
  })
  it('requires content.read', async () => {
    setupCms({ collections })
    const res = await createCmsApiHandler()(req('/api/cms/v1/events'))
    expect(res.status).toBe(401)
  })

  it('rejects a collection the session cannot read', async () => {
    setupCms({ collections })
    const handler = createCmsApiHandler()
    const denied = await handler(
      req('/api/cms/v1/events?collection=secret', { role: 'viewer' }),
    )
    expect(denied.status).toBe(403)
    const unknown = await handler(
      req('/api/cms/v1/events?collection=nope', { role: 'viewer' }),
    )
    expect(unknown.status).toBe(404)
  })

  it('only streams events for collections and documents the session can read', async () => {
    setupCms({ collections })
    const controller = new AbortController()
    const res = await createCmsApiHandler()(
      req('/api/cms/v1/events', { role: 'viewer', signal: controller.signal }),
    )
    expect(res.status).toBe(200)
    await commitDocument('secret', 's1', { title: 'Classified' })
    await commitDocument('memo', 'm1', { title: 'hidden' })
    await commitDocument('memo', 'm2', { title: 'shown' })
    await commitDocument('post', 'p1', { title: 'Hello' })
    const text = await readUntil(res, (t) => t.includes('"p1"'))
    controller.abort()
    expect(text).toContain('"m2"')
    expect(text).not.toContain('"s1"')
    expect(text).not.toContain('"m1"')
  })

  it('caps open streams per client and frees the slot on disconnect', async () => {
    setupCms({ collections, security: { eventStreams: { perClient: 1 } } })
    const handler = createCmsApiHandler()
    const first = new AbortController()
    const open = await handler(
      req('/api/cms/v1/events', { role: 'viewer', signal: first.signal }),
    )
    expect(open.status).toBe(200)
    const second = await handler(req('/api/cms/v1/events', { role: 'viewer' }))
    expect(second.status).toBe(429)
    const other = new AbortController()
    const editor = await handler(
      req('/api/cms/v1/events', { role: 'editor', signal: other.signal }),
    )
    expect(editor.status).toBe(200)
    other.abort()

    first.abort()
    const again = new AbortController()
    const reopened = await handler(
      req('/api/cms/v1/events', { role: 'viewer', signal: again.signal }),
    )
    expect(reopened.status).toBe(200)
    again.abort()
  })
})
