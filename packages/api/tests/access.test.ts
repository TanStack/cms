import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PERMISSIONS } from '@tanstack/cms-core'
import { commitDocument, readDocument } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { ops } from '../src/ops'
import { cleanup, cookieAuth, req, setupCms } from './helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(
  name: string,
  input: unknown,
  init: { role?: string; headers?: Record<string, string> } = {},
) {
  const res = await handler(
    req(`/api/cms/v1/ops/${name}`, {
      method: 'POST',
      role: init.role,
      headers: { 'content-type': 'application/json', ...init.headers },
      body: JSON.stringify(input),
    }),
  )
  const body = (await res.json()) as {
    result?: unknown
    error?: { code: string; message: string }
  }
  return {
    status: res.status,
    result: body.result,
    error: body.error?.message,
    code: body.error?.code,
  }
}

const twoCollections: Partial<CmsConfig> = {
  collections: {
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        {
          name: 'internalNotes',
          label: 'Internal notes',
          type: 'text',
          access: { read: ['editor', 'admin'], write: ['admin'] },
        },
      ],
    },
    page: {
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      access: { read: ['admin'], write: ['admin'] },
    },
  },
}

async function seed() {
  await commitDocument('post', 'hello', {
    title: 'Hello',
    slug: '/hello',
    published: true,
    internalNotes: 'secret',
  })
  await commitDocument('post', 'draft', { title: 'Draft', published: false })
  await commitDocument('page', 'about', { title: 'About', published: true })
}

describe('operation access declarations', () => {
  it('every op declares a known access level', () => {
    for (const [name, op] of Object.entries(ops)) {
      const access = (op as { access?: string }).access
      expect(
        access === 'public' ||
          (PERMISSIONS as ReadonlyArray<string>).includes(access ?? ''),
        `${name} declares access "${String(access)}"`,
      ).toBe(true)
    }
  })

  it('every Start server function goes through invokeOp', () => {
    const src = readFileSync(join(__dirname, '../src/start.ts'), 'utf8')
    const fns = [...src.matchAll(/export const (\w+) = createServerFn/g)]
      .map((m) => m[1])
      .filter((name) => name !== 'callOp')
    expect(new Set(fns)).toEqual(new Set(Object.keys(ops)))
    expect(src).toMatch(/export const callOp = createServerFn/)
    const invoked = [...src.matchAll(/invokeOp\('(\w+)'/g)].map((m) => m[1])
    expect(invoked.sort()).toEqual([...fns].sort())
    expect(src).not.toMatch(/\.run\(/)
  })
})

describe('secure by default', () => {
  it('without auth in production only public ops work', async () => {
    setupCms({ ...twoCollections, auth: undefined, dev: false })
    await seed()
    const list = await call('listDocumentSummaries', { collection: 'post' })
    expect(list.status).toBe(401)
    expect(list.code).toBe('UNAUTHORIZED')
    expect(
      (await call('getDocument', { collection: 'post', id: 'hello' })).status,
    ).toBe(401)
    expect(
      (
        await call('saveDoc', {
          collection: 'post',
          id: 'hello',
          doc: { title: 'x' },
        })
      ).status,
    ).toBe(401)

    const pub = await call('getPublicDocument', { slugOrId: 'hello' })
    expect(pub.status).toBe(200)
    expect(
      (await call('getPublicDocument', { slugOrId: 'draft' })).result,
    ).toBeFalsy()
    const published = await call('listPublishedDocuments', {
      collection: 'post',
    })
    expect(published.status).toBe(200)
    expect(JSON.stringify(published.result)).not.toContain('Draft')
  })

  it('without auth in development the local admin works', async () => {
    setupCms({ ...twoCollections, auth: undefined, dev: true })
    await seed()
    const list = await call('listDocumentSummaries', { collection: 'post' })
    expect(list.status).toBe(200)
  })

  it('MCP is denied without credentials', async () => {
    setupCms({ ...twoCollections, auth: undefined, dev: false })
    const res = await handler(
      req('/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    )
    expect(res.status).toBe(401)
  })

  it('the WebMCP dispatcher needs agent.use', async () => {
    setupCms(twoCollections)
    await seed()
    const body = JSON.stringify({
      op: 'list_documents',
      input: { collection: 'post' },
    })
    const anon = await handler(
      req('/api/cms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    )
    expect(anon.status).toBe(401)
    const viewer = await handler(
      req('/api/cms', {
        method: 'POST',
        role: 'viewer',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    )
    expect(viewer.status).toBe(403)
  })
})

describe('roles', () => {
  it('viewers read but cannot write', async () => {
    setupCms(twoCollections)
    await seed()
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'post' },
          { role: 'viewer' },
        )
      ).status,
    ).toBe(200)
    const save = await call(
      'saveDoc',
      { collection: 'post', id: 'hello', doc: { title: 'Nope' } },
      { role: 'viewer' },
    )
    expect(save.status).toBe(403)
    expect(save.code).toBe('FORBIDDEN')
    expect(
      (
        await call(
          'deleteDoc',
          { collection: 'post', id: 'hello' },
          { role: 'viewer' },
        )
      ).status,
    ).toBe(403)
  })

  it('author saves are staged for review; editors commit', async () => {
    setupCms(twoCollections)
    await seed()
    const authored = await call(
      'saveDoc',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'By author', published: true },
      },
      { role: 'author' },
    )
    expect(authored.status).toBe(200)
    expect((authored.result as { staged: boolean }).staged).toBe(true)
    expect((await readDocument('post', 'hello'))?.title).toBe('Hello')
    expect(
      (
        await call(
          'deleteDoc',
          { collection: 'post', id: 'hello' },
          { role: 'author' },
        )
      ).status,
    ).toBe(403)

    const edited = await call(
      'saveDoc',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'By editor', published: true },
        publish: true,
      },
      { role: 'editor' },
    )
    expect((edited.result as { staged: boolean }).staged).toBe(false)
    expect((await readDocument('post', 'hello'))?.title).toBe('By editor')
  })

  it('customers (no CMS role) get nothing beyond public content', async () => {
    setupCms(twoCollections)
    await seed()
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'post' },
          { role: 'customer' },
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await call(
          'getPublicDocument',
          { slugOrId: 'hello' },
          { role: 'customer' },
        )
      ).status,
    ).toBe(200)
  })
})

