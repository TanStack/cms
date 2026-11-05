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
  closeStore,
  commitDocument,
  createPreviewToken,
  queryDocuments,
  readDocumentBySlug,
  stageWrite,
} from '../src/server'
import {
  accessContext,
  canReadCollection,
  canReadDocument,
  legacyReadContext,
  previewContext,
  previewTokenContext,
  publicContext,
  redactFor,
  storageVisibility,
  systemContext,
} from '../src/server/access-context'
import { cmsAs } from '../src/server/cms-as'
import type { Cms, CmsConfig } from '../src/index'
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
  return { dataDir, collections: { post, memo }, blockTypes: [] }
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
  (await db.queryDocuments({ collection })).items.map((i) => i.id).sort()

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
      kind: 'user',
      id: 'u-author',
      role: 'author',
      agent: 'writer',
    })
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

  it('legacyReadContext maps today’s read arguments', () => {
    const none = legacyReadContext({})
    expect(none.actor.kind).toBe('system')
    expect(none.mode).toBe('edit')
    expect(legacyReadContext({ publishedOnly: true }).mode).toBe('live')
    const staff = legacyReadContext({
      session: as('viewer'),
      publishedOnly: false,
      publicRead: true,
    })
    expect(staff.actor.kind).toBe('user')
    expect(staff.mode).toBe('edit')
    expect(staff.publicRead).toBe(true)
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
    const [item] = (await db.queryDocuments({ collection: 'post' })).items
    expect(item?.doc.title).toBe('Live post')
    expect(item?.doc).not.toHaveProperty('secret')
    expect(await db.readDocument('post', 'draft')).toBeNull()
    expect(await db.readDocument('post', 'live')).not.toHaveProperty('secret')
    expect(await db.readDocumentBySlug('post', 'draft')).toBeNull()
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

  it('redacts fields by session and populates relations under their own rule', async () => {
    const cms = await seeded()
    const viewerRelations = await cmsAs(
      cms,
      accessContext({ session: as('viewer'), publicRead: true }),
    ).queryDocuments({ collection: 'post', populate: true })
    expect(viewerRelations.items[0]?.doc).not.toHaveProperty('secret')
    expect(viewerRelations.items[0]?.relations).toEqual({})

    const admin = cmsAs(cms, accessContext({ session: as('admin') }))
    const [live] = (
      await admin.queryDocuments({ collection: 'post', populate: true })
    ).items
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
    expect((await db.readDocument('post', 'draft'))?.secret).toBe('s2')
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

  it('a preview context reads its one document, unredacted, overlay included', async () => {
    const cms = await seeded()
    const ctx = previewContext({
      id: 't1',
      collection: 'post',
      docId: 'live',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: 'ada',
    })
    const db = cmsAs(cms, ctx)
    const read = await db.readDocumentWithPending('post', 'live')
    expect(read.doc?.title).toBe('Staged title')
    expect((await db.readDocumentWithPending('post', 'draft')).doc).toBeNull()
    expect(await ids(db, 'post')).toEqual(['live'])
    expect(await ids(db, 'memo')).toEqual([])
  })

  it('legacy slug reads keep skipping the session for the matched document', async () => {
    const cms = await seeded()
    await cms.run(async () => {
      const viewer = as('viewer')
      expect(
        (await readDocumentBySlug('memo', 'm-live', { session: viewer }))?.id,
      ).toBe('m-live')
      expect(
        (await queryDocuments({ collection: 'memo', session: viewer })).total,
      ).toBe(0)
    })
    const handle = cmsAs(cms, accessContext({ session: as('viewer') }))
    expect(await handle.readDocumentBySlug('memo', 'm-live')).toBeNull()
  })

  it('scopes reads to the bound instance', async () => {
    const cms = await seeded()
    const other = createCms(config('other'))
    await other.run(() =>
      commitDocument('post', 'elsewhere', { title: 'Other', published: true }),
    )
    other.register()
    expect(await ids(cmsAs(cms, publicContext()), 'post')).toEqual(['live'])
    expect(await ids(cmsAs(other, publicContext()), 'post')).toEqual([
      'elsewhere',
    ])
  })
})
