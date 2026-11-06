import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentToolName,
  createCms,
  defineCollection,
  getInput,
  listInput,
  normalizeSession,
  opSchemas,
  readVerbs,
  related,
} from '../src/index'
import {
  closeStore,
  commitDocument,
  deleteDocument,
  getAs,
  listAs,
  queryDocuments,
  queryDocumentsAs,
  readDocument,
  readDocumentAs,
  runOp,
  stageWrite,
} from '../src/server'
import {
  accessContext,
  publicContext,
  systemContext,
} from '../src/server/access-context'
import { cmsAs } from '../src/server/cms-as'
import { getStorage } from '../src/server/storage'
import type { Cms, CmsConfig, Doc, ListResult, ReadResult } from '../src/index'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const as = (role: string) =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: role === 'admin',
    user: { id: `u-${role}`, name: role, role },
  })

const author = defineCollection({
  name: 'author',
  label: 'Authors',
  titleField: 'name',
  fields: [{ name: 'name', label: 'Name', type: 'text' }],
})

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
    { name: 'rank', label: 'Rank', type: 'number' },
    {
      name: 'secret',
      label: 'Secret',
      type: 'text',
      access: { read: ['admin'] },
    },
    { name: 'author', label: 'Author', type: 'relation', collection: 'author' },
  ],
})

const memo = defineCollection({
  name: 'memo',
  label: 'Memos',
  titleField: 'title',
  access: { read: ['editor', 'admin'] },
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
})

const node = defineCollection({
  name: 'node',
  label: 'Nodes',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'parent', label: 'Parent', type: 'relation', collection: 'node' },
    {
      name: 'links',
      label: 'Links',
      type: 'relation',
      collection: 'node',
      many: true,
    },
    { name: 'memo', label: 'Memo', type: 'relation', collection: 'memo' },
    {
      name: 'meta',
      label: 'Meta',
      type: 'group',
      fields: [
        {
          name: 'owner',
          label: 'Owner',
          type: 'relation',
          collection: 'author',
        },
      ],
    },
  ],
})

function config(): CmsConfig {
  const dataDir = mkdtempSync(join(tmpdir(), 'tanstack-cms-verbs-'))
  dirs.push(dataDir)
  return { dataDir, collections: [author, post, memo, node], blockTypes: [] }
}

async function seeded(): Promise<Cms> {
  const cms = createCms(config())
  await cms.run(async () => {
    await commitDocument('author', 'ada', { name: 'Ada', published: true })
    await commitDocument('author', 'bob', { name: 'Bob' })
    await commitDocument('post', 'hello', {
      title: 'Hello',
      slug: 'hello',
      rank: 2,
      secret: 's1',
      author: 'ada',
      published: true,
    })
    await commitDocument('post', 'hola', {
      title: 'Hola',
      slug: 'hello',
      rank: 3,
      locale: 'es',
      published: true,
    })
    await commitDocument('post', 'draft', {
      title: 'Draft',
      slug: 'draft',
      rank: 1,
      author: 'bob',
    })
    await commitDocument('memo', 'm1', { title: 'Memo', published: true })
    await commitDocument('node', 'a', { title: 'A', published: true })
    await commitDocument('node', 'gone', { title: 'Gone', published: true })
    await commitDocument('node', 'b', {
      title: 'B',
      parent: 'a',
      links: ['a', 'gone'],
      memo: 'm1',
      meta: { owner: 'bob' },
      published: true,
    })
    await commitDocument('node', 'a', {
      title: 'A',
      parent: 'b',
      links: ['a', 'b'],
      meta: { owner: 'ada' },
      published: true,
    })
    await deleteDocument('node', 'gone', { purge: true, force: true })
    await stageWrite({
      collection: 'post',
      docId: 'hello',
      type: 'update',
      doc: { title: 'Hello (staged)', slug: 'hello', published: true },
      actor: 'ada',
    })
  })
  return cms
}

const editor = () => accessContext({ session: as('editor'), mode: 'edit' })