describe('collection and field access', () => {
  it('collection rules hide collections from lower roles', async () => {
    setupCms(twoCollections)
    await seed()
    const pages = await call(
      'listDocumentSummaries',
      { collection: 'page' },
      { role: 'editor' },
    )
    expect(pages.status).toBe(403)
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'page' },
          { role: 'admin' },
        )
      ).status,
    ).toBe(200)
  })

  it('field rules redact reads and protect writes', async () => {
    setupCms(twoCollections)
    await seed()
    const asViewer = await call(
      'getDocument',
      { collection: 'post', id: 'hello' },
      { role: 'viewer' },
    )
    expect(JSON.stringify(asViewer.result)).not.toContain('secret')
    const asEditor = await call(
      'getDocument',
      { collection: 'post', id: 'hello' },
      { role: 'editor' },
    )
    expect(JSON.stringify(asEditor.result)).toContain('secret')

    await call(
      'saveDoc',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'Edited', published: true, internalNotes: 'overwritten' },
        publish: true,
      },
      { role: 'editor' },
    )
    const stored = await readDocument('post', 'hello')
    expect(stored?.title).toBe('Edited')
    expect(stored?.internalNotes).toBe('secret')

    const pub = await call('getPublicDocument', { slugOrId: 'hello' })
    expect(JSON.stringify(pub.result)).not.toContain('secret')
    const list = await call('listPublishedDocuments', { collection: 'post' })
    expect(JSON.stringify(list.result)).not.toContain('secret')
  })
})

