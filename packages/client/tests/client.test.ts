import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api'
import { CmsApiError, createCmsClient } from '../src/index'

let dataDir = ''
const handler = createCmsApiHandler()

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-client-'))
  defineCms({
    dataDir,
    blockTypes: [],
    collections: {
      post: {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    },
    auth: {
      getUser: ({ request }) => {
        const key = request.headers.get('authorization')
        return key === 'Bearer editor'
          ? { id: 'e', name: 'Ed', role: 'editor' }
          : null
      },
    },
  })
})

afterEach(async () => {
  await closeStore()
  rmSync(dataDir, { recursive: true, force: true })
})

function client(auth?: string) {
  return createCmsClient({
    baseUrl: 'http://cms.test/',
    fetch: (input, init) =>
      handler(new Request(input as string, init as RequestInit)),
    getAuthHeader: () => auth,
  })
}

describe('createCmsClient', () => {
  it('reads published content anonymously', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const { items, total } = await client().collection('post').published()
    expect(total).toBe(1)
    expect(items[0]).toMatchObject({ id: 'a', doc: { title: 'A' } })
  })

  it('surfaces structured errors', async () => {
    const err = await client()
      .collection('post')
      .save('a', { title: 'nope' })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CmsApiError)
    expect(err).toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
  })

  it('writes with an auth header and follows the draft workflow', async () => {
    const posts = client('Bearer editor').collection('post')
    await posts.create('a', { title: 'A', published: true })
    expect(await posts.get('a')).toMatchObject({ title: 'A' })
    const saved = await posts.save('a', { title: 'A2', published: true })
    expect(saved).toMatchObject({ draft: true })
    await posts.save('a', { title: 'A3', published: true }, { publish: true })
    const live = await client().op('getPublicDocument', { slugOrId: 'a' })
    expect(live?.doc).toMatchObject({ title: 'A3' })
    await posts.delete('a')
    expect(await posts.get('a')).toBeNull()
  })

  it('rejects invalid input with BAD_REQUEST details', async () => {
    const err = (await client()
      .op('listPublishedDocuments', { collection: 'post', limit: 9999 })
      .catch((e: unknown) => e)) as CmsApiError
    expect(err.code).toBe('BAD_REQUEST')
    expect(err.details).toMatchObject({ issues: expect.any(Array) })
  })
})