describe('get', () => {
  it('reads by id or locator, as the context sees it', async () => {
    const cms = await seeded()
    const pub = cmsAs(cms, publicContext())
    const byId = await pub.get({ collection: 'post', id: 'hello' })
    expect(byId).toEqual({
      id: 'hello',
      locator: 'hello',
      collection: 'post',
      doc: expect.objectContaining({ title: 'Hello' }),
      relations: { author: expect.objectContaining({ name: 'Ada' }) },
    })
    expect(byId?.doc).not.toHaveProperty('secret')
    expect((await pub.get({ collection: 'post', locator: '/hello' }))?.id).toBe(
      'hello',
    )
    expect(await pub.get({ collection: 'post', id: 'draft' })).toBeNull()
    expect(await pub.get({ collection: 'post', locator: 'draft' })).toBeNull()
    expect(await pub.get({ collection: 'post', id: 'missing' })).toBeNull()
    expect(await pub.get({ collection: 'nope', id: 'hello' })).toBeNull()
  })

  it('reads the working copy in edit and preview modes', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, editor())
    expect((await db.get({ collection: 'post', id: 'hello' }))?.doc.title).toBe(
      'Hello (staged)',
    )
    expect((await db.get({ collection: 'post', id: 'draft' }))?.doc.title).toBe(
      'Draft',
    )
    const live = cmsAs(
      cms,
      accessContext({ session: as('editor'), mode: 'live' }),
    )
    expect(
      (await live.get({ collection: 'post', id: 'hello' }))?.doc.title,
    ).toBe('Hello')
    expect(await live.get({ collection: 'post', id: 'draft' })).toBeNull()
  })

  it('matches a locator in the requested locale', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, publicContext())
    expect(
      (await db.get({ collection: 'post', locator: 'hello', locale: 'es' }))
        ?.id,
    ).toBe('hola')
    expect(
      (await db.get({ collection: 'post', locator: 'hello', locale: 'en' }))
        ?.id,
    ).toBe('hello')
  })

  it('hides collections the context may not read', async () => {
    const cms = await seeded()
    const viewer = accessContext({ session: as('viewer'), mode: 'edit' })
    expect(
      await cmsAs(cms, viewer).get({ collection: 'memo', id: 'm1' }),
    ).toBeNull()
    expect(
      (await cmsAs(cms, editor()).get({ collection: 'memo', id: 'm1' }))?.id,
    ).toBe('m1')
  })

  it('populates by default; populate: false returns ids only', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, publicContext())
    const populated = await db.get({ collection: 'post', id: 'hello' })
    expect(populated && related(populated, 'author')).toEqual(
      expect.objectContaining({ name: 'Ada' }),
    )
    const plain = await db.get({
      collection: 'post',
      id: 'hello',
      populate: false,
    })
    expect(plain).not.toHaveProperty('relations')
    expect(plain?.doc.author).toBe('ada')
    expect(plain && related(plain, 'author')).toBeNull()
  })

  it('populates only the selected paths', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, systemContext('test: populate'))
    const got = await db.get({
      collection: 'node',
      id: 'a',
      populate: ['links', 'meta'],
    })
    expect(Object.keys(got?.relations ?? {}).sort()).toEqual([
      'links',
      'meta.owner',
    ])
    expect(
      (await db.get({ collection: 'node', id: 'a', populate: ['meta.owner'] }))
        ?.relations,
    ).toEqual({ 'meta.owner': expect.objectContaining({ name: 'Ada' }) })
    expect(
      await db.get({ collection: 'node', id: 'a', populate: [] }),
    ).not.toHaveProperty('relations')
  })

  it('populates depth 1, so cycles and self-references stay ids', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, systemContext('test: populate'))
    const a = await db.get({ collection: 'node', id: 'a' })
    expect(a?.relations?.parent).toEqual(
      expect.objectContaining({ title: 'B', parent: 'a' }),
    )
    expect(a?.relations?.links).toEqual([
      expect.objectContaining({ title: 'A', links: ['a', 'b'] }),
      expect.objectContaining({ title: 'B' }),
    ])
  })

  it('resolves trashed, missing and hidden targets to null', async () => {
    const cms = await seeded()
    await cms.run(() =>
      deleteDocument('author', 'ada', { actor: 'test', force: true }),
    )
    const sys = cmsAs(cms, systemContext('test: populate'))
    expect(
      (await sys.get({ collection: 'post', id: 'hello' }))?.relations,
    ).toEqual({ author: null })
    expect(
      (await sys.get({ collection: 'node', id: 'b' }))?.relations?.links,
    ).toEqual([expect.objectContaining({ title: 'A' })])
    const viewer = cmsAs(
      cms,
      accessContext({ session: as('viewer'), mode: 'live' }),
    )
    const b = await viewer.get({ collection: 'node', id: 'b' })
    // Bob is a draft author; memos are for editors only.
    expect(b?.relations?.['meta.owner']).toBeNull()
    expect(b?.relations?.memo).toBeNull()
    expect(b?.relations?.links).toEqual([
      expect.objectContaining({ title: 'A' }),
    ])
  })

  it('takes exactly one of id or locator', async () => {
    const cms = await seeded()
    const ctx = publicContext()
    await cms.run(async () => {
      await expect(
        getAs(ctx, { collection: 'post' } as never),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        getAs(ctx, { collection: 'post', id: 'a', locator: 'b' } as never),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })
  })
})

