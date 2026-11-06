import { afterEach, describe, expect, it } from 'vitest'
import {
  commitDocument,
  readTrashedDocument,
  systemContext,
  getAs,
} from '@tanstack/cms-core/server'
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

async function callGet(name: string, input: unknown, role = 'editor') {
  const res = await handler(
    req(
      `/api/cms/v1/ops/${name}?input=${encodeURIComponent(JSON.stringify(input))}`,
      { role },
    ),
  )
  // oxlint-disable-next-line typescript/no-explicit-any -- op-specific result
  const body = (await res.json()) as { result?: any; error?: { code: string } }
  return { status: res.status, result: body.result, code: body.error?.code }
}

async function seed() {
  setupCms()
  await commitDocument('post', 'a', { title: 'A', published: true })
  await commitDocument('post', 'b', { title: 'B', published: true })
}

describe('soft delete / trash / restore / purge', () => {
  it('deleteDoc trashes the document and excludes it from normal listings', async () => {
    await seed()
    expect(
      (await call('deleteDoc', { collection: 'post', id: 'a' })).status,
    ).toBe(200)
    // Gone from normal reads, retained in the trash.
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
    expect(await readTrashedDocument('post', 'a')).not.toBeNull()

    const live = await callGet('listDocumentSummaries', { collection: 'post' })
    expect(live.result.items.map((i: { id: string }) => i.id)).toEqual(['b'])

    const trash = await callGet('listDocumentSummaries', {
      collection: 'post',
      status: 'trash',
    })
    expect(trash.result.items.map((i: { id: string }) => i.id)).toEqual(['a'])
    expect(typeof trash.result.items[0].deletedAt).toBe('string')
  })

  it('restoreDoc brings a trashed document back', async () => {
    await seed()
    await call('deleteDoc', { collection: 'post', id: 'a' })
    expect(
      (await call('restoreDoc', { collection: 'post', id: 'a' })).status,
    ).toBe(200)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'a',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    expect(await readTrashedDocument('post', 'a')).toBeNull()
  })

  it('purgeDoc permanently removes a document', async () => {
    await seed()
    await call('deleteDoc', { collection: 'post', id: 'a' })
    expect(
      (await call('purgeDoc', { collection: 'post', id: 'a' })).status,
    ).toBe(200)
    expect(await readTrashedDocument('post', 'a')).toBeNull()
  })

  it('enforces content.delete for restore and purge', async () => {
    await seed()
    await call('deleteDoc', { collection: 'post', id: 'a' })
    expect(
      (await call('restoreDoc', { collection: 'post', id: 'a' }, 'author'))
        .code,
    ).toBe('FORBIDDEN')
    expect(
      (await call('purgeDoc', { collection: 'post', id: 'a' }, 'author')).code,
    ).toBe('FORBIDDEN')
  })

  it('bulk restore and purge operate over several documents', async () => {
    await seed()
    await call('deleteDoc', { collection: 'post', id: 'a' })
    await call('deleteDoc', { collection: 'post', id: 'b' })

    const restored = await call('bulkDocuments', {
      collection: 'post',
      ids: ['a'],
      action: 'restore',
    })
    expect(restored.result.ok).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'a',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    expect(await readTrashedDocument('post', 'b')).not.toBeNull()

    const purged = await call('bulkDocuments', {
      collection: 'post',
      ids: ['b'],
      action: 'purge',
    })
    expect(purged.result.ok).toBe(true)
    expect(await readTrashedDocument('post', 'b')).toBeNull()
  })
})
