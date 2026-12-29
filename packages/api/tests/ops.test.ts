import { afterEach, describe, expect, it } from 'vitest'
import { commitDocument, systemContext, getAs } from '@tanstack/cms-core/server'
import { createCmsApiHandler } from '../src/http'
import { cleanup, req, setupCms } from './helpers'

afterEach(cleanup)

const handler = createCmsApiHandler()

async function call(name: string, input: unknown, role?: string) {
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

function setup() {
  setupCms({
    collections: [
      {
        name: 'post',
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
          {
            name: 'author',
            label: 'Author',
            type: 'relation',
            collection: 'author',
          },
          {
            name: 'secret',
            label: 'Secret',
            type: 'text',
            access: { read: ['admin'] },
          },
        ],
      },
      {
        name: 'author',
        label: 'Authors',
        titleField: 'name',
        fields: [{ name: 'name', label: 'Name', type: 'text' }],
      },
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
    blockTypes: [
      {
        type: 'hero',
        label: 'Hero',
        fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
      },
    ],
  })
}

async function seed() {
  setup()
  await commitDocument('author', 'ada', { name: 'Ada', published: true })
  await commitDocument('post', 'live', {
    title: 'Live',
    slug: 'live-post',
    author: 'ada',
    secret: 's3',
    published: true,
  })
  await commitDocument('post', 'draft', {
    title: 'Draft',
    slug: 'draft-post',
    secret: '',
    published: false,
  })
  await commitDocument('page', 'home', {
    title: 'Home',
    blocks: [{ _type: 'hero', heading: 'Hi' }],
    published: true,
  })
}

describe('reading', () => {
  it('lists summaries with columns, redacting protected fields', async () => {
    await seed()
    const admin = await call(
      'listDocumentSummaries',
      { collection: 'post', columns: ['title', 'secret'], status: 'all' },
      'admin',
    )
    expect(admin.status).toBe(200)
    expect(admin.result.total).toBe(2)
    const live = admin.result.items.find((i: { id: string }) => i.id === 'live')
    expect(live.values).toEqual({ title: 'Live', secret: 's3' })

    const editor = await call(
      'listDocumentSummaries',
      { collection: 'post', columns: ['secret'], status: 'published' },
      'editor',
    )
    expect(editor.result.items).toHaveLength(1)
    expect(editor.result.items[0].values.secret).toBeUndefined()
  })

  it('lists summaries with more than 20 scalar columns', async () => {
    const columns = Array.from(
      { length: 21 },
      (_, index) => `field${index + 1}`,
    )
    setupCms({
      collections: [
        {
          name: 'wide',
          label: 'Wide',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            ...columns.map((name) => ({
              name,
              label: name,
              type: 'text' as const,
            })),
          ],
        },
      ],
    })
    const values = Object.fromEntries(columns.map((name) => [name, name]))
    await commitDocument('wide', 'x', {
      title: 'Wide row',
      ...values,
      published: true,
    })

    const result = await call(
      'listDocumentSummaries',
      {
        collection: 'wide',
        columns,
      },
      'admin',
    )
    expect(result.status).toBe(200)
    expect(result.result.items[0].values).toEqual(values)

    const oversized = await call(
      'listDocumentSummaries',
      {
        collection: 'wide',
        columns: Array.from({ length: 101 }, (_, index) => `field${index + 1}`),
      },
      'admin',
    )
    expect(oversized.status).toBe(400)
  })

  it('reads one document for editing', async () => {
    await seed()
    const res = await call(
      'getDocument',
      { collection: 'post', id: 'live' },
      'viewer',
    )
    expect(res.status).toBe(200)
    expect(res.result.doc.title).toBe('Live')
    expect(res.result.doc.secret).toBeUndefined()
  })

  it('public reads only see published documents', async () => {
    await seed()
    const anon = await call('getPublicDocument', { slugOrId: 'live-post' })
    expect(anon.result.doc.title).toBe('Live')
    expect(
      await call('getPublicDocument', { slugOrId: 'draft-post' }),
    ).toMatchObject({
      status: 200,
      result: null,
    })
    const preview = await call(
      'getPublicDocument',
      { slugOrId: 'draft-post' },
      'viewer',
    )
    expect(preview.result.doc.title).toBe('Draft')

    const listed = await call('list', { collection: 'post', populate: false })
    expect(listed.result.items.map((i: { id: string }) => i.id)).toEqual([
      'live',
    ])
    const all = await call(
      'list',
      {
        collection: 'post',
        sort: { field: 'title', dir: 'asc' },
        populate: false,
      },
      'editor',
    )
    expect(all.result.items.map((i: { id: string }) => i.id)).toEqual([
      'draft',
      'live',
    ])
  })

  it('editor meta lists revisions and inbound references', async () => {
    await seed()
    const res = await call(
      'getDocEditorMeta',
      { collection: 'author', id: 'ada' },
      'editor',
    )
    expect(res.result.revisions).toHaveLength(1)
    expect(res.result.references).toEqual([
      expect.objectContaining({
        collection: 'post',
        id: 'live',
        field: 'author',
      }),
    ])
  })

  it('editor meta reports where the document stands, as save does', async () => {
    await seed()
    const editor = await call(
      'getDocEditorMeta',
      { collection: 'post', id: 'live' },
      'editor',
    )
    expect(editor.result.state).toEqual({
      label: 'Published',
      published: true,
      revision: 1,
      changeSet: null,
    })
    expect(
      editor.result.availableActions.map((a: { type: string }) => a.type),
    ).toEqual(['edit', 'draft'])

    await call(
      'save',
      { collection: 'post', id: 'live', doc: { title: 'Proposed' } },
      'author',
    )
    const author = await call(
      'getDocEditorMeta',
      { collection: 'post', id: 'live' },
      'author',
    )
    expect(author.result.state).toMatchObject({
      label: 'Pending Review',
      changeSet: { version: 1, source: 'review' },
    })
    expect(
      author.result.availableActions.map((a: { type: string }) => a.type),
    ).toEqual(['submit'])
    const reviewer = await call(
      'getDocEditorMeta',
      { collection: 'post', id: 'live' },
      'editor',
    )
    expect(
      reviewer.result.availableActions.map((a: { type: string }) => a.type),
    ).toContain('approve')
  })

  it('reports the current session', async () => {
    setup()
    const res = await call('getAuthSession', {}, 'editor')
    expect(res.result).toMatchObject({
      isAuthenticated: true,
      role: 'editor',
      ai: { text: false, image: false },
    })
  })
})

