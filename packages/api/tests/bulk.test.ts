import { afterEach, describe, expect, it } from 'vitest'
import { commitDocument, systemContext, getAs } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role = 'editor') {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- assertions probe op-specific result shapes
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

async function seed() {
  setupCms()
  await commitDocument('post', 'a', { title: 'A', published: false })
  await commitDocument('post', 'b', { title: 'B', published: false })
  await commitDocument('post', 'c', { title: 'C', published: true })
}

describe('bulkDocuments', () => {
  it('publishes several documents and reports each result', async () => {
    await seed()
    const res = await call('bulkDocuments', {
      collection: 'post',
      ids: ['a', 'b', 'missing'],
      action: 'publish',
    })
    expect(res.status).toBe(200)
    expect(res.result.ok).toBe(false)
    expect(res.result.results).toEqual([
      { id: 'a', ok: true },
      { id: 'b', ok: true },
      {
        id: 'missing',
        ok: false,
        error: expect.objectContaining({ code: 'NOT_FOUND' }),
      },
    ])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(true)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'b',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(true)
  })

  it('publishing takes the pending draft of a live document', async () => {
    await seed()
    await call('save', {
      collection: 'post',
      id: 'c',
      doc: { title: 'C draft', published: true },
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'c',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('C')
    await call('bulkDocuments', {
      collection: 'post',
      ids: ['c'],
      action: 'publish',
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'c',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('C draft')
  })

  it('unpublishes and deletes', async () => {
    await seed()
    await call('bulkDocuments', {
      collection: 'post',
      ids: ['c'],
      action: 'unpublish',
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'c',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)
    const del = await call(
      'bulkDocuments',
      { collection: 'post', ids: ['a', 'b'], action: 'delete' },
      'admin',
    )
    expect(del.result.ok).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'a',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'b',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('requires publish rights for publish and delete rights for delete', async () => {
    await seed()
    const asAuthor = await call(
      'bulkDocuments',
      { collection: 'post', ids: ['a'], action: 'publish' },
      'author',
    )
    expect(asAuthor.code).toBe('FORBIDDEN')
    const asViewer = await call(
      'bulkDocuments',
      { collection: 'post', ids: ['a'], action: 'delete' },
      'viewer',
    )
    expect(asViewer.status).toBe(403)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'a',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)
  })
})

describe('listDocumentSummaries columns', () => {
  it('returns requested scalar column values and drops unknown fields', async () => {
    setupCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'author', label: 'Author', type: 'text', required: false },
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              required: false,
              access: { read: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'x', {
      title: 'X',
      author: 'Ada',
      secret: 'shh',
      published: true,
    })
    const res = await call('listDocumentSummaries', {
      collection: 'post',
      columns: ['author', 'secret', 'nope'],
    })
    expect(res.result.items[0].values).toEqual({ author: 'Ada' })
    const asAdmin = await call(
      'listDocumentSummaries',
      { collection: 'post', columns: ['author', 'secret'] },
      'admin',
    )
    expect(asAdmin.result.items[0].values).toEqual({
      author: 'Ada',
      secret: 'shh',
    })
  })
})
