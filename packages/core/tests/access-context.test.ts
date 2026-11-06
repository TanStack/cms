import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PERMISSIONS,
  UNAUTHENTICATED_SESSION,
  createCms,
  defineCollection,
  normalizeSession,
} from '../src/index'
import {
  CMS_ACCESS_KEY,
  closeStore,
  cmsTools,
  commitDocument,
  createPreviewToken,
  queryDocuments,
  readDocument,
  runOp,
  stageWrite,
} from '../src/server'
import {
  accessContext,
  assertReadable,
  canReadCollection,
  canReadDocument,
  previewContext,
  previewTokenContext,
  publicContext,
  redactFor,
  isAccessContext,
  parseReadMode,
  storageVisibility,
  systemContext,
  narrowMode,
  withMode,
} from '../src/server/access-context'
import { cmsAs } from '../src/server/cms-as'
import type { Cms, CmsConfig, ListResult } from '../src/index'
import type { CmsReads } from '../src/server/cms-as'

const dirs: Array<string> = []

afterEach(async () => {
  await closeStore()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const as = (role: string, extra: Record<string, unknown> = {}) =>
  normalizeSession({
    isAuthenticated: true,
    isAdmin: role === 'admin',
    user: { id: `u-${role}`, name: role, role },
    ...extra,
  })

const post = defineCollection({
  name: 'post',
  label: 'Posts',
  titleField: 'title',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
    {
      name: 'secret',
      label: 'Secret',
      type: 'text',
      access: { read: ['admin'] },
    },
    { name: 'author', label: 'Author', type: 'relation', collection: 'memo' },
  ],
})

const memo = defineCollection({
  name: 'memo',
  label: 'Memos',
  titleField: 'title',
  access: { read: ['editor', 'admin'] },
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'slug', label: 'Slug', type: 'slug' },
  ],
})

function config(marker: string): CmsConfig {
  const dataDir = mkdtempSync(join(tmpdir(), `tanstack-cms-ctx-${marker}-`))
  dirs.push(dataDir)
  return { dataDir, collections: [post, memo], blockTypes: [] }
}

async function seeded(): Promise<Cms> {
  const cms = createCms(config('main'))
  await cms.run(async () => {
    await commitDocument('memo', 'm-live', {
      title: 'Published memo',
      slug: 'm-live',
      published: true,
    })
    await commitDocument('memo', 'm-draft', { title: 'Draft memo' })
    await commitDocument('post', 'live', {
      title: 'Live post',
      slug: 'live',
      secret: 's1',
      author: 'm-live',
      published: true,
    })
    await commitDocument('post', 'draft', {
      title: 'Draft post',
      slug: 'draft',
      secret: 's2',
    })
    await stageWrite({
      collection: 'post',
      docId: 'live',
      type: 'update',
      doc: { title: 'Staged title', slug: 'live', published: true },
      actor: 'ada',
    })
  })
  return cms
}

const ids = async (db: CmsReads, collection: string) =>
  (await db.list({ collection, populate: false })).items.map((i) => i.id).sort()

