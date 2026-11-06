import { afterEach, describe, expect, it } from 'vitest'
import {
  accessContext,
  commitDocument,
  publicContext,
  resolveSession,
  systemContext,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { READ_MODE_HEADER, invokeOp, requestAccessContext } from '../src/ops'
import { cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

async function seed() {
  setupCms()
  await commitDocument('post', 'live', { title: 'Live', published: true })
  await commitDocument('post', 'draft', { title: 'Draft', published: false })
}

const ids = (result: { items: Array<{ id: string }> }) =>
  result.items.map((i) => i.id).sort()

describe('request access contexts', () => {
  it('reads the session, the requested mode, and defaults to edit', async () => {
    setupCms()
    const editor = await requestAccessContext(req('/', { role: 'editor' }))
    expect(editor.actor).toEqual({
      kind: 'user',
      id: 'u-editor',
      role: 'editor',
    })
    expect(editor.mode).toBe('edit')

    const narrowed = await requestAccessContext(
      req('/', { role: 'editor', headers: { [READ_MODE_HEADER]: 'live' } }),
    )
    expect(narrowed.mode).toBe('live')
    expect(
      (await requestAccessContext(req('/'), { defaultMode: 'live' })).actor,
    ).toEqual({ kind: 'public' })
    await expect(
      requestAccessContext(
        req('/', { headers: { [READ_MODE_HEADER]: 'everything' } }),
      ),
    ).rejects.toThrow(/Unknown read mode/)
  })

  it('x-cms-read-mode narrows a public read over HTTP', async () => {
    await seed()
    const handler = createCmsApiHandler()
    const list = async (headers: Record<string, string> = {}) => {
      const res = await handler(
        req('/api/cms/v1/ops/listPublishedDocuments', {
          method: 'POST',
          role: 'editor',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ collection: 'post' }),
        }),
      )
      return ids(
        ((await res.json()) as { result: { items: Array<{ id: string }> } })
          .result,
      )
    }
    expect(await list()).toEqual(['draft', 'live'])
    expect(await list({ [READ_MODE_HEADER]: 'live' })).toEqual(['live'])
  })

  it('ops read as the context the host passes', async () => {
    await seed()
    const session = await resolveSession(req('/', { role: 'editor' }))
    const read = (access: Parameters<typeof accessContext>[0]) =>
      invokeOp(
        'listPublishedDocuments',
        { collection: 'post', limit: 50, offset: 0 },
        { access: accessContext(access) },
      )
    expect(ids(await read({ session, mode: 'edit' }))).toEqual([
      'draft',
      'live',
    ])
    expect(ids(await read({ session, mode: 'live' }))).toEqual(['live'])
    expect(
      ids(
        await invokeOp(
          'listPublishedDocuments',
          { collection: 'post', limit: 50, offset: 0 },
          { access: publicContext() },
        ),
      ),
    ).toEqual(['live'])
    await expect(
      invokeOp(
        'listPublishedDocuments',
        { collection: 'post', limit: 50, offset: 0 },
        { access: systemContext('test') },
      ),
    ).rejects.toThrow(/session/)
  })
})