describe('writing', () => {
  it('creates documents with defaults and rejects duplicates', async () => {
    await seed()
    const created = await call(
      'save',
      {
        collection: 'post',
        id: 'new',
        create: true,
        doc: { title: 'New one' },
      },
      'editor',
    )
    expect(created.status).toBe(200)
    expect(created.result.doc).toMatchObject({
      title: 'New one',
      slug: 'new-one',
    })
    expect(
      (
        await call(
          'save',
          { collection: 'post', id: 'new', create: true, doc: {} },
          'editor',
        )
      ).code,
    ).toBe('CONFLICT')
    expect(
      (
        await call(
          'save',
          { collection: 'nope', id: 'x', create: true, doc: {} },
          'editor',
        )
      ).code,
    ).toBe('NOT_FOUND')
  })

  it('authors stage creates for review', async () => {
    await seed()
    const res = await call(
      'save',
      {
        collection: 'post',
        id: 'pitch',
        create: true,
        doc: { title: 'Pitch' },
      },
      'author',
    )
    expect(res.result).toMatchObject({
      state: { changeSet: { source: 'review' } },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('restores an earlier revision', async () => {
    await seed()
    await call(
      'save',
      {
        collection: 'post',
        id: 'draft',
        doc: { title: 'Draft v2', slug: 'draft-post', published: false },
      },
      'editor',
    )
    const meta = await call(
      'getDocEditorMeta',
      { collection: 'post', id: 'draft' },
      'editor',
    )
    const first = meta.result.revisions.at(-1)
    const restored = await call(
      'restoreDocRevision',
      { collection: 'post', id: 'draft', revisionId: first.id },
      'editor',
    )
    expect(restored.result.doc.title).toBe('Draft')
    expect(
      (
        await call(
          'restoreDocRevision',
          { collection: 'post', id: 'draft', revisionId: first.id },
          'author',
        )
      ).code,
    ).toBe('FORBIDDEN')
  })

  it('protects referenced documents from deletion unless forced', async () => {
    await seed()
    const blocked = await call(
      'deleteDoc',
      { collection: 'author', id: 'ada' },
      'admin',
    )
    expect(blocked.code).toBe('CONFLICT')
    const forced = await call(
      'deleteDoc',
      { collection: 'author', id: 'ada', force: true },
      'admin',
    )
    expect(forced.status).toBe(200)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'author',
          id: 'ada',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(
      (await call('deleteDoc', { collection: 'post', id: 'live' }, 'author'))
        .code,
    ).toBe('FORBIDDEN')
  })

  it('saves page blocks', async () => {
    await seed()
    const res = await call(
      'savePageBlocks',
      { id: 'home', blocks: [{ _type: 'hero', heading: 'Hello' }] },
      'editor',
    )
    expect(res.result).toEqual({ ok: true, staged: false })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'page',
            id: 'home',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.blocks,
    ).toEqual([{ _type: 'hero', heading: 'Hello' }])
    expect(
      (await call('savePageBlocks', { id: 'missing', blocks: [] }, 'editor'))
        .code,
    ).toBe('NOT_FOUND')
  })
})

describe('review queue', () => {
  it('lists, approves, and rejects staged changes', async () => {
    await seed()
    await call(
      'save',
      { collection: 'post', id: 'draft', doc: { title: 'Author edit' } },
      'author',
    )
    await call(
      'save',
      {
        collection: 'post',
        id: 'pitch',
        create: true,
        doc: { title: 'Pitch' },
      },
      'author',
    )
    const snapshot = await call('reviewSnapshot', {}, 'editor')
    expect(snapshot.result.pending).toHaveLength(2)
    const [edit, create] = [
      snapshot.result.pending.find(
        (p: { docId: string }) => p.docId === 'draft',
      ),
      snapshot.result.pending.find(
        (p: { docId: string }) => p.docId === 'pitch',
      ),
    ]
    expect((await call('approveChange', { id: edit.id }, 'author')).code).toBe(
      'FORBIDDEN',
    )
    expect(
      (await call('approveChange', { id: edit.id }, 'editor')).status,
    ).toBe(200)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'draft',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Author edit')
    expect(
      (await call('rejectChange', { id: create.id }, 'editor')).status,
    ).toBe(200)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'pitch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect((await call('rejectChange', { id: 'nope' }, 'editor')).code).toBe(
      'NOT_FOUND',
    )
    const after = await call('reviewSnapshot', {}, 'editor')
    expect(after.result.pending).toHaveLength(0)
    expect(after.result.audit.length).toBeGreaterThan(0)
  })
})

describe('API keys', () => {
  it('lists and revokes keys', async () => {
    setup()
    const created = await call(
      'createApiKey',
      { name: 'bot', role: 'editor', collections: ['post'] },
      'admin',
    )
    expect(created.result.key).toMatch(/\S{20,}/)
    const listed = await call('listApiKeys', {}, 'admin')
    expect(listed.result).toEqual([
      expect.objectContaining({ id: created.result.record.id, name: 'bot' }),
    ])
    expect(JSON.stringify(listed.result)).not.toContain(created.result.key)
    expect(
      (await call('revokeApiKey', { id: created.result.record.id }, 'admin'))
        .result,
    ).toEqual({ ok: true })
    expect((await call('listApiKeys', {}, 'editor')).code).toBe('FORBIDDEN')
  })
})

describe('user role mappings', () => {
  it('admins map users to roles; non-admins are forbidden', async () => {
    setup()
    const created = await call(
      'setUserRole',
      { email: 'jane@example.com', role: 'editor', collections: ['post'] },
      'admin',
    )
    expect(created.status).toBe(200)
    expect(created.result).toMatchObject({
      email: 'jane@example.com',
      role: 'editor',
      collections: ['post'],
    })
    const listed = await call('listUserRoleMappings', {}, 'admin')
    expect(listed.result).toHaveLength(1)

    // settings.manage gating: an editor cannot see or change mappings.
    expect((await call('listUserRoleMappings', {}, 'editor')).code).toBe(
      'FORBIDDEN',
    )
    expect(
      (await call('setUserRole', { userId: 'u2', role: 'viewer' }, 'editor'))
        .code,
    ).toBe('FORBIDDEN')

    const removed = await call(
      'removeUserRole',
      { id: created.result.id },
      'admin',
    )
    expect(removed.result).toEqual({ ok: true })
    expect(
      (await call('listUserRoleMappings', {}, 'admin')).result,
    ).toHaveLength(0)
  })

  it('rejects unknown roles and mappings with no identifier', async () => {
    setup()
    expect(
      (await call('setUserRole', { userId: 'u1', role: 'wizard' }, 'admin'))
        .code,
    ).toBe('VALIDATION_FAILED')
    // Neither userId nor email -> schema refinement rejects as BAD_REQUEST.
    expect((await call('setUserRole', { role: 'editor' }, 'admin')).code).toBe(
      'BAD_REQUEST',
    )
  })
})

describe('activity log', () => {
  it('records API-key create and revoke, with no secrets', async () => {
    setup()
    const created = await call(
      'createApiKey',
      { name: 'bot', role: 'editor' },
      'admin',
    )
    await call('revokeApiKey', { id: created.result.record.id }, 'admin')

    const log = await call('listActivityLog', {}, 'admin')
    const actions = log.result.entries.map((e: { action?: string }) => e.action)
    expect(actions).toContain('apikey.create')
    expect(actions).toContain('apikey.revoke')

    const createEntry = log.result.entries.find(
      (e: { action?: string }) => e.action === 'apikey.create',
    )
    expect(createEntry.target).toContain('bot')
    expect(createEntry.actor).toBeTruthy()
    expect(createEntry.at).toBeTruthy()
    // The plaintext key and its hash are never recorded.
    expect(JSON.stringify(log.result)).not.toContain(created.result.key)
  })

  it('is gated to settings.manage', async () => {
    setup()
    expect((await call('listActivityLog', {}, 'editor')).code).toBe('FORBIDDEN')
    expect((await call('listActivityLog', {}, 'admin')).status).toBe(200)
  })

  it('keeps review-decision entries readable (back-compat)', async () => {
    await seed()
    // Stage a change as an author, then reject it to write a review-decision
    // audit entry alongside the admin-action entries.
    const staged = await call(
      'save',
      { collection: 'post', id: 'draft', doc: { title: 'Edited' } },
      'author',
    )
    await call(
      'rejectChange',
      { id: staged.result.state.changeSet.id },
      'admin',
    )
    const log = await call('listActivityLog', {}, 'admin')
    const review = log.result.entries.find(
      (e: { collection?: string; decision?: string }) =>
        e.collection === 'post' && e.decision === 'rejected',
    )
    expect(review).toBeTruthy()
    expect(review.docId).toBe('draft')
    expect(review.type).toBe('update')
    // Document entries name the document state strategy action.
    expect(review.action).toBe('reject')
  })
})