describe('builders', () => {
  it('publicContext is an anonymous live read', () => {
    const ctx = publicContext()
    expect(ctx.actor).toEqual({ kind: 'public' })
    expect(ctx.mode).toBe('live')
    expect(ctx.permissions).toEqual([])
    expect(ctx.session).toBe(UNAUTHENTICATED_SESSION)
    expect(ctx.publicRead).toBe(true)
    expect(Object.isFrozen(ctx)).toBe(true)
  })

  it('accessContext derives the actor and permissions from the session', () => {
    const ctx = accessContext({ session: as('author', { agent: 'writer' }) })
    expect(ctx.actor).toEqual({
      kind: 'agent',
      agent: 'writer',
      id: 'u-author',
      role: 'author',
    })
    expect(accessContext({ session: as('author') }).actor).toEqual({
      kind: 'user',
      id: 'u-author',
      role: 'author',
    })
    expect(
      accessContext({ session: as('author'), agent: 'content-agent' }).actor,
    ).toMatchObject({ kind: 'agent', agent: 'content-agent' })
    expect(ctx.permissions).toContain('content.write')
    expect(ctx.mode).toBe('live')
    expect(ctx.publicRead).toBe(false)
    expect(
      accessContext({ session: UNAUTHENTICATED_SESSION, mode: 'edit' }).actor,
    ).toEqual({ kind: 'public' })
    expect(() =>
      accessContext({ session: as('viewer'), mode: 'draft' as never }),
    ).toThrow(/Unknown read mode/)
  })

  it('systemContext requires a reason and defaults to edit mode', () => {
    expect(() => systemContext('')).toThrow(/non-empty reason/)
    expect(() => systemContext('   ')).toThrow(/non-empty reason/)
    expect(() => systemContext(undefined as never)).toThrow(/non-empty reason/)
    const ctx = systemContext(' nightly reindex ')
    expect(ctx.actor).toEqual({ kind: 'system', reason: 'nightly reindex' })
    expect(ctx.mode).toBe('edit')
    expect(ctx.session).toBeUndefined()
    expect(ctx.permissions).toEqual([...PERMISSIONS])
    expect(systemContext('sitemap', { mode: 'live' }).mode).toBe('live')
    expect(systemContext('nightly', { actor: 'scheduler' }).actor).toEqual({
      kind: 'scheduler',
      reason: 'nightly',
    })
    expect(systemContext('wp import', { actor: 'import' }).actor.kind).toBe(
      'import',
    )
    expect(() => systemContext('x', { actor: 'root' as never })).toThrow(
      /Unknown trusted actor/,
    )
  })

  it('withMode switches the mode and keeps the actor; only built contexts pass', () => {
    const ctx = accessContext({ session: as('viewer') })
    const edit = withMode(ctx, 'edit')
    expect(edit.mode).toBe('edit')
    expect(edit.actor).toEqual(ctx.actor)
    expect(withMode(ctx, 'live')).toBe(ctx)
    expect(isAccessContext(edit)).toBe(true)
    expect(isAccessContext({ ...edit })).toBe(false)
    expect(isAccessContext(null)).toBe(false)
    expect(parseReadMode(null)).toBeUndefined()
    expect(parseReadMode('preview')).toBe('preview')
    expect(() => parseReadMode('everything')).toThrow(/Unknown read mode/)
  })

  it('assertReadable throws like assertCollectionAccess', async () => {
    await createCms(config('assert')).run(() => {
      expect(() =>
        assertReadable(
          accessContext({ session: UNAUTHENTICATED_SESSION }),
          'memo',
        ),
      ).toThrow(/Unauthorized/)
      expect(() =>
        assertReadable(accessContext({ session: as('author') }), 'memo'),
      ).toThrow(/Forbidden: cannot read memo/)
      expect(() =>
        assertReadable(accessContext({ session: as('editor') }), 'memo'),
      ).not.toThrow()
      expect(() => assertReadable(systemContext('x'), 'memo')).not.toThrow()
    })
  })

  it('previewContext is scoped to the token document', () => {
    const ctx = previewContext({
      id: 't1',
      collection: 'post',
      docId: 'draft',
      expiresAt: new Date(Date.now() + 1000).toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: 'ada',
    })
    expect(ctx.actor).toEqual({ kind: 'preview', tokenId: 't1' })
    expect(ctx.mode).toBe('preview')
    expect(ctx.scope).toEqual({ collection: 'post', docId: 'draft' })
    expect(canReadCollection(ctx, 'post')).toBe(true)
    expect(canReadCollection(ctx, 'memo')).toBe(false)
    const row = (id: string) => ({ id, published: false, doc: {} })
    expect(canReadDocument(ctx, 'post', row('draft'))).toBe(true)
    expect(canReadDocument(ctx, 'post', row('live'))).toBe(false)
  })

  it('previewTokenContext verifies the token', async () => {
    const cms = createCms(config('token'))
    await cms.run(async () => {
      const { token, record } = await createPreviewToken({
        collection: 'post',
        docId: 'draft',
      })
      const ctx = await previewTokenContext(token, 'post', 'draft')
      expect(ctx?.actor).toEqual({ kind: 'preview', tokenId: record.id })
      expect(await previewTokenContext(token, 'post', 'live')).toBeNull()
      expect(await previewTokenContext('nope', 'post', 'draft')).toBeNull()
    })
  })

  it('narrowMode only ever narrows', () => {
    const edit = systemContext('x')
    expect(narrowMode(edit, 'live').mode).toBe('live')
    expect(narrowMode(edit, undefined)).toBe(edit)
    const live = publicContext()
    expect(narrowMode(live, 'edit')).toBe(live)
    expect(narrowMode(live, 'preview')).toBe(live)
    expect(() => narrowMode(edit, 'all' as never)).toThrow(/Unknown read mode/)
  })
})