describe('list', () => {
  it('lists what the context sees, with filters, sort, and paging', async () => {
    const cms = await seeded()
    const pub = cmsAs(cms, publicContext())
    const page = await pub.list({ collection: 'post', sort: { field: 'rank' } })
    expect(page.items.map((i) => i.id)).toEqual(['hello', 'hola'])
    expect(page.total).toBe(2)
    expect(page.items[0]).toEqual({
      id: 'hello',
      locator: 'hello',
      collection: 'post',
      doc: expect.not.objectContaining({ secret: 's1' }),
      relations: { author: expect.objectContaining({ name: 'Ada' }) },
    })
    expect(
      (await pub.list({ collection: 'post', locale: 'es' })).items.map(
        (i) => i.id,
      ),
    ).toEqual(['hola'])
    expect(
      (
        await pub.list({ collection: 'post', where: { rank: { gte: 3 } } })
      ).items.map((i) => i.id),
    ).toEqual(['hola'])

    const first = await cmsAs(cms, editor()).list({
      collection: 'post',
      sort: { field: 'rank' },
      limit: 2,
    })
    expect(first.items.map((i) => i.id)).toEqual(['draft', 'hello'])
    expect(first.nextCursor).toBeTruthy()
    const second = await cmsAs(cms, editor()).list({
      collection: 'post',
      sort: { field: 'rank' },
      limit: 2,
      cursor: first.nextCursor,
    })
    expect(second.items.map((i) => i.id)).toEqual(['hola'])
    expect(second.nextCursor).toBeUndefined()
  })

  it('lists every readable collection without one', async () => {
    const cms = await seeded()
    const viewer = accessContext({ session: as('viewer'), mode: 'live' })
    const all = await cmsAs(cms, viewer).list()
    expect(new Set(all.items.map((i) => i.collection))).toEqual(
      new Set(['author', 'post', 'node']),
    )
  })

  it('pages 100 at a time by default and at most 500', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const bag = await listInput.parseAsync({})
      expect(bag.limit).toBe(100)
      await expect(
        listAs(publicContext(), { limit: 501 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })
  })

  it('populates per item by default, unless populate is false', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, systemContext('test: populate'))
    const plain = await db.list({ collection: 'post', populate: false })
    expect(plain.items.every((i) => !('relations' in i))).toBe(true)
    const populated = await db.list({
      collection: 'post',
      sort: { field: 'rank' },
    })
    expect(populated.items.map((i) => related(i, 'author'))).toEqual([
      expect.objectContaining({ name: 'Bob' }),
      expect.objectContaining({ name: 'Ada' }),
      null,
    ])
  })

  it('reads each target collection once per page', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      for (let i = 0; i < 20; i++) {
        await commitDocument('post', `p${i}`, {
          title: `P${i}`,
          author: i % 2 ? 'ada' : 'bob',
        })
      }
      const storage = await getStorage()
      const spy = vi.spyOn(storage, 'getDocuments')
      try {
        const page = await listAs(systemContext('test: populate'), {
          collection: 'post',
        })
        expect(page.items).toHaveLength(23)
        expect(spy.mock.calls.map(([target]) => target)).toEqual(['author'])
        expect(new Set(spy.mock.calls[0]?.[1])).toEqual(new Set(['ada', 'bob']))
        spy.mockClear()
        await listAs(systemContext('test: populate'), {
          collection: 'node',
        })
        expect(spy.mock.calls.map(([target]) => target).sort()).toEqual([
          'author',
          'memo',
          'node',
        ])
      } finally {
        spy.mockRestore()
      }
    })
  })
})

