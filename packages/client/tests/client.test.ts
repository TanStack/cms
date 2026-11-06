import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineCms } from '@tanstack/cms-core'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api'
import { CmsApiError, createCmsClient } from '../src/index'
import { collectionKey } from '../src/keys'
import type { CmsClientOptions } from '../src/index'

let dataDir = ''
const handler = createCmsApiHandler()

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-client-'))
  defineCms({
    dataDir,
    blockTypes: [],
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [{ name: 'title', label: 'Title', type: 'text' }],
      },
    ],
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

function client(auth?: string, extra: Partial<CmsClientOptions> = {}) {
  return createCmsClient({
    baseUrl: 'http://cms.test/',
    fetch: (input, init) =>
      handler(new Request(input as string, init as RequestInit)),
    getAuthHeader: () => auth,
    ...extra,
  })
}

describe('createCmsClient', () => {
  it('reads published content anonymously', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const { items, total } = await client().list({
      collection: 'post',
      populate: false,
    })
    expect(total).toBe(1)
    expect(items[0]).toMatchObject({ id: 'a', doc: { title: 'A' } })
  })

  it('asks for its read mode and keys its cache by it', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const editor = client('Bearer editor')
    expect((await editor.list({ collection: 'post' })).total).toBe(2)
    const live = client('Bearer editor', { mode: 'live', cacheScope: 'site' })
    expect(live.mode).toBe('live')
    expect((await live.list({ collection: 'post' })).total).toBe(1)
    expect(collectionKey(live, 'post')).toEqual(['cms', 'site:live', 'post'])
    expect(
      collectionKey(client(undefined, { cacheScope: 'site' }), 'post'),
    ).toEqual(['cms', 'site', 'post'])
  })

  it('reads with the canonical get and list', async () => {
    await commitDocument('post', 'a', {
      title: 'A',
      slug: 'first',
      published: true,
    })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const anon = client()
    expect(await anon.get({ collection: 'post', locator: 'first' })).toEqual({
      id: 'a',
      locator: 'first',
      collection: 'post',
      doc: expect.objectContaining({ title: 'A' }),
      relations: {},
    })
    expect(
      await anon.get({ collection: 'post', id: 'a', populate: false }),
    ).not.toHaveProperty('relations')
    expect(await anon.get({ collection: 'post', id: 'b' })).toBeNull()
    const page = await anon.list({ collection: 'post' })
    expect(page.items.map((i) => i.id)).toEqual(['a'])
    expect(page.total).toBe(1)

    const editor = client('Bearer editor')
    expect((await editor.get({ collection: 'post', id: 'b' }))?.doc).toEqual(
      expect.objectContaining({ title: 'B' }),
    )
    expect((await editor.list({ collection: 'post' })).total).toBe(2)
    const live = client('Bearer editor', { mode: 'live' })
    expect(await live.get({ collection: 'post', id: 'b' })).toBeNull()
    expect((await live.list({ collection: 'post' })).total).toBe(1)

    const err = (await anon
      .get({ collection: 'post', id: 'a', locator: 'first' } as never)
      .catch((e: unknown) => e)) as CmsApiError
    expect(err.code).toBe('BAD_REQUEST')
  })

  it('writes with the canonical save and act', async () => {
    const editor = client('Bearer editor')
    const created = await editor.save({
      collection: 'post',
      id: 'n',
      doc: { title: 'New', published: true },
      create: true,
    })
    expect(created).toMatchObject({
      id: 'n',
      doc: { title: 'New', _revision: 1 },
      state: { label: 'Published', revision: 1, changeSet: null },
    })
    const drafted = await editor.save({
      collection: 'post',
      id: 'n',
      doc: { title: 'Next' },
      expectedRevision: created.state.revision,
    })
    expect(drafted.state.changeSet).toMatchObject({ source: 'draft' })
    const discarded = await editor.act({
      collection: 'post',
      id: 'n',
      action: 'discard',
    })
    expect(discarded).toMatchObject({
      doc: { title: 'New' },
      state: { label: 'Published', changeSet: null },
    })
    const err = (await client()
      .save({ collection: 'post', id: 'n', doc: { title: 'x' } })
      .catch((e: unknown) => e)) as CmsApiError
    expect(err.code).toBe('UNAUTHORIZED')
  })

  it('surfaces structured errors', async () => {
    const err = await client()
      .save({ collection: 'post', id: 'a', doc: { title: 'nope' } })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CmsApiError)
    expect(err).toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
  })

  it('writes with an auth header and follows the draft workflow', async () => {
    const editor = client('Bearer editor')
    const posts = editor.collection('post')
    await editor.save({
      collection: 'post',
      id: 'a',
      create: true,
      doc: { title: 'A', published: true },
    })
    expect(await posts.get('a')).toMatchObject({ title: 'A' })
    const saved = await editor.save({
      collection: 'post',
      id: 'a',
      doc: { title: 'A2', published: true },
    })
    expect(saved).toMatchObject({ state: { changeSet: { source: 'draft' } } })
    await editor.save({
      collection: 'post',
      id: 'a',
      doc: { title: 'A3', published: true },
      publish: true,
    })
    const live = await client().get({ collection: 'post', id: 'a' })
    expect(live?.doc).toMatchObject({ title: 'A3' })
    await posts.delete('a')
    expect(await posts.get('a')).toBeNull()
  })

  it('rejects invalid input with BAD_REQUEST details', async () => {
    const err = (await client()
      .op('list', { collection: 'post', limit: 9999 })
      .catch((e: unknown) => e)) as CmsApiError
    expect(err.code).toBe('BAD_REQUEST')
    expect(err.details).toMatchObject({ issues: expect.any(Array) })
  })
})