describe('derivation', () => {
  it('live mode means exactly the published filter', () => {
    expect(storageVisibility(publicContext())).toEqual({ publishedOnly: true })
    expect(storageVisibility(systemContext('x', { mode: 'live' }))).toEqual({
      publishedOnly: true,
    })
    expect(storageVisibility(systemContext('x'))).toEqual({})
    expect(
      storageVisibility(
        accessContext({ session: as('viewer'), mode: 'preview' }),
      ),
    ).toEqual({})
  })

  it('public sees published documents only, redacted', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, publicContext())
    expect(await ids(db, 'post')).toEqual(['live'])
    expect(await ids(db, 'memo')).toEqual(['m-live'])
    const [item] = (await db.list({ collection: 'post', populate: false }))
      .items
    expect(item?.doc.title).toBe('Live post')
    expect(item?.doc).not.toHaveProperty('secret')
    expect(await db.get({ collection: 'post', id: 'draft' })).toBeNull()
    expect(
      (await db.get({ collection: 'post', id: 'live' }))?.doc,
    ).not.toHaveProperty('secret')
    expect(await db.get({ collection: 'post', locator: 'draft' })).toBeNull()
  })

  it('staff see drafts only where the collection rule allows; publicRead adds published', async () => {
    const cms = await seeded()
    const viewer = cmsAs(
      cms,
      accessContext({ session: as('viewer'), mode: 'edit' }),
    )
    expect(await ids(viewer, 'post')).toEqual(['draft', 'live'])
    expect(await ids(viewer, 'memo')).toEqual([])

    const site = cmsAs(
      cms,
      accessContext({ session: as('viewer'), mode: 'edit', publicRead: true }),
    )
    expect(await ids(site, 'memo')).toEqual(['m-live'])

    const editor = cmsAs(
      cms,
      accessContext({ session: as('editor'), mode: 'edit' }),
    )
    expect(await ids(editor, 'memo')).toEqual(['m-draft', 'm-live'])
  })

  it('redacts fields by session; populated relations keep publicRead', async () => {
    const cms = await seeded()
    const viewerRelations = await cmsAs(
      cms,
      accessContext({ session: as('viewer'), publicRead: true }),
    ).list({ collection: 'post' })
    expect(viewerRelations.items[0]?.doc).not.toHaveProperty('secret')
    expect(viewerRelations.items[0]?.relations?.author).toMatchObject({
      title: 'Published memo',
    })
    const bySlug = await cmsAs(
      cms,
      accessContext({ session: as('viewer'), publicRead: true }),
    ).get({ collection: 'post', locator: 'live' })
    expect(bySlug?.relations?.author).toMatchObject({ title: 'Published memo' })
    const ruled = await cmsAs(
      cms,
      accessContext({ session: as('viewer') }),
    ).populateRelations('post', { title: 'x', author: 'm-live' })
    expect(ruled).toEqual({ author: null })

    const admin = cmsAs(cms, accessContext({ session: as('admin') }))
    const [live] = (await admin.list({ collection: 'post' })).items
    expect(live?.doc.secret).toBe('s1')
    expect(live?.relations?.author).toMatchObject({ title: 'Published memo' })
    const editor = accessContext({ session: as('editor') })
    expect(
      cms.run(() => redactFor(editor, 'post', { title: 't', secret: 'x' })),
    ).toEqual({ title: 't' })
  })

  it('a system context bypasses every rule', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, systemContext('test: inspect every memo'))
    expect(await ids(db, 'memo')).toEqual(['m-draft', 'm-live'])
    expect(
      (await db.get({ collection: 'post', id: 'draft', populate: false }))?.doc
        .secret,
    ).toBe('s2')
    const live = cmsAs(cms, systemContext('test: sitemap', { mode: 'live' }))
    expect(await ids(live, 'post')).toEqual(['live'])
  })

  it('the staged overlay is a mode, not a visibility rule', async () => {
    const cms = await seeded()
    const edit = cmsAs(
      cms,
      accessContext({ session: as('viewer'), mode: 'edit' }),
    )
    const working = await edit.readDocumentWithPending('post', 'live')
    expect(working).toMatchObject({ isPending: true, livePublished: true })
    expect(working.doc?.title).toBe('Staged title')

    const live = cmsAs(cms, publicContext())
    const published = await live.readDocumentWithPending('post', 'live')
    expect(published.isPending).toBe(false)
    expect(published.doc?.title).toBe('Live post')
    expect((await live.readDocumentWithPending('post', 'draft')).doc).toBeNull()
  })

  it('a preview context reads its one document, redacted, overlay included', async () => {
    const cms = await seeded()
    const token = (docId: string) =>
      previewContext({
        id: 't1',
        collection: 'post',
        docId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        createdBy: 'ada',
      })
    const db = cmsAs(cms, token('live'))
    const read = await db.readDocumentWithPending('post', 'live')
    expect(read.doc?.title).toBe('Staged title')
    expect((await db.readDocumentWithPending('post', 'draft')).doc).toBeNull()
    expect(await ids(db, 'post')).toEqual(['live'])
    expect(await ids(db, 'memo')).toEqual([])

    const draft = cmsAs(cms, token('draft'))
    const drafted = await draft.readDocumentWithPending('post', 'draft')
    expect(drafted.doc?.title).toBe('Draft post')
    expect(drafted.doc).not.toHaveProperty('secret')
    expect(
      (
        await draft.get({
          collection: 'post',
          id: 'draft',
          staged: false,
          populate: false,
        })
      )?.doc,
    ).not.toHaveProperty('secret')
    expect(() => cms.run(() => assertReadable(token('draft'), 'memo'))).toThrow(
      /Forbidden/,
    )
  })

  it('get checks access on the matched document', async () => {
    const cms = await seeded()
    const viewer = cmsAs(
      cms,
      accessContext({ session: as('viewer'), mode: 'edit' }),
    )
    expect(await viewer.get({ collection: 'memo', id: 'm-live' })).toBeNull()
    expect(await viewer.get({ collection: 'memo', id: 'm-draft' })).toBeNull()
    const visitor = cmsAs(cms, publicContext())
    expect(await visitor.get({ collection: 'memo', id: 'm-draft' })).toBeNull()
    expect(
      await visitor.get({ collection: 'post', locator: 'draft' }),
    ).toBeNull()
    expect(
      (await visitor.get({ collection: 'post', locator: 'live' }))?.doc,
    ).not.toHaveProperty('secret')
    const editor = cmsAs(
      cms,
      accessContext({ session: as('editor'), mode: 'edit' }),
    )
    expect((await editor.get({ collection: 'memo', id: 'm-draft' }))?.id).toBe(
      'm-draft',
    )
  })

  it('the deprecated verbs without a context read as public', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const { items } = await queryDocuments({ collection: 'post' })
      expect(items.map((i) => i.id)).toEqual(['live'])
      expect(items[0]?.doc).not.toHaveProperty('secret')
      expect(await readDocument('post', 'draft')).toBeNull()
      expect(await readDocument('post', 'live')).not.toHaveProperty('secret')
    })
  })

  it('the deprecated handle methods read as the handle', async () => {
    const cms = await seeded()
    const db = cmsAs(cms, publicContext())
    const [item] = (await db.queryDocuments({ collection: 'post' })).items
    expect(item?.doc.title).toBe('Live post')
    expect(item?.doc).not.toHaveProperty('secret')
    expect(await db.readDocument('post', 'draft')).toBeNull()
    expect(await db.readDocument('post', 'live')).not.toHaveProperty('secret')
  })

  it('postRead receives the reading context', async () => {
    const seen: Array<{ id: string; kind: string; mode: string }> = []
    const note = defineCollection({
      name: 'note',
      label: 'Notes',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      hooks: {
        postRead: ({ doc, id, access }) => {
          seen.push({ id, kind: access.actor.kind, mode: access.mode })
          if (access.actor.kind !== 'public') return
          return { ...doc, title: `${String(doc.title)} (public)` }
        },
      },
    })
    const cms = createCms({ ...config('hooks'), collections: [note] })
    await cms.run(() =>
      commitDocument('note', 'n1', { title: 'Hello', published: true }),
    )
    const editor = accessContext({ session: as('editor'), mode: 'edit' })
    expect(
      (
        await cmsAs(cms, editor).get({
          collection: 'note',
          id: 'n1',
          staged: false,
          populate: false,
        })
      )?.doc.title,
    ).toBe('Hello')
    expect(
      (
        await cmsAs(cms, publicContext()).get({
          collection: 'note',
          id: 'n1',
          populate: false,
        })
      )?.doc.title,
    ).toBe('Hello (public)')
    expect(seen).toEqual([
      { id: 'n1', kind: 'user', mode: 'edit' },
      { id: 'n1', kind: 'public', mode: 'live' },
    ])
  })

  it('runOp and cmsTools read as the context they are given', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const list = { collection: 'memo' }
      const viewer = accessContext({ session: as('viewer'), mode: 'edit' })
      await expect(
        runOp('list_documents', list, 'agent', viewer),
      ).rejects.toThrow(/Forbidden/)
      const asSystem = (await runOp(
        'list_documents',
        list,
        'agent',
        systemContext('test: list memos'),
      )) as ListResult
      expect(asSystem.items).toHaveLength(2)
      await expect(
        runOp(
          'list_documents',
          list,
          'agent',
          previewContext({
            id: 't1',
            collection: 'memo',
            docId: 'm-draft',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            createdAt: new Date().toISOString(),
            createdBy: 'ada',
          }),
        ),
      ).rejects.toThrow(/preview context/)

      const tools = await cmsTools('mcp', { access: viewer })
      const listTool = tools.find((t) => t.name === 'list_documents')!
      await expect(listTool.execute!(list, {} as never)).rejects.toThrow(
        /Forbidden/,
      )
      const editor = accessContext({ session: as('editor'), mode: 'edit' })
      const viaCall = (await listTool.execute!(list, {
        context: { [CMS_ACCESS_KEY]: editor },
      } as never)) as ListResult
      expect(viaCall.items).toHaveLength(2)
      // A look-alike object is not a context: the bound one applies.
      await expect(
        listTool.execute!(list, {
          context: { [CMS_ACCESS_KEY]: { ...editor } },
        } as never),
      ).rejects.toThrow(/Forbidden/)
    })
  })

  it('runOp and cmsTools refuse a call without a context', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const list = { collection: 'post' }
      await expect(
        runOp('list_documents', list, 'agent', undefined as never),
      ).rejects.toThrow(/needs an access context/)
      await expect(
        runOp('list_documents', list, 'agent', { ...publicContext() }),
      ).rejects.toThrow(/needs an access context/)
      const [tool] = (await cmsTools('mcp')).filter(
        (t) => t.name === 'list_documents',
      )
      await expect(tool!.execute!(list, {} as never)).rejects.toThrow(
        /no access context/,
      )
      const viaCall = (await tool!.execute!(list, {
        context: {
          [CMS_ACCESS_KEY]: accessContext({
            session: as('editor'),
            mode: 'live',
          }),
        },
      } as never)) as ListResult
      expect(viaCall.items.map((d) => d.id)).toEqual(['live'])
    })
  })

  it('search_documents narrows to live, never widens', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const search = (mode: string, ctx = systemContext('test')) =>
        runOp(
          'search_documents',
          { collection: 'post', mode },
          'agent',
          ctx,
        ) as Promise<{ items: Array<{ id: string }> }>
      expect((await search('live')).items.map((i) => i.id)).toEqual(['live'])
      expect((await search('edit')).items.map((i) => i.id).sort()).toEqual([
        'draft',
        'live',
      ])
      const anon = accessContext({
        session: as('admin'),
        mode: 'live',
      })
      expect((await search('edit', anon)).items.map((i) => i.id)).toEqual([
        'live',
      ])
    })
  })

  it('scopes reads to the bound instance', async () => {
    const cms = await seeded()
    const other = createCms(config('other'))
    await other.run(() =>
      commitDocument('post', 'elsewhere', { title: 'Other', published: true }),
    )
    other.register()
    expect(await ids(cmsAs(cms, publicContext()), 'post')).toEqual(['live'])
    expect(await ids(cmsAs(cms.config, publicContext()), 'post')).toEqual([
      'live',
    ])
    expect(await ids(cmsAs(other, publicContext()), 'post')).toEqual([
      'elsewhere',
    ])
  })
})
