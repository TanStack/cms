import { afterEach, describe, expect, it } from 'vitest'
import { getInput, listInput, readVerbs } from '@tanstack/cms-core'
import { commitDocument, stageWrite } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { allOps, ops } from '../src/ops'
import { cleanup, req, setupCms } from './helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(
  name: string,
  input: unknown,
  init: { role?: string; headers?: Record<string, string>; get?: boolean } = {},
) {
  const res = await handler(
    init.get
      ? req(
          `/api/cms/v1/ops/${name}?input=${encodeURIComponent(JSON.stringify(input))}`,
          { role: init.role, headers: init.headers },
        )
      : req(`/api/cms/v1/ops/${name}`, {
          method: 'POST',
          role: init.role,
          headers: { 'content-type': 'application/json', ...init.headers },
          body: JSON.stringify(input),
        }),
  )
  const body = (await res.json()) as {
    result?: unknown
    error?: { code: string }
  }
  return { status: res.status, result: body.result, code: body.error?.code }
}

const collections: Partial<CmsConfig> = {
  collections: [
    {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        {
          name: 'internalNotes',
          label: 'Internal notes',
          type: 'text',
          access: { read: ['editor', 'admin'] },
        },
        { name: 'page', label: 'Page', type: 'relation', collection: 'page' },
      ],
    },
    {
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      access: { read: ['admin'], write: ['admin'] },
    },
  ],
}

async function seed() {
  await commitDocument('page', 'about', { title: 'About', published: true })
  await commitDocument('post', 'hello', {
    title: 'Hello',
    slug: 'hello-world',
    internalNotes: 'secret',
    page: 'about',
    published: true,
  })
  await commitDocument('post', 'draft', { title: 'Draft' })
  await stageWrite({
    collection: 'post',
    docId: 'hello',
    type: 'update',
    doc: { title: 'Hello (staged)', slug: 'hello-world', published: true },
    actor: 'ada',
  })
}

describe('get and list over HTTP', () => {
  it('are registry ops with the canonical bags', () => {
    expect(ops.get.input).toBe(getInput)
    expect(ops.list.input).toBe(listInput)
    const all = allOps()
    for (const verb of readVerbs) {
      expect(all[verb.name]?.description).toContain(verb.description)
      expect(all[`${verb.name}_${verb.noun}`]?.input).toBe(verb.agentInput)
    }
  })

  it('read published documents for anyone, redacted', async () => {
    setupCms(collections)
    await seed()
    const got = await call(
      'get',
      { collection: 'post', locator: 'hello-world' },
      { get: true },
    )
    expect(got.status).toBe(200)
    expect(got.result).toEqual({
      id: 'hello',
      locator: 'hello-world',
      collection: 'post',
      doc: expect.objectContaining({ title: 'Hello' }),
      relations: { page: expect.objectContaining({ title: 'About' }) },
    })
    expect(JSON.stringify(got.result)).not.toContain('secret')
    expect(
      (
        await call(
          'get',
          { collection: 'post', id: 'hello', populate: false },
          { get: true },
        )
      ).result,
    ).not.toHaveProperty('relations')
    expect(
      (await call('get', { collection: 'post', id: 'draft' })).result,
    ).toBeNull()
    const listed = await call('list', { collection: 'post' })
    expect(listed.result).toMatchObject({
      total: 1,
      items: [{ id: 'hello', relations: { page: { title: 'About' } } }],
    })
    // Published pages read as the public site reads them, as before.
    expect((await call('list', { collection: 'page' })).result).toMatchObject({
      total: 1,
    })
  })

  it('show content readers the working copy unless they ask for live', async () => {
    setupCms(collections)
    await seed()
    const got = (await call(
      'get',
      { collection: 'post', id: 'hello' },
      { role: 'editor' },
    )) as { result: { doc: Record<string, unknown> } }
    expect(got.result.doc).toMatchObject({
      title: 'Hello (staged)',
    })
    expect(
      (await call('list', { collection: 'post' }, { role: 'editor' })).result,
    ).toMatchObject({ total: 2 })
    const live = { 'x-cms-read-mode': 'live' }
    expect(
      (
        await call(
          'get',
          { collection: 'post', id: 'draft' },
          { role: 'editor', headers: live },
        )
      ).result,
    ).toBeNull()
    expect(
      (
        await call(
          'list',
          { collection: 'post' },
          { role: 'editor', headers: live },
        )
      ).result,
    ).toMatchObject({ total: 1 })
  })

  it('validate the bag', async () => {
    setupCms(collections)
    await seed()
    expect(
      (await call('get', { collection: 'post', id: 'a', locator: 'b' })).code,
    ).toBe('BAD_REQUEST')
    expect((await call('list', { limit: 501 })).code).toBe('BAD_REQUEST')
  })

  it('leave listPublishedDocuments as it was', async () => {
    setupCms(collections)
    await seed()
    const old = await call('listPublishedDocuments', { collection: 'post' })
    expect(old.result).toEqual({
      items: [
        { id: 'hello', doc: expect.objectContaining({ title: 'Hello' }) },
      ],
      total: 1,
    })
  })
})
