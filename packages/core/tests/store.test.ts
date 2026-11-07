import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineCms, normalizeSession } from '../src/index'
import type { CmsAuthConfig } from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  dbFile,
  deleteDocument,
  getPending,
  listAudit,
  listPending,
  listPublicDocuments,
  readTrashedDocument,
  reject,
  restoreDocument,
  requireAdmin,
  requireAuthenticated,
  requireEditor,
  resolveSession,
  restoreRevision,
  runOp,
  runScheduledPublishing,
  scheduleDocument,
  stageWrite,
  unpublishDocument,
  verifyMcpAccess,
  publicContext,
  systemContext,
  listRevisionsAs,
  listDocumentsAs,
  listTranslationsAs,
  readDocumentWithPendingAs,
  queryDocumentSummariesAs,
  readSingletonAs,
  populateRelationsAs,
  getAs,
  listAs,
  searchAs,
} from '../src/server'

describe('SQLite store, revisions, scheduling, and i18n', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    await closeStore()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function setupTestCms(
    dataDir: string,
    seedDocs?: Record<string, Record<string, any>>,
    extraPostCollectionConfig?: Record<string, any>,
  ) {
    defineCms({
      dataDir,
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'slug', label: 'Slug', type: 'text' },
            {
              name: 'tags',
              label: 'Tags',
              type: 'multiselect',
              options: ['news', 'release', 'ai'],
            },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
          ...extraPostCollectionConfig,
        } as any,
      ],
      blockTypes: [
        {
          type: 'richText',
          label: 'Rich Text',
          fields: [{ name: 'markdown', label: 'Markdown', type: 'textarea' }],
        },
      ],
      seed: seedDocs ? { documents: seedDocs } : undefined,
    })
  }

  // Postgres-only (D12): opens the SQLite .data/cms.db file directly.
  it.skip('persists documents to SQLite (.data/cms.db) and tracks revision history', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        hello: { title: 'Hello v1', tags: ['news'], published: true },
      },
    })

    const initial =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'hello',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(existsSync(dbFile())).toBe(true)
    expect(initial?.title).toBe('Hello v1')
    expect(initial?._revision).toBe(1)

    // Commit a second revision
    const v2 = await commitDocument('post', 'hello', {
      title: 'Hello v2',
      tags: ['news', 'release'],
      published: true,
    })
    expect(v2._revision).toBe(2)

    const revisions = await listRevisionsAs(
      systemContext('test'),
      'post',
      'hello',
    )
    expect(revisions).toHaveLength(2)
    expect(revisions[0]?.revision).toBe(2)
    expect(revisions[0]?.doc.title).toBe('Hello v2')
    expect(revisions[1]?.revision).toBe(1)
    expect(revisions[1]?.doc.title).toBe('Hello v1')

    // Restore revision 1 directly (human)
    const restored = await restoreRevision('post', 'hello', 1)
    expect((restored as any).title).toBe('Hello v1')
    expect((restored as any)._revision).toBe(3)
    expect(
      await listRevisionsAs(systemContext('test'), 'post', 'hello'),
    ).toHaveLength(3)
  })

  it('automatically imports legacy cms.json on first SQLite initialization', async () => {
    const dir = makeTempDir()
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'cms.json'),
      JSON.stringify({
        documents: {
          post: {
            'from-json': {
              title: 'Migrated from JSON',
              tags: ['ai'],
              published: true,
            },
          },
        },
        pending: {},
        audit: [],
      }),
    )

    setupTestCms(dir)
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'from-json',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.title).toBe('Migrated from JSON')
    expect(doc?._revision).toBe(1)
  })

  it('stages agent writes, approves/rejects them, and logs audit & revisions', async () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    const staged = await stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'create',
      doc: { title: 'Draft by Agent', tags: ['ai'], published: false },
      actor: 'mcp',
      instruction: 'Write an AI announcement',
    })

    expect(await listPending()).toHaveLength(1)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'agent-post',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()

    await approve(staged.id)
    expect(await listPending()).toHaveLength(0)
    const committed =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'agent-post',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(committed?.title).toBe('Draft by Agent')
    expect(committed?._revision).toBe(1)
    expect((await listAudit())[0]?.decision).toBe('approved')

    // Stage an update and reject it
    const stagedUpdate = await stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'update',
      doc: { title: 'Bad Update', tags: [], published: false },
      actor: 'webmcp',
    })
    await reject(stagedUpdate.id)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'agent-post',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Draft by Agent')
    expect((await listAudit())[0]?.decision).toBe('rejected')
  })

  it('a direct commit that changes a field a proposal changed invalidates the proposal', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, { post: { hello: { title: 'v1', published: true } } })

    const staged = await stageWrite({
      collection: 'post',
      docId: 'hello',
      type: 'update',
      doc: { title: 'Agent edit', published: true },
      actor: 'mcp',
    })
    expect(staged.baseRevision).toBe(1)
    await commitDocument('post', 'hello', {
      title: 'Human edit',
      published: true,
    })

    expect(await listPending()).toEqual([])
    await expect(approve(staged.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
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
    ).toBe('Human edit')
    expect(
      (await listAudit()).find((a) => a.decision === 'discarded'),
    ).toMatchObject({
      id: staged.id,
      changeSet: staged.id,
      action: 'discard',
      decision: 'discarded',
      reason: 'stale',
    })
  })

  it('a direct commit that changes other fields rebases a proposal onto the new revision', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: { hello: { title: 'v1', tags: [], published: true } },
    })

    const staged = await stageWrite({
      collection: 'post',
      docId: 'hello',
      type: 'update',
      doc: { title: 'Agent edit', tags: [], published: true },
      actor: 'mcp',
    })
    await commitDocument('post', 'hello', {
      title: 'v1',
      tags: ['news'],
      published: true,
    })

    const rebased = await getPending(staged.id)
    expect(rebased).toMatchObject({
      version: 2,
      baseRevision: 2,
      after: { title: 'Agent edit', tags: ['news'] },
    })
    await approve(staged.id)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'hello',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toMatchObject({
      title: 'Agent edit',
      tags: ['news'],
      _revision: 3,
    })
  })

  it('a direct commit invalidates a staged delete, and a create whose id was taken meanwhile', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, { post: { hello: { title: 'v1', published: true } } })

    const del = await stageWrite({
      collection: 'post',
      docId: 'hello',
      type: 'delete',
      doc: {},
      actor: 'mcp',
    })
    await commitDocument('post', 'hello', { title: 'v2', published: true })
    await expect(approve(del.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'hello',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()

    const create = await stageWrite({
      collection: 'post',
      docId: 'fresh',
      type: 'create',
      doc: { title: 'Agent', published: false },
      actor: 'mcp',
    })
    await commitDocument('post', 'fresh', { title: 'Human', published: false })
    await expect(approve(create.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'fresh',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.title,
    ).toBe('Human')
  })

  it('supports scheduled publishing and auto-publishes when publishAt is reached', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        launch: { title: 'Launch Post', tags: ['release'], published: false },
      },
    })

    // Schedule in the future
    await scheduleDocument('post', 'launch', '2099-01-01T00:00:00.000Z')
    const summaryBefore = (
      await listDocumentsAs(systemContext('test'), 'post')
    ).find((d) => d.id === 'launch')
    expect(summaryBefore?.published).toBe(false)
    expect(summaryBefore?.scheduled).toBe(true)
    expect(summaryBefore?.publishAt).toBe('2099-01-01T00:00:00.000Z')

    // Simulate clock reaching 2099-01-02
    const autoPublished = await runScheduledPublishing(
      '2099-01-02T00:00:00.000Z',
    )
    expect(autoPublished).toHaveLength(1)
    expect(autoPublished[0]?.id).toBe('launch')

    const afterDoc =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'launch',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(afterDoc?.published).toBe(true)
  })

  it('clears translation links that point at a purged document', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        welcome: {
          title: 'Welcome',
          published: true,
          locale: 'en',
          translations: { es: 'welcome-es', fr: 'welcome-fr' },
        },
        'welcome-es': {
          title: 'Bienvenidos',
          published: true,
          locale: 'es',
          translationOf: 'welcome',
        },
        'welcome-fr': {
          title: 'Bienvenue',
          published: true,
          locale: 'fr',
          translationOf: 'welcome',
        },
      },
    })

    await deleteDocument('post', 'welcome-es', { purge: true })
    const canonical =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'welcome',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(canonical?.translations).toEqual({ fr: 'welcome-fr' })
    expect(canonical?._revision).toBe(2)

    await deleteDocument('post', 'welcome', { purge: true })
    const fr =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'welcome-fr',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(fr?.translationOf).toBeUndefined()
    expect(fr?.title).toBe('Bienvenue')
    expect(
      await listTranslationsAs(systemContext('test'), 'post', 'welcome-fr'),
    ).toHaveLength(1)
  })

  it('tracks multi-locale document variants and exposes new ops via runOp', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        welcome: {
          title: 'Welcome',
          tags: ['news'],
          published: true,
          locale: 'en',
        },
        'welcome-es': {
          title: 'Bienvenidos',
          tags: ['news'],
          published: true,
          locale: 'es',
          translationOf: 'welcome',
        },
      },
    })

    const esDocs = await listDocumentsAs(systemContext('test'), 'post', {
      locale: 'es',
    })
    expect(esDocs).toHaveLength(1)
    expect(esDocs[0]?.id).toBe('welcome-es')

    const translations = await listTranslationsAs(
      systemContext('test'),
      'post',
      'welcome',
    )
    expect(translations).toHaveLength(2)
    expect(translations.map((t) => t.locale).sort()).toEqual(['en', 'es'])

    // Test runOp for new agent/MCP operations
    const revsViaOp = (await runOp(
      'list_revisions',
      { collection: 'post', id: 'welcome' },
      'mcp',
      systemContext('test'),
    )) as Array<any>
    expect(revsViaOp).toHaveLength(1)

    const translationsViaOp = (await runOp(
      'list_translations',
      { collection: 'post', id: 'welcome-es' },
      'mcp',
      systemContext('test'),
    )) as Array<any>
    expect(translationsViaOp).toHaveLength(2)

    const scheduleViaOp = (await runOp(
      'schedule_document',
      {
        collection: 'post',
        id: 'welcome',
        publishAt: '2099-05-01T12:00:00.000Z',
      },
      'content-agent',
      systemContext('test'),
    )) as { staged: boolean }
    expect(scheduleViaOp.staged).toBe(true)

    const restoreViaOp = (await runOp(
      'restore_revision',
      { collection: 'post', id: 'welcome', revision: '1' },
      'content-agent',
      systemContext('test'),
    )) as { staged: boolean }
    expect(restoreViaOp.staged).toBe(true)
  })

  it('coalesces pending writes and supports readDocumentWithPendingAs across agent tool calls', async () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    // Agent creates a new document (staged in pending)
    type Saved = {
      doc: Record<string, unknown>
      state: { changeSet: { id: string; source: string } | null }
    }
    const created = (await runOp(
      'save_document',
      {
        collection: 'post',
        id: 'staged-draft',
        create: true,
        doc: { title: 'Initial Draft', tags: ['ai'], published: false },
        instruction: 'Create draft',
      },
      'content-agent',
      systemContext('test'),
    )) as Saved
    expect(created.state.changeSet?.source).toBe('agent')
    expect(await listPending()).toHaveLength(1)

    // Agent reads the document it just staged
    const withPending = await readDocumentWithPendingAs(
      systemContext('test'),
      'post',
      'staged-draft',
    )
    expect(withPending.isPending).toBe(true)
    expect(withPending.pendingId).toBe(created.state.changeSet?.id)
    expect(withPending.doc?.title).toBe('Initial Draft')

    const viaReadOp = (await runOp(
      'read_document',
      { collection: 'post', id: 'staged-draft' },
      'content-agent',
      systemContext('test'),
    )) as any
    expect(viaReadOp.title).toBe('Initial Draft')

    // Agent updates the staged document before human approval -> coalesces into single pending row
    const updated = (await runOp(
      'save_document',
      {
        collection: 'post',
        id: 'staged-draft',
        doc: { title: 'Refined Draft', tags: ['ai', 'news'], published: true },
        instruction: 'Refine draft',
      },
      'content-agent',
      systemContext('test'),
    )) as Saved
    expect(updated.state.changeSet?.source).toBe('agent')
    expect(updated.state.changeSet?.id).toBe(created.state.changeSet?.id)
    expect(await listPending()).toHaveLength(1)
    expect((await listPending())[0]?.after.title).toBe('Refined Draft')
  })

  it('supports deleteDocument (staged & direct) and unpublishDocument', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        first: {
          title: 'First Post',
          tags: ['news'],
          published: true,
          publishAt: '2026-01-01T00:00:00.000Z',
        },
        second: { title: 'Second Post', tags: ['ai'], published: true },
      },
    })

    // Unpublish directly
    const unpublished = (await unpublishDocument('post', 'first')) as any
    expect(unpublished.published).toBe(false)
    expect(unpublished.publishAt).toBeUndefined()
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'first',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)

    // Stage unpublish via runOp
    const stagedUnpub = (await runOp(
      'unpublish_document',
      { collection: 'post', id: 'second', instruction: 'Take offline' },
      'mcp',
      systemContext('test'),
    )) as { staged: boolean; pendingId: string }
    expect(stagedUnpub.staged).toBe(true)
    await approve(stagedUnpub.pendingId)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'second',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)

    // Stage deletion via runOp and approve it
    const stagedDel = (await runOp(
      'delete_document',
      { collection: 'post', id: 'first', instruction: 'Remove obsolete post' },
      'mcp',
      systemContext('test'),
    )) as { staged: boolean; pendingId: string }
    expect(stagedDel.staged).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    await approve(stagedDel.pendingId)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect((await listAudit())[0]?.type).toBe('delete')
    expect((await listAudit())[0]?.decision).toBe('approved')

    // Direct deletion by human
    const deletedDirect = await deleteDocument('post', 'second')
    expect(deletedDirect).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'second',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })

  it('soft-deletes to trash, restores, and purges', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        first: { title: 'First Post', tags: ['news'], published: true },
        second: { title: 'Second Post', tags: ['ai'], published: true },
      },
    })

    // Soft delete leaves the document in the trash, not gone.
    expect(await deleteDocument('post', 'first')).toBe(true)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    const trashed = await readTrashedDocument('post', 'first')
    expect(trashed).not.toBeNull()
    expect(typeof trashed?.deletedAt).toBe('string')

    // It is excluded from normal queries and listings...
    const live = await listAs(systemContext('test'), {
      collection: 'post',
      populate: false,
    })
    expect(live.items.map((i) => i.id).sort()).toEqual(['second'])
    const listed = await listDocumentsAs(systemContext('test'), 'post')
    expect(listed.map((i) => i.id).sort()).toEqual(['second'])

    // ...but shows up in the trash listing with a deletedAt stamp.
    const trash = await queryDocumentSummariesAs(systemContext('test'), {
      collection: 'post',
      status: 'trash',
    })
    expect(trash.items.map((i) => i.id)).toEqual(['first'])
    expect(typeof trash.items[0]?.deletedAt).toBe('string')
    // The trash listing excludes live documents.
    expect(trash.items.some((i) => i.id === 'second')).toBe(false)

    // Restore brings it back out of the trash.
    const restored = (await restoreDocument('post', 'first')) as any
    expect(restored.deletedAt).toBeUndefined()
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    expect(await readTrashedDocument('post', 'first')).toBeNull()
    expect(
      (
        await queryDocumentSummariesAs(systemContext('test'), {
          collection: 'post',
          status: 'trash',
        })
      ).items.length,
    ).toBe(0)

    // Restoring something that isn't trashed is a NOT_FOUND.
    await expect(restoreDocument('post', 'first')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })

    // Purge permanently removes the document (hard delete).
    await deleteDocument('post', 'first')
    expect(await readTrashedDocument('post', 'first')).not.toBeNull()
    expect(await deleteDocument('post', 'first', { purge: true })).toBe(true)
    expect(await readTrashedDocument('post', 'first')).toBeNull()
    expect(
      await getAs(systemContext('test'), {
        collection: 'post',
        id: 'first',
        staged: false,
      }),
    ).toBeNull()
  })

  it('stages and approves a soft delete, then stages a restore', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: { first: { title: 'First Post', published: true } },
    })

    const del = (await runOp(
      'delete_document',
      { collection: 'post', id: 'first', instruction: 'trash it' },
      'mcp',
      systemContext('test'),
    )) as { staged: boolean; pendingId: string }
    expect(del.staged).toBe(true)
    await approve(del.pendingId)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
    expect(await readTrashedDocument('post', 'first')).not.toBeNull()

    const restore = (await runOp(
      'restore_document',
      { collection: 'post', id: 'first', instruction: 'bring it back' },
      'mcp',
      systemContext('test'),
    )) as { staged: boolean; pendingId: string }
    expect(restore.staged).toBe(true)
    await approve(restore.pendingId)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'first',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).not.toBeNull()
    expect(await readTrashedDocument('post', 'first')).toBeNull()
  })

  it('hides soft-deleted documents from public slug lookups', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        hello: { title: 'Hello', slug: 'hello', published: true },
      },
    })
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: 'hello',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('hello')
    await deleteDocument('post', 'hello')
    expect(
      await getAs(systemContext('test'), {
        collection: 'post',
        locator: 'hello',
        staged: false,
        populate: false,
      }),
    ).toBeNull()
    expect(
      (await getAs(publicContext(), {
        collection: 'post',
        id: 'hello',
        populate: false,
      })) ??
        (await getAs(publicContext(), {
          collection: 'post',
          locator: 'hello',
          populate: false,
        })),
    ).toBeNull()
  })

  it('supports list, locator reads and listPublicDocuments', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        alpha: {
          title: 'Alpha Release',
          slug: '/blog/alpha',
          tags: ['release'],
          published: true,
        },
        beta: {
          title: 'Beta Preview',
          slug: 'blog/beta',
          tags: ['ai', 'release'],
          published: false,
        },
        gamma: {
          title: 'Gamma AI Deep Dive',
          slug: 'gamma',
          tags: ['ai'],
          published: true,
        },
      },
    })

    // Locator reads (with and without leading slash, and publishedOnly filter)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: 'blog/alpha',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('alpha')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: '/blog/alpha',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('alpha')
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          locator: 'blog/beta',
          staged: false,
          populate: false,
        })
      )?.id,
    ).toBe('beta')
    expect(
      (await getAs(publicContext(), {
        collection: 'post',
        id: 'blog/beta',
        populate: false,
      })) ??
        (await getAs(publicContext(), {
          collection: 'post',
          locator: 'blog/beta',
          populate: false,
        })),
    ).toBeNull()

    // listPublicDocuments excludes unpublished drafts
    const pub = await listPublicDocuments('post')
    expect(Object.keys(pub.post ?? {}).sort()).toEqual(['alpha', 'gamma'])

    // queryDocuments with search query, publishedOnly, where, sort, limit/offset
    const searchAi = await searchAs(systemContext('test'), {
      collection: 'post',
      query: 'deep dive',
    })
    expect(searchAi.total).toBe(1)
    expect(searchAi.items[0]?.id).toBe('gamma')

    // A double-quote in the term is a valid FTS5 phrase, not a syntax error:
    // it must not crash the query (regression for JSON.stringify escaping).
    await expect(
      searchAs(systemContext('test'), {
        collection: 'post',
        query: 'a"b',
      }),
    ).resolves.toMatchObject({ total: expect.any(Number) })
    await expect(
      searchAs(systemContext('test'), {
        collection: 'post',
        query: 'he said "hi"',
      }),
    ).resolves.toBeDefined()

    const pubOnly = await listAs(publicContext(), {
      collection: 'post',
      sort: { field: 'title', dir: 'desc' },
      populate: false,
    })
    expect(pubOnly.total).toBe(2)
    expect(pubOnly.items.map((i) => i.id)).toEqual(['gamma', 'alpha'])

    const byTag = await listAs(systemContext('test'), {
      collection: 'post',
      where: { tags: 'release' },
      sort: { field: 'id', dir: 'asc' },
      limit: 1,
      offset: 1,
      populate: false,
    })
    expect(byTag.total).toBe(2)
    expect(byTag.items).toHaveLength(1)
    expect(byTag.items[0]?.id).toBe('beta')
  })

  it('invokes collection lifecycle hooks (postValidate, afterChange, postRead, preDelete)', async () => {
    const dir = makeTempDir()
    const events: Array<string> = []
    setupTestCms(
      dir,
      {},
      {
        hooks: {
          postValidate: ({ doc, operation }: any) => {
            events.push(`postValidate:${operation}`)
            return { ...doc, slug: `/auto/${String(doc.title).toLowerCase()}` }
          },
          afterChange: ({ id, operation }: any) => {
            events.push(`afterChange:${operation}:${id}`)
          },
          postRead: ({ doc }: any) => ({
            ...doc,
            readHookTag: 'enriched',
          }),
          preDelete: ({ id, actor }: any) => {
            events.push(`preDelete:${id}:${actor}`)
          },
        },
      },
    )

    const committed = await commitDocument('post', 'hooked', {
      title: 'Hooked',
      tags: ['news'],
      published: true,
    })
    expect(committed.slug).toBe('/auto/hooked')

    const loaded = ((
      await getAs(systemContext('test'), {
        collection: 'post',
        id: 'hooked',
        staged: false,
        populate: false,
      })
    )?.doc ?? null) as any
    expect(loaded.readHookTag).toBe('enriched')

    await deleteDocument('post', 'hooked', { actor: 'editor' })
    expect(events).toEqual([
      'postValidate:create',
      'afterChange:create:hooked',
      'preDelete:hooked:editor',
    ])
  })

  it('supports singleton collections, relation population, custom slugField, and await approve({ publish: true })', async () => {
    const dir = makeTempDir()
    defineCms({
      dataDir: dir,
      collections: [
        {
          name: 'settings',
          label: 'Site Settings',
          titleField: 'siteTitle',
          isSingleton: true,
          fields: [
            { name: 'siteTitle', label: 'Site Title', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
        {
          name: 'author',
          label: 'Authors',
          titleField: 'name',
          fields: [
            { name: 'name', label: 'Name', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          slugField: 'customPath',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'customPath', label: 'Custom Path', type: 'text' },
            {
              name: 'author',
              label: 'Author',
              type: 'relation',
              collection: 'author',
            },
            {
              name: 'relatedPosts',
              label: 'Related Posts',
              type: 'relation',
              collection: 'post',
              many: true,
            },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
      ],
      blockTypes: [],
      seed: {
        documents: {
          settings: {
            settings: { siteTitle: 'Acme Blog', published: true },
          },
          author: {
            jane: { name: 'Jane Doe', published: true },
            ghost: { name: 'Unpublished Author', published: false },
          },
          post: {
            intro: {
              title: 'Intro Post',
              customPath: '/articles/intro',
              author: 'jane',
              relatedPosts: ['deep-dive', 'draft-post'],
              published: true,
            },
            'deep-dive': {
              title: 'Deep Dive',
              customPath: '/articles/deep-dive',
              author: 'jane',
              relatedPosts: [],
              published: true,
            },
            'draft-post': {
              title: 'Draft Post',
              customPath: '/articles/draft',
              author: 'ghost',
              relatedPosts: [],
              published: false,
            },
          },
        },
      },
    })

    // Singleton reading and single-document constraint
    const singleton = await readSingletonAs(systemContext('test'), 'settings')
    expect(singleton?.id).toBe('settings')
    expect(singleton?.doc.siteTitle).toBe('Acme Blog')

    // Updating the existing singleton ID succeeds
    const updatedSingleton = await commitDocument('settings', 'settings', {
      siteTitle: 'Acme Blog v2',
      published: true,
    })
    expect(updatedSingleton.siteTitle).toBe('Acme Blog v2')

    // Creating a second document with a different ID in a singleton collection throws
    await expect(
      commitDocument('settings', 'second-settings', {
        siteTitle: 'Duplicate',
        published: true,
      }),
    ).rejects.toThrow(
      /Singleton collection "settings" only allows a single document/,
    )

    await expect(
      stageWrite({
        collection: 'settings',
        docId: 'second-settings',
        type: 'create',
        doc: { siteTitle: 'Duplicate' },
        actor: 'mcp',
      }),
    ).rejects.toThrow(
      /Singleton collection "settings" only allows a single document/,
    )

    // Custom slugField resolution + relation population
    const foundByCustomSlug =
      (await getAs(publicContext(), {
        collection: 'post',
        id: 'articles/intro',
      })) ??
      (await getAs(publicContext(), {
        collection: 'post',
        locator: 'articles/intro',
      }))
    expect(foundByCustomSlug?.id).toBe('intro')
    expect((foundByCustomSlug?.relations?.author as any)?.name).toBe('Jane Doe')
    // publishedOnly filters out 'draft-post' from relatedPosts!
    expect(
      (foundByCustomSlug?.relations?.relatedPosts as Array<any>).map(
        (d) => d.title,
      ),
    ).toEqual(['Deep Dive'])

    // Direct populateRelationsAs without publishedOnly includes draft relations
    const allRels = await populateRelationsAs(
      systemContext('test'),
      'post',
      foundByCustomSlug!.doc,
    )
    expect((allRels.relatedPosts as Array<any>).map((d) => d.title)).toEqual([
      'Deep Dive',
      'Draft Post',
    ])

    // queryDocuments with populate: true
    const queried = await listAs(publicContext(), {
      collection: 'post',
      populate: true,
    })
    expect(queried.items).toHaveLength(2)
    expect((queried.items[0]?.relations?.author as any)?.name).toBe('Jane Doe')

    // await approve(pendingId, { publish: true }) sets published: true on draft proposals
    const stagedDraft = await stageWrite({
      collection: 'post',
      docId: 'agent-created',
      type: 'create',
      doc: {
        title: 'Agent Created',
        customPath: '/articles/agent-created',
        author: 'jane',
        relatedPosts: [],
        published: false,
      },
      actor: 'content-agent',
    })
    const approvedPublished = await approve(stagedDraft.id, { publish: true })
    expect(approvedPublished.after.published).toBe(true)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'agent-created',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(true)
  })

  it('enforces authentication, role guards, and MCP API keys when configured', async () => {
    const dir = makeTempDir()
    const mockAuth: CmsAuthConfig = {
      getUser: ({ request }) => {
        const role = /cms_mock_role=(\w+)/.exec(
          request.headers.get('cookie') ?? '',
        )?.[1]
        if (!role) return null
        return { id: role, name: role, role, isAdmin: role === 'admin' }
      },
    }
    defineCms({
      dataDir: dir,
      collections: [],
      blockTypes: [],
      auth: mockAuth,
      mcp: {
        apiKey: 'secret-mcp-token',
        requireAuth: true,
      },
    })

    // Unauthenticated request
    const anonReq = new Request('http://localhost/admin')
    const anonSession = await resolveSession(anonReq)
    expect(anonSession.isAuthenticated).toBe(false)
    expect(anonSession.isAdmin).toBe(false)
    await expect(requireAuthenticated(anonReq)).rejects.toThrow(/Unauthorized/)
    await expect(requireAdmin(anonReq)).rejects.toThrow(/Unauthorized/)
    await expect(requireEditor(anonReq)).rejects.toThrow(/Unauthorized/)

    // Customer request (authenticated, non-admin, non-editor)
    const customerReq = new Request('http://localhost/admin', {
      headers: { cookie: 'cms_mock_role=customer' },
    })
    const customerSession = await requireAuthenticated(customerReq)
    expect(customerSession.isAuthenticated).toBe(true)
    expect(customerSession.isAdmin).toBe(false)
    await expect(requireAdmin(customerReq)).rejects.toThrow(/Forbidden/)
    await expect(requireEditor(customerReq)).rejects.toThrow(/Forbidden/)

    // Admin request
    const adminReq = new Request('http://localhost/admin', {
      headers: { cookie: 'cms_mock_role=admin' },
    })
    const adminSession = await requireAdmin(adminReq)
    expect(adminSession.isAdmin).toBe(true)
    expect((await requireEditor(adminReq)).isAdmin).toBe(true)

    // normalizeSession handles CmsUser and CmsSession shapes
    expect(
      normalizeSession({ id: 'u1', name: 'Editor', role: 'admin' }).isAdmin,
    ).toBe(true)
    expect(
      normalizeSession({ id: 'u2', name: 'Viewer', role: 'viewer' }).isAdmin,
    ).toBe(false)

    // MCP access guards with apiKey + requireAuth
    expect((await verifyMcpAccess(anonReq)).allowed).toBe(false)
    const bearerReq = new Request('http://localhost/api/mcp', {
      headers: { authorization: 'Bearer secret-mcp-token' },
    })
    const shared = await verifyMcpAccess(bearerReq)
    expect(shared.allowed).toBe(true)
    expect(shared.session?.role).toBe('author')
    expect(shared.session?.isAdmin).toBe(false)
    expect(shared.session?.permissions).not.toContain('settings.manage')
    const headerKeyReq = new Request('http://localhost/api/mcp', {
      headers: { 'x-cms-api-key': 'secret-mcp-token' },
    })
    expect((await verifyMcpAccess(headerKeyReq)).allowed).toBe(true)
    // Admin session fallback when requireAuth is true
    expect((await verifyMcpAccess(adminReq)).allowed).toBe(true)

    defineCms({
      dataDir: dir,
      collections: [],
      blockTypes: [],
      auth: mockAuth,
      mcp: { apiKey: 'secret-mcp-token', apiKeyRole: 'editor' },
    })
    const editorKey = await verifyMcpAccess(
      new Request('http://localhost/api/mcp', {
        headers: { authorization: 'Bearer secret-mcp-token' },
      }),
    )
    expect(editorKey.session?.permissions).toContain('content.publish')
    defineCms({
      dataDir: dir,
      collections: [],
      blockTypes: [],
      auth: mockAuth,
      mcp: { apiKey: 'secret-mcp-token', apiKeyRole: 'viewer' },
    })
    const viewerKey = await verifyMcpAccess(
      new Request('http://localhost/api/mcp', {
        headers: { authorization: 'Bearer secret-mcp-token' },
      }),
    )
    expect(viewerKey.allowed).toBe(false)
    expect(viewerKey.reason).toMatch(/agent\.use/)
  })

  it('runs postValidate and afterChange hooks and emits events with doc on scheduled publish and unpublish', async () => {
    const dir = makeTempDir()
    const hookCalls: Array<{ hook: string; id: string; published: unknown }> =
      []
    const emitted: Array<{ event: string; id: string; hasDoc: boolean }> = []
    const { onCmsEvent } = await import('../src/server')

    setupTestCms(dir, undefined, {
      hooks: {
        postValidate: ({
          id,
          doc,
        }: {
          id: string
          doc: Record<string, unknown>
        }) => {
          hookCalls.push({
            hook: 'postValidate',
            id,
            published: doc.published,
          })
          return { ...doc, hookStamped: true }
        },
        afterChange: ({
          id,
          doc,
        }: {
          id: string
          doc: Record<string, unknown>
        }) => {
          hookCalls.push({
            hook: 'afterChange',
            id,
            published: doc.published,
          })
        },
      },
    })

    await commitDocument('post', 'sched-1', {
      title: 'Scheduled Post',
      published: false,
      publishAt: '2099-01-01T00:00:00.000Z',
    })
    await commitDocument('post', 'unsched-1', {
      title: 'Expiring Post',
      published: true,
      unpublishAt: '2099-01-01T00:00:00.000Z',
    })
    hookCalls.length = 0

    const unsub = onCmsEvent((ev) => {
      emitted.push({
        event: ev.event,
        id: ev.id,
        hasDoc: Boolean(ev.doc),
      })
    })
    try {
      const res = await runScheduledPublishing('2099-06-01T00:00:00.000Z')
      expect(res).toHaveLength(1)
    } finally {
      unsub()
    }

    expect(hookCalls).toEqual([
      { hook: 'postValidate', id: 'sched-1', published: true },
      { hook: 'afterChange', id: 'sched-1', published: true },
      { hook: 'postValidate', id: 'unsched-1', published: false },
      { hook: 'afterChange', id: 'unsched-1', published: false },
    ])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'sched-1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.hookStamped,
    ).toBe(true)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'unsched-1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)
    expect(emitted.every((e) => e.hasDoc)).toBe(true)
    expect(emitted.map((e) => `${e.event}:${e.id}`)).toEqual([
      'document.updated:sched-1',
      'document.published:sched-1',
      'document.updated:unsched-1',
      'document.unpublished:unsched-1',
    ])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'unsched-1',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.unpublishAt,
    ).toBeUndefined()
  })

  it('continues the schedule sweep when one document fails and drops a hook-restored unpublishAt', async () => {
    const dir = makeTempDir()
    setupTestCms(dir, undefined, {
      hooks: {
        postValidate: ({
          id,
          doc,
          actor,
        }: {
          id: string
          doc: Record<string, unknown>
          actor?: string
        }) => {
          if (actor !== 'scheduler') return doc
          if (id === 'bad') throw new Error('hook failed')
          if (id === 'expire') {
            return {
              ...doc,
              unpublishAt: '2099-01-01T00:00:00.000Z',
              published: true,
            }
          }
          return doc
        },
      },
    })
    await commitDocument('post', 'bad', {
      title: 'Bad',
      published: false,
      publishAt: '2099-01-01T00:00:00.000Z',
    })
    await commitDocument('post', 'good', {
      title: 'Good',
      published: false,
      publishAt: '2099-01-01T00:00:00.000Z',
    })
    await commitDocument('post', 'expire', {
      title: 'Expire',
      published: true,
      unpublishAt: '2099-01-01T00:00:00.000Z',
    })

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await runScheduledPublishing('2099-06-01T00:00:00.000Z')
    expect(errorSpy).toHaveBeenCalledOnce()
    errorSpy.mockRestore()
    expect(res.map((r) => r.id)).toEqual(['good'])
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'bad',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(false)
    expect(
      (
        (
          await getAs(systemContext('test'), {
            collection: 'post',
            id: 'good',
            staged: false,
            populate: false,
          })
        )?.doc ?? null
      )?.published,
    ).toBe(true)
    const expired =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'expire',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(expired?.published).toBe(false)
    expect(expired?.unpublishAt).toBeUndefined()
  })

  it('auto-approves staged writes when review.autoApprove is enabled', async () => {
    const dir = makeTempDir()
    defineCms({
      dataDir: dir,
      review: {
        autoApprove: ({ actor }) => actor !== 'manual-review-agent',
      },
      collections: [
        {
          name: 'post',
          label: 'Posts',
          titleField: 'title',
          fields: [
            { name: 'title', label: 'Title', type: 'text' },
            { name: 'published', label: 'Published', type: 'boolean' },
          ],
        },
      ],
      blockTypes: [],
    })

    await stageWrite({
      collection: 'post',
      docId: 'auto-1',
      type: 'create',
      doc: { title: 'Auto Approved', published: true },
      actor: 'enrichment-agent',
      instruction: 'Seeded automatically',
    })

    expect(await listPending()).toHaveLength(0)
    const doc =
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'auto-1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null
    expect(doc?.title).toBe('Auto Approved')
    const audits = await listAudit()
    expect(audits[0]?.actor).toContain('auto-approve')

    await stageWrite({
      collection: 'post',
      docId: 'manual-1',
      type: 'create',
      doc: { title: 'Needs Review', published: true },
      actor: 'manual-review-agent',
    })
    expect(await listPending()).toHaveLength(1)
    expect(
      (
        await getAs(systemContext('test'), {
          collection: 'post',
          id: 'manual-1',
          staged: false,
          populate: false,
        })
      )?.doc ?? null,
    ).toBeNull()
  })
})