describe('the old verbs keep their defaults', () => {
  it('legacy reads are unchanged', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      expect(
        (await queryDocuments({ collection: 'post' })).items.every(
          (i) => !('relations' in i),
        ),
      ).toBe(true)
      const ctx = publicContext()
      expect(
        (await queryDocumentsAs(ctx, { collection: 'post' })).items.map(
          (i) => i.id,
        ),
      ).toEqual(['hello', 'hola'])
      expect(await readDocument('post', 'hello')).toMatchObject({
        author: 'ada',
      })
      expect(await readDocumentAs(ctx, 'post', 'draft')).toBeNull()
    })
  })
})

describe('the registry', () => {
  it('derives the agent tools from the canonical verbs', () => {
    expect(readVerbs.map(agentToolName)).toEqual([
      'get_document',
      'list_documents',
    ])
    const tool = (name: string) => opSchemas.find((s) => s.name === name)
    expect(tool('get_document')?.inputSchema).toBe(getInput)
    expect(tool('list_documents')?.inputSchema).not.toBe(listInput)
    expect(readVerbs[1].agentInput.shape.where).toBe(listInput.shape.where)
    expect(tool('read_document')?.description).toMatch(/^Deprecated/)
    expect(tool('search_documents')).toBeDefined()
  })

  it('populates get_document by default, list and search only when asked', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const ctx = editor()
      const got = (await runOp(
        'get_document',
        { collection: 'post', id: 'draft' },
        'agent',
        ctx,
      )) as ReadResult
      expect(got.relations).toEqual({
        author: expect.objectContaining({ name: 'Bob' }),
      })
      const listed = (await runOp(
        'list_documents',
        { collection: 'post' },
        'agent',
        ctx,
      )) as ListResult
      expect(listed.items.some((i) => 'relations' in i)).toBe(false)
      const asked = (await runOp(
        'list_documents',
        { collection: 'post', populate: ['author'] },
        'agent',
        ctx,
      )) as ListResult
      expect(asked.items.some((i) => i.relations?.author)).toBe(true)
      const searched = (await runOp(
        'search_documents',
        { collection: 'post' },
        'agent',
        ctx,
      )) as { items: Array<{ relations?: unknown }> }
      expect(searched.items.some((i) => 'relations' in i)).toBe(false)
      const searchedPopulated = (await runOp(
        'search_documents',
        { collection: 'post', populate: true },
        'agent',
        ctx,
      )) as { items: Array<{ relations?: unknown }> }
      expect(searchedPopulated.items.some((i) => i.relations)).toBe(true)
      const legacy = (await runOp(
        'read_document',
        { collection: 'post', id: 'hello' },
        'agent',
        ctx,
      )) as Doc
      expect(legacy).not.toHaveProperty('relations')
    })
  })

  it('serves get and list as agent tools; read_document keeps its shape', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const ctx = editor()
      const got = (await runOp(
        'get_document',
        { collection: 'post', locator: 'hello' },
        'agent',
        ctx,
      )) as ReadResult
      expect(got.doc.title).toBe('Hello (staged)')
      const listed = (await runOp(
        'list_documents',
        { collection: 'post', limit: 1 },
        'agent',
        ctx,
      )) as ListResult
      expect(listed.items).toHaveLength(1)
      expect(listed.total).toBe(3)
      const legacy = (await runOp(
        'read_document',
        { collection: 'post', id: 'hello' },
        'agent',
        ctx,
      )) as Doc
      expect(legacy.title).toBe('Hello (staged)')
      await expect(
        runOp(
          'read_document',
          { collection: 'post', id: 'missing' },
          'agent',
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(
        await runOp(
          'get_document',
          { collection: 'post', id: 'missing' },
          'agent',
          ctx,
        ),
      ).toBeNull()
    })
  })

  it('types the bound verbs', () => {
    type Db = ReturnType<typeof cmsAs>
    const bags = (db: Db) => [
      db.get({ collection: 'post', id: 'a' }),
      db.get({ collection: 'post', locator: 'a' }),
      // @ts-expect-error -- `id` and `locator` are exclusive
      db.get({ collection: 'post', id: 'a', locator: 'b' }),
      // @ts-expect-error -- one of them is required
      db.get({ collection: 'post' }),
    ]
    expect(typeof bags).toBe('function')
  })
})
