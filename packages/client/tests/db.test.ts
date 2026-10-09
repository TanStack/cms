import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { defineCms } from '@tanstack/cms-core'
import { closeStore, commitDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '@tanstack/cms-api'
import { createCmsClient } from '../src/index'
import { createCmsCollectionOptions } from '../src/db'

let dataDir = ''
const handler = createCmsApiHandler()

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-db-'))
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
      getUser: ({ request }) =>
        request.headers.get('authorization') === 'Bearer editor'
          ? { id: 'e', name: 'Ed', role: 'editor' }
          : null,
    },
  })
})

afterEach(async () => {
  await closeStore()
  rmSync(dataDir, { recursive: true, force: true })
})

function posts(auth?: string) {
  const cms = createCmsClient({
    baseUrl: 'http://cms.test/',
    fetch: (input, init) =>
      handler(new Request(input as string, init as RequestInit)),
    getAuthHeader: () => auth,
  })
  return createCollection(
    createCmsCollectionOptions<{ title: string; published?: boolean }>(
      cms,
      new QueryClient(),
      'post',
    ),
  )
}

describe('createCmsCollectionOptions', () => {
  it('loads every document for content readers, drafts included', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const rows = await posts('Bearer editor').toArrayWhenReady()
    expect(rows.map((r) => r.id).sort()).toEqual(['a', 'b'])
    expect(rows.find((r) => r.id === 'a')).toMatchObject({ title: 'A' })
  })

  it('loads only published documents anonymously', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    await commitDocument('post', 'b', { title: 'B', published: false })
    const rows = await posts().toArrayWhenReady()
    expect(rows.map((r) => r.id)).toEqual(['a'])
  })

  it('writes through the CMS operations and publishes updates', async () => {
    await commitDocument('post', 'a', { title: 'A', published: true })
    const collection = posts('Bearer editor')
    await collection.toArrayWhenReady()
    const cms = createCmsClient({
      baseUrl: 'http://cms.test/',
      fetch: (input, init) =>
        handler(new Request(input as string, init as RequestInit)),
    })

    await collection.update('a', (d) => {
      d.title = 'A2'
    }).isPersisted.promise
    const live = await cms.op('getPublicDocument', { slugOrId: 'a' })
    expect(live?.doc).toMatchObject({ title: 'A2' })

    await collection.insert({ id: 'c', title: 'C', published: true })
      .isPersisted.promise
    expect(
      (await cms.op('getPublicDocument', { slugOrId: 'c' }))?.doc,
    ).toMatchObject({ title: 'C' })

    await collection.delete('c').isPersisted.promise
    expect(await cms.op('getPublicDocument', { slugOrId: 'c' })).toBeNull()
  })
})
