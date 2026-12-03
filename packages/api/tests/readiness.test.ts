import { afterEach, describe, expect, it } from 'vitest'
import { cmsMcp } from '../src/mcp'
import { defineCms, getCmsConfig, runWithCmsConfig } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import {
  closeStore,
  commitDocument,
  stageWrite,
  saveMedia,
  systemContext,
  listRevisionsAs,
  getAs,
} from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { invokeAnyOp } from '../src/ops'
import { cleanup, moveLiveUnder, req, setupCms, PNG } from './helpers'

afterEach(cleanup)

const owned: CmsConfig['collections'][number] = {
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'owner', label: 'Owner', type: 'text' },
  ],
  access: {
    read: ({ doc, session }) => doc?.owner === session.user?.id,
    update: ({ doc, session }) => doc?.owner === session.user?.id,
    delete: ({ doc, session }) => doc?.owner === session.user?.id,
    publish: ({ doc, session }) => doc?.owner === session.user?.id,
  },
}

describe('1.0 request invariants', () => {
  it('enforces ownership on documents, lists, agent tools and review decisions', async () => {
    setupCms({ collections: [owned] })
    await commitDocument('post', 'mine', { title: 'Mine', owner: 'u-editor' })
    await commitDocument('post', 'other', {
      title: 'Other',
      owner: 'someone-else',
    })
    const context = { request: req('/', { role: 'editor' }) }
    for (const name of [
      'getDocument',
      'getDocEditorMeta',
      'deleteDoc',
      'restoreDocRevision',
      'read_document',
      'save_document',
      'delete_document',
    ]) {
      await expect(
        invokeAnyOp(
          name,
          {
            collection: 'post',
            id: 'other',
            revisionId: 'missing',
            doc: { owner: 'u-editor' },
          },
          context,
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    const summaries = await invokeAnyOp(
      'listDocumentSummaries',
      { collection: 'post', limit: 1 },
      context,
    )
    expect(summaries).toMatchObject({ total: 1, items: [{ id: 'mine' }] })
    expect(
      await invokeAnyOp(
        'getDocument',
        { collection: 'post', id: 'missing' },
        context,
      ),
    ).toMatchObject({ doc: null })
    expect(
      await invokeAnyOp(
        'search_documents',
        { collection: 'post', limit: 1 },
        context,
      ),
    ).toMatchObject({ total: 1, items: [{ id: 'mine' }] })
    const pending = await stageWrite({
      collection: 'post',
      docId: 'other',
      type: 'update',
      doc: { title: 'Review', owner: 'someone-else' },
      actor: 'agent',
    })
    await expect(
      invokeAnyOp('approveChange', { id: pending.id }, context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      invokeAnyOp('rejectChange', { id: pending.id }, context),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await invokeAnyOp('reviewSnapshot', {}, context)).toMatchObject({
      pending: [],
    })
    expect(
      await invokeAnyOp(
        'bulkDocuments',
        { collection: 'post', ids: ['other'], action: 'publish' },
        context,
      ),
    ).toMatchObject({ ok: false, results: [{ error: { code: 'FORBIDDEN' } }] })
  })

  it('does not leak hidden titles, search matches, totals or cursors', async () => {
    setupCms({
      collections: [
        {
          ...owned,
          access: undefined,
          fields: [
            {
              name: 'title',
              label: 'Title',
              type: 'text',
              access: { read: ['admin'] },
            },
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              access: { read: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Hidden title',
      secret: 'canary',
    })
    await commitDocument('post', 'two', {
      title: 'Another hidden title',
      secret: 'canary',
    })
    const context = { request: req('/', { role: 'viewer' }) }
    expect(
      await invokeAnyOp(
        'listDocumentSummaries',
        { collection: 'post' },
        context,
      ),
    ).toMatchObject({ items: [{ title: 'one' }, { title: 'two' }] })
    expect(
      await invokeAnyOp(
        'listDocumentSummaries',
        { collection: 'post', search: 'canary', limit: 1 },
        context,
      ),
    ).toEqual({ items: [], total: 0 })
    expect(
      await invokeAnyOp(
        'search_documents',
        { collection: 'post', query: 'canary', limit: 1 },
        context,
      ),
    ).toEqual({ items: [], total: 0 })
  })

  it('does not echo an unreadable stored value through uniqueness validation', async () => {
    const storage = createPgliteStorage()
    setupCms({
      storage: { ...storage, ensureUniqueIndexes: undefined },
      collections: [
        {
          ...owned,
          access: undefined,
          fields: [
            ...owned.fields,
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              unique: true,
              access: { read: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Original',
      secret: 'private-canary',
    })
    await storage.putDocument(
      {
        collection: 'post',
        id: 'duplicate',
        doc: { title: 'Duplicate', secret: 'private-canary' },
        updatedAt: new Date().toISOString(),
      },
      {
        title: 'Duplicate',
        published: false,
        locale: 'en',
        slug: null,
        publishAt: null,
        unpublishAt: null,
        deletedAt: null,
      },
    )
    const response = await createCmsApiHandler({ mcp: cmsMcp })(
      req('/api/cms/v1/ops/save', {
        method: 'POST',
        role: 'author',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          collection: 'post',
          id: 'one',
          doc: { title: 'Changed' },
        }),
      }),
    )
    expect(response.status).toBe(422)
    expect(await response.text()).not.toContain('private-canary')
  })

  it('evaluates column field predicates against the complete document', async () => {
    setupCms({
      collections: [
        {
          ...owned,
          fields: [
            ...owned.fields,
            {
              name: 'note',
              label: 'Note',
              type: 'text',
              access: {
                read: ({ doc, session }) => doc?.owner === session.user?.id,
              },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'mine', {
      title: 'Mine',
      owner: 'u-editor',
      note: 'Readable',
    })
    expect(
      await invokeAnyOp(
        'listDocumentSummaries',
        { collection: 'post', columns: ['note'] },
        { request: req('/', { role: 'editor' }) },
      ),
    ).toMatchObject({ items: [{ values: { note: 'Readable' } }] })
  })

  it('hides private relationship edges from metadata and deletion error details', async () => {
    setupCms({
      collections: [
        {
          name: 'person',
          label: 'People',
          titleField: 'title',
          fields: [{ name: 'title', label: 'Title', type: 'text' }],
        },
        {
          ...owned,
          access: undefined,
          fields: [
            ...owned.fields,
            {
              name: 'reviewer',
              label: 'Reviewer',
              type: 'relation',
              collection: 'person',
              access: { read: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('person', 'bob', { title: 'Bob' })
    await commitDocument('post', 'private-source', {
      title: 'Public title',
      reviewer: 'bob',
    })
    const context = { request: req('/', { role: 'editor' }) }
    expect(
      await invokeAnyOp(
        'getDocEditorMeta',
        { collection: 'person', id: 'bob' },
        context,
      ),
    ).toMatchObject({ references: [] })
    await expect(
      invokeAnyOp('deleteDoc', { collection: 'person', id: 'bob' }, context),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { references: [] } })
    expect(
      await invokeAnyOp(
        'getDocEditorMeta',
        { collection: 'person', id: 'bob' },
        { request: req('/', { role: 'admin' }) },
      ),
    ).toMatchObject({
      references: [{ id: 'private-source', field: 'reviewer' }],
    })
  })

  it('hides private media usage from both usage queries and deletion conflicts', async () => {
    setupCms({
      collections: [
        {
          ...owned,
          access: undefined,
          fields: [
            ...owned.fields,
            {
              name: 'image',
              label: 'Image',
              type: 'image',
              access: { read: ['admin'] },
            },
          ],
        },
      ],
    })
    const media = await saveMedia(PNG, { filename: 'private.png' })
    await commitDocument('post', 'private-source', {
      title: 'Public title',
      image: media.url,
    })
    const context = { request: req('/', { role: 'editor' }) }
    expect(
      await invokeAnyOp('getMediaUsage', { urlOrId: media.id }, context),
    ).toEqual([])
    await expect(
      invokeAnyOp('deleteUploadedMedia', { urlOrId: media.id }, context),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { usage: [] } })
    expect(
      await invokeAnyOp(
        'getMediaUsage',
        { urlOrId: media.id },
        { request: req('/', { role: 'admin' }) },
      ),
    ).toEqual([{ collection: 'post', id: 'private-source' }])
  })

  it('refuses query probes on fields with document-dependent read rules', async () => {
    setupCms({
      collections: [
        {
          ...owned,
          access: undefined,
          fields: [
            ...owned.fields,
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              access: { read: ({ doc }) => !doc || doc.owner === 'public' },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'hidden', {
      title: 'Public title',
      owner: 'private',
      secret: 'canary',
      published: true,
    })
    const context = { request: req('/', { role: 'viewer' }) }
    await expect(
      invokeAnyOp(
        'list',
        { collection: 'post', where: { secret: 'canary' }, populate: false },
        context,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      invokeAnyOp(
        'listDocumentSummaries',
        { collection: 'post', sort: { field: 'secret' } },
        context,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('paginates readable pending creates together with committed documents', async () => {
    setupCms({ collections: [owned] })
    await commitDocument('post', 'live', { title: 'Live', owner: 'u-editor' })
    for (const id of ['pending-one', 'pending-two'])
      await stageWrite({
        collection: 'post',
        docId: id,
        type: 'create',
        doc: { title: id, owner: 'u-editor' },
        actor: 'agent',
      })
    await stageWrite({
      collection: 'post',
      docId: 'hidden',
      type: 'create',
      doc: { title: 'Hidden', owner: 'other' },
      actor: 'agent',
    })
    const context = { request: req('/', { role: 'editor' }) }
    const ids: Array<string> = []
    for (let offset = 0; offset < 3; offset++) {
      const page = (await invokeAnyOp(
        'listDocumentSummaries',
        { collection: 'post', limit: 1, offset },
        context,
      )) as { total: number; items: Array<{ id: string }> }
      expect(page.total).toBe(3)
      expect(page.items).toHaveLength(1)
      ids.push(page.items[0]!.id)
    }
    expect(new Set(ids)).toEqual(
      new Set(['pending-one', 'pending-two', 'live']),
    )
  })

  it('preserves omitted fields and existing drafts on partial saves', async () => {
    setupCms({ collections: [{ ...owned, access: undefined }] })
    await commitDocument('post', 'one', {
      title: 'Original',
      owner: 'Keep me',
      published: true,
    })
    const context = { request: req('/', { role: 'editor' }) }
    await invokeAnyOp(
      'save',
      { collection: 'post', id: 'one', doc: { owner: 'Draft owner' } },
      context,
    )
    await invokeAnyOp(
      'save',
      {
        collection: 'post',
        id: 'one',
        doc: { title: 'Partial' },
        publish: true,
      },
      context,
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'one',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Partial',
      owner: 'Draft owner',
      published: true,
    })
  })

  it('preserves fields the reviewer cannot write when forcing a stale proposal', async () => {
    setupCms({
      collections: [
        {
          ...owned,
          access: undefined,
          fields: [
            ...owned.fields,
            {
              name: 'secret',
              label: 'Secret',
              type: 'text',
              access: { read: ['admin'], write: ['admin'] },
            },
          ],
        },
      ],
    })
    await commitDocument('post', 'one', {
      title: 'Original',
      secret: 'first',
      published: true,
    })
    const staged = (await invokeAnyOp(
      'save',
      { collection: 'post', id: 'one', doc: { title: 'Author proposal' } },
      { request: req('/', { role: 'author' }) },
    )) as { state: { changeSet: { id: string } } }
    await moveLiveUnder('post', 'one', {
      title: 'Admin edit',
      secret: 'second',
    })
    await invokeAnyOp(
      'approveChange',
      { id: staged.state.changeSet.id, force: true, publish: true },
      { request: req('/', { role: 'editor' }) },
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'one',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Author proposal',
      secret: 'second',
    })
  })

  it('restores a deleted owned document using the revision as authorization context', async () => {
    setupCms({ collections: [owned] })
    await commitDocument('post', 'mine', { title: 'Mine', owner: 'u-editor' })
    const context = { request: req('/', { role: 'editor' }) }
    const history = (await invokeAnyOp(
      'getDocEditorMeta',
      { collection: 'post', id: 'mine' },
      context,
    )) as { revisions: Array<{ id: string }> }
    await invokeAnyOp('deleteDoc', { collection: 'post', id: 'mine' }, context)
    await invokeAnyOp(
      'restoreDocRevision',
      { collection: 'post', id: 'mine', revisionId: history.revisions[0]!.id },
      context,
    )
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'mine',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Mine',
      owner: 'u-editor',
    })
  })

  it('does not restore another owner’s unreadable revision into a currently owned document', async () => {
    setupCms({ collections: [owned] })
    await commitDocument('post', 'one', {
      title: 'Other owner private',
      owner: 'other',
    })
    const older = (
      await listRevisionsAs(systemContext('test'), 'post', 'one')
    )[0]!
    await commitDocument('post', 'one', {
      title: 'Now mine',
      owner: 'u-editor',
    })
    await expect(
      invokeAnyOp(
        'restoreDocRevision',
        { collection: 'post', id: 'one', revisionId: older.id },
        { request: req('/', { role: 'editor' }) },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'one',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Now mine')
  })

  it('rejects non-ASCII JSON over the byte limit', async () => {
    setupCms({ security: { maxJsonBytes: 100 } })
    const body = JSON.stringify({
      collection: 'post',
      id: 'one',
      doc: { title: '🎉'.repeat(20) },
    })
    expect(body.length).toBeLessThan(100)
    const response = await createCmsApiHandler({ mcp: cmsMcp })(
      req('/api/cms/v1/ops/save', {
        method: 'POST',
        role: 'editor',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    )
    expect(response.status).toBe(413)
  })

  it('applies the JSON byte limit to authenticated MCP requests', async () => {
    setupCms({ security: { maxJsonBytes: 100 } })
    const response = await createCmsApiHandler({ mcp: cmsMcp })(
      req('/api/mcp', {
        method: 'POST',
        role: 'editor',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(101),
      }),
    )
    expect(response.status).toBe(413)
  })

  it('cancels oversized JSON before reading the entire stream', async () => {
    setupCms({ security: { maxJsonBytes: 100 } })
    let chunks = 0
    let cancelled = false
    const body = new ReadableStream({
      pull(controller) {
        chunks++
        controller.enqueue(new Uint8Array(100))
      },
      cancel() {
        cancelled = true
      },
    })
    const request = new Request('http://localhost/api/cms/v1/ops/save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      duplex: 'half',
    } as RequestInit)
    expect((await createCmsApiHandler({ mcp: cmsMcp })(request)).status).toBe(
      413,
    )
    expect(chunks).toBeLessThan(10)
    expect(cancelled).toBe(true)
  })

  it('isolates event streams from another configuration with identical collection names', async () => {
    setupCms()
    const configA = getCmsConfig()
    const stream = await createCmsApiHandler({ config: configA })(
      req('/api/cms/v1/events', { role: 'editor' }),
    )
    const reader = stream.body!.getReader()
    await reader.read()
    const configB = defineCms({
      ...configA,
      collections: Object.values(configA.collections),
      storage: createPgliteStorage(),
    })
    try {
      await runWithCmsConfig(configB, () =>
        commitDocument('post', 'private-b', { title: 'Private B' }),
      )
      await runWithCmsConfig(configA, () =>
        commitDocument('post', 'visible-a', { title: 'Visible A' }),
      )
      const frame = new TextDecoder().decode((await reader.read()).value)
      expect(frame).toContain('visible-a')
      expect(frame).not.toContain('private-b')
    } finally {
      await reader.cancel()
      await runWithCmsConfig(configB, closeStore)
      defineCms({
        ...configA,
        collections: Object.values(configA.collections),
      })
    }
  })
})