describe('API keys', () => {
  it('admins mint scoped keys that authenticate requests', async () => {
    setupCms({ ...twoCollections, auth: cookieAuth })
    await seed()
    expect(
      (
        await call(
          'createApiKey',
          { name: 'bot', role: 'editor' },
          { role: 'editor' },
        )
      ).status,
    ).toBe(403)

    const created = await call(
      'createApiKey',
      { name: 'bot', role: 'editor', collections: ['post'] },
      { role: 'admin' },
    )
    expect(created.status).toBe(200)
    const { key, record } = created.result as {
      key: string
      record: { id: string }
    }
    expect(key.startsWith('tscms_')).toBe(true)

    const listed = await call('listApiKeys', {}, { role: 'admin' })
    expect(JSON.stringify(listed.result)).not.toContain(key)

    const bearer = { authorization: `Bearer ${key}` }
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'post' },
          { headers: bearer },
        )
      ).status,
    ).toBe(200)
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'page' },
          { headers: bearer },
        )
      ).status,
    ).toBe(403)

    expect(
      (await call('revokeApiKey', { id: record.id }, { role: 'admin' })).status,
    ).toBe(200)
    expect(
      (
        await call(
          'listDocumentSummaries',
          { collection: 'post' },
          { headers: bearer },
        )
      ).status,
    ).toBe(401)
  })
})

describe('MCP', () => {
  async function mcp(key: string, method: string, params: unknown) {
    const res = await handler(
      req('/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    )
    return { status: res.status, text: await res.text() }
  }

  it('rejects keys whose role lacks agent.use', async () => {
    setupCms(twoCollections)
    const created = await call(
      'createApiKey',
      { name: 'v', role: 'viewer' },
      { role: 'admin' },
    )
    const { key } = created.result as { key: string }
    expect((await mcp(key, 'tools/list', {})).status).toBe(403)
  })

  it('tools run under the API key role and scope', async () => {
    setupCms({
      ...twoCollections,
      roles: { 'agent-reader': ['content.read', 'agent.use'] },
    })
    await seed()
    const created = await call(
      'createApiKey',
      { name: 'reader', role: 'agent-reader', collections: ['post'] },
      { role: 'admin' },
    )
    const { key } = created.result as { key: string }

    const list = await mcp(key, 'tools/call', {
      name: 'list_collections',
      arguments: {},
    })
    expect(list.status).toBe(200)
    expect(list.text).toContain('post')
    expect(list.text).not.toContain('"page"')

    const write = await mcp(key, 'tools/call', {
      name: 'create_document',
      arguments: { collection: 'post', id: 'x', doc: { title: 'X' } },
    })
    expect(write.text).toMatch(/content\.write|Forbidden/)
    expect(await readDocument('post', 'x')).toBeNull()
  })

  it('proposing a delete or unpublish needs delete / publish rights', async () => {
    setupCms(twoCollections)
    await seed()
    const keyFor = async (role: string) =>
      (
        (await call('createApiKey', { name: role, role }, { role: 'admin' }))
          .result as { key: string }
      ).key
    const author = await keyFor('author')
    const editor = await keyFor('editor')
    const tool = (key: string, name: string) =>
      mcp(key, 'tools/call', {
        name,
        arguments: { collection: 'post', id: 'hello' },
      })

    const update = await mcp(author, 'tools/call', {
      name: 'update_document',
      arguments: { collection: 'post', id: 'hello', doc: { title: 'T' } },
    })
    expect(update.text).toContain('Staged')
    expect((await tool(author, 'delete_document')).text).toMatch(
      /content\.delete|Forbidden/,
    )
    expect((await tool(author, 'unpublish_document')).text).toMatch(
      /content\.publish|Forbidden/,
    )
    expect((await tool(editor, 'delete_document')).text).toContain(
      'Deletion staged',
    )
    expect((await tool(editor, 'unpublish_document')).text).toContain(
      'Unpublish staged',
    )
  })
})
