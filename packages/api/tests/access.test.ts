import { readFileSync } from 'node:fs'
import { cmsMcp } from '../src/mcp'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PERMISSIONS } from '@tanstack/cms-core'
import { commitDocument, systemContext, getAs } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { ops } from '../src/ops'
import { cleanup, cookieAuth, req, setupCms } from './helpers'
import type { CmsConfig } from '@tanstack/cms-core'

afterEach(cleanup)

const handler = createCmsApiHandler({ mcp: cmsMcp })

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
          access: { read: ['editor', 'admin'], write: ['admin'] },
        },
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
        await call('save', {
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
    const published = await call('list', {
      collection: 'post',
      populate: false,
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
      'save',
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
      'save',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'By author', published: true },
      },
      { role: 'author' },
    )
    expect(authored.status).toBe(200)
    expect(
      (authored.result as { state: { changeSet: { source: string } | null } })
        .state.changeSet?.source,
    ).toBe('review')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'hello',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Hello')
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
      'save',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'By editor', published: true },
        publish: true,
      },
      { role: 'editor' },
    )
    expect(
      (edited.result as { state: { changeSet: unknown } }).state.changeSet,
    ).toBeNull()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'hello',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('By editor')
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
      'save',
      {
        collection: 'post',
        id: 'hello',
        doc: { title: 'Edited', published: true, internalNotes: 'overwritten' },
        publish: true,
      },
      { role: 'editor' },
    )
    const stored =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'hello',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(stored?.title).toBe('Edited')
    expect(stored?.internalNotes).toBe('secret')

    const pub = await call('getPublicDocument', { slugOrId: 'hello' })
    expect(JSON.stringify(pub.result)).not.toContain('secret')
    const list = await call('list', { collection: 'post', populate: false })
    expect(JSON.stringify(list.result)).not.toContain('secret')
  })

  it('redacts write, review, and revision restore responses and enforces write rules on restore', async () => {
    setupCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            {
              name: 'adminOnly',
              label: 'Admin Only',
              type: 'text',
              access: { read: ['admin'], write: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'p1', {
      title: 'V1',
      adminOnly: 'secret-v1',
      published: true,
    })

    // Author staged save redacts adminOnly from response
    const stagedSave = await call(
      'save',
      {
        collection: 'post',
        id: 'p1',
        doc: { title: 'Author Draft', published: true },
      },
      { role: 'author' },
    )
    expect(stagedSave.status).toBe(200)
    expect(JSON.stringify(stagedSave.result)).not.toContain('secret-v1')
    const pendingId = (
      stagedSave.result as { state: { changeSet: { id: string } } }
    ).state.changeSet.id

    // Editor approving the change gets redacted before/after
    const approved = await call(
      'approveChange',
      { id: pendingId, publish: true },
      { role: 'editor' },
    )
    expect(approved.status).toBe(200)
    expect(JSON.stringify(approved.result)).not.toContain('secret-v1')

    // Admin updates adminOnly to secret-v2
    await commitDocument('post', 'p1', {
      title: 'V2',
      adminOnly: 'secret-v2',
      published: true,
    })
    const meta = (
      await call(
        'getDocEditorMeta',
        { collection: 'post', id: 'p1' },
        { role: 'editor' },
      )
    ).result as { revisions: Array<{ id: string; revision: number }> }
    const rev1 = meta.revisions.find((r) => r.revision === 1)!

    // Editor restoring revision 1 cannot overwrite adminOnly ('secret-v2' stays) and response is redacted
    const restored = await call(
      'restoreDocRevision',
      { collection: 'post', id: 'p1', revisionId: rev1.id },
      { role: 'editor' },
    )
    expect(restored.status).toBe(200)
    expect(JSON.stringify(restored.result)).not.toContain('secret-v')
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'p1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.adminOnly,
    ).toBe('secret-v2')
  })

  it('filters inbound references in getDocEditorMeta, media usage in getMediaUsage, and blocks sorting on hidden fields in listDocumentSummaries', async () => {
    setupCms({
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'hero', label: 'Hero', type: 'image' },
            {
              name: 'secretRank',
              label: 'Secret Rank',
              type: 'number',
              access: { read: ['admin'] },
            },
          ],
        },
        {
          name: 'secretPage',
          label: 'Secret Pages',
          titleField: 'title',
          access: { read: ['admin'], write: ['admin'] },
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'hero', label: 'Hero', type: 'image' },
            {
              name: 'featuredPost',
              label: 'Featured Post',
              type: 'relation',
              collection: 'post',
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'p1', {
      title: 'Public Post',
      hero: '/api/media/shared.png',
      secretRank: 10,
      published: true,
    })
    await commitDocument('secretPage', 'sp1', {
      title: 'Top Secret Page',
      hero: '/api/media/shared.png',
      featuredPost: 'p1',
      published: true,
    })

    const editorMeta = (
      await call(
        'getDocEditorMeta',
        { collection: 'post', id: 'p1' },
        { role: 'editor' },
      )
    ).result as { references: Array<{ collection: string; id: string }> }
    expect(editorMeta.references).toEqual([])

    const adminMeta = (
      await call(
        'getDocEditorMeta',
        { collection: 'post', id: 'p1' },
        { role: 'admin' },
      )
    ).result as { references: Array<{ collection: string; id: string }> }
    expect(adminMeta.references.map((r) => r.collection)).toEqual([
      'secretPage',
    ])

    const editorMediaUsage = (
      await call(
        'getMediaUsage',
        { urlOrId: '/api/media/shared.png' },
        { role: 'editor' },
      )
    ).result as Array<{ collection: string; id: string }>
    expect(editorMediaUsage.map((u) => u.collection)).toEqual(['post'])

    const adminMediaUsage = (
      await call(
        'getMediaUsage',
        { urlOrId: '/api/media/shared.png' },
        { role: 'admin' },
      )
    ).result as Array<{ collection: string; id: string }>
    expect(adminMediaUsage.map((u) => u.collection).sort()).toEqual([
      'post',
      'secretPage',
    ])

    const hiddenSort = await call(
      'listDocumentSummaries',
      { collection: 'post', sort: { field: 'secretRank', dir: 'desc' } },
      { role: 'editor' },
    )
    expect(hiddenSort.status).toBe(403)
    expect(hiddenSort.code).toBe('FORBIDDEN')
  })

  it('rejects a duplicate create when a pending create exists and preserves pending draft fields in savePageBlocks', async () => {
    setupCms({
      blockTypes: [
        {
          type: 'hero',
          label: 'Hero',
          fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
        },
      ],
      collections: [
        {
          name: 'page',
          label: 'Pages',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'blocks', label: 'Blocks', type: 'blocks' },
          ],
        },
      ],
    })

    // Author creates a staged new document
    const firstCreate = await call(
      'save',
      {
        collection: 'page',
        id: 'new-page',
        create: true,
        doc: { title: 'Staged Page' },
      },
      { role: 'author' },
    )
    expect(firstCreate.status).toBe(200)

    // A second create with the same id fails with CONFLICT even before approval
    const duplicateCreate = await call(
      'save',
      {
        collection: 'page',
        id: 'new-page',
        create: true,
        doc: { title: 'Collide' },
      },
      { role: 'editor' },
    )
    expect(duplicateCreate.status).toBe(409)
    expect(duplicateCreate.code).toBe('CONFLICT')

    // savePageBlocks reads pending draft so draft title edits are not lost
    await commitDocument('page', 'home', {
      title: 'Live Title',
      blocks: [],
      published: true,
    })
    await call(
      'save',
      {
        collection: 'page',
        id: 'home',
        doc: { title: 'Draft Title', blocks: [], published: true },
        publish: false,
      },
      { role: 'editor' },
    )
    const savedBlocks = await call(
      'savePageBlocks',
      {
        collection: 'page',
        id: 'home',
        blocks: [{ _key: 'b1', _type: 'hero', heading: 'Welcome' }],
      },
      { role: 'editor' },
    )
    expect(savedBlocks.status).toBe(200)
    const afterSave =
      (
        await getAs(systemContext('test'), {
          collection: 'page',
          id: 'home',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(afterSave?.title).toBe('Draft Title')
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

  it('accepts a framework Request proxy when bounding an MCP POST body', async () => {
    setupCms(twoCollections)
    const created = await call(
      'createApiKey',
      { name: 'proxy', role: 'editor' },
      { role: 'admin' },
    )
    const native = req('/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${(created.result as { key: string }).key}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_collections', arguments: {} },
      }),
    })
    const wrapped = new Proxy(native, {
      get(target, property) {
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const response = await handler(wrapped)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('post')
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
      name: 'save_document',
      arguments: {
        collection: 'post',
        id: 'x',
        create: true,
        doc: { title: 'X' },
      },
    })
    expect(write.text).toMatch(/content\.write|Forbidden|not found/)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'x',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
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
      name: 'save_document',
      arguments: { collection: 'post', id: 'hello', doc: { title: 'T' } },
    })
    expect(update.text).toMatch(/"source":\s*"agent"/)
    expect((await tool(author, 'delete_document')).text).toMatch(
      /content\.delete|Forbidden|not found/,
    )
    expect((await tool(author, 'unpublish_document')).text).toMatch(
      /content\.publish|Forbidden|not found/,
    )
    expect((await tool(editor, 'delete_document')).text).toContain(
      'Deletion staged',
    )
    expect((await tool(editor, 'unpublish_document')).text).toContain(
      'Unpublish staged',
    )
  })

  it('scopes tools/list by mcp.keys role and attributes writes to mcp:<agent> from the credential', async () => {
    setupCms({
      ...twoCollections,
      roles: { 'agent-reader': ['content.read', 'agent.use'] },
      mcp: {
        keys: [
          { key: 'read-key-123', role: 'agent-reader', label: 'reader' },
          { key: 'write-key-456', role: 'author', label: 'writer' },
        ],
      },
    })
    await seed()

    const listTools = await mcp('read-key-123', 'tools/list', {})
    expect(listTools.status).toBe(200)
    expect(listTools.text).toContain('list_documents')
    expect(listTools.text).not.toContain('save_document')

    // A self-asserted x-cms-agent header must NOT drive attribution (D3): the
    // agent is bound to the authenticated credential (the key's `label`).
    const staged = await handler(
      req('/api/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer write-key-456',
          'x-cms-agent': 'cursor-agent',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'save_document',
            arguments: {
              collection: 'post',
              id: 'hello',
              doc: { title: 'Updated by Cursor' },
            },
          },
        }),
      }),
    )
    expect(staged.status).toBe(200)
    expect(await staged.text()).toMatch(/"source":\s*"agent"/)
    const { listPending } = await import('@tanstack/cms-core/server')
    const pending = await listPending()
    expect(pending[0]?.actor).toBe('mcp:writer')
  })
})
