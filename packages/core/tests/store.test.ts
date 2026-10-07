import { Buffer } from 'node:buffer'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineCms } from '../src/index'
import {
  approve,
  closeStore,
  commitDocument,
  dbFile,
  deleteDocument,
  deleteMedia,
  listAudit,
  listDocuments,
  listMedia,
  listPending,
  listPublicDocuments,
  listRevisions,
  listTranslations,
  queryDocuments,
  readDocument,
  readDocumentBySlug,
  readDocumentWithPending,
  readImage,
  reject,
  restoreRevision,
  runOp,
  runScheduledPublishing,
  saveImage,
  scheduleDocument,
  stageWrite,
  unpublishDocument,
  verifyMcpAccess,
} from '../src/server'

describe('SQLite store, revisions, scheduling, and i18n', () => {
  const tempDirs: Array<string> = []

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'tanstack-cms-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    closeStore()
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
      collections: {
        post: {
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
      },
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

  it('persists documents to SQLite (.data/cms.db) and tracks revision history', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        hello: { title: 'Hello v1', tags: ['news'], published: true },
      },
    })

    const initial = readDocument('post', 'hello')
    expect(existsSync(dbFile())).toBe(true)
    expect(initial?.title).toBe('Hello v1')
    expect(initial?._revision).toBe(1)

    // Commit a second revision
    const v2 = commitDocument('post', 'hello', {
      title: 'Hello v2',
      tags: ['news', 'release'],
      published: true,
    })
    expect(v2._revision).toBe(2)

    const revisions = listRevisions('post', 'hello')
    expect(revisions).toHaveLength(2)
    expect(revisions[0]?.revision).toBe(2)
    expect(revisions[0]?.doc.title).toBe('Hello v2')
    expect(revisions[1]?.revision).toBe(1)
    expect(revisions[1]?.doc.title).toBe('Hello v1')

    // Restore revision 1 directly (human)
    const restored = restoreRevision('post', 'hello', 1)
    expect((restored as any).title).toBe('Hello v1')
    expect((restored as any)._revision).toBe(3)
    expect(listRevisions('post', 'hello')).toHaveLength(3)
  })

  it('automatically imports legacy cms.json on first SQLite initialization', () => {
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
    const doc = readDocument('post', 'from-json')
    expect(doc?.title).toBe('Migrated from JSON')
    expect(doc?._revision).toBe(1)
  })

  it('stages agent writes, approves/rejects them, and logs audit & revisions', () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    const staged = stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'create',
      doc: { title: 'Draft by Agent', tags: ['ai'], published: false },
      actor: 'mcp',
      instruction: 'Write an AI announcement',
    })

    expect(listPending()).toHaveLength(1)
    expect(readDocument('post', 'agent-post')).toBeNull()

    approve(staged.id)
    expect(listPending()).toHaveLength(0)
    const committed = readDocument('post', 'agent-post')
    expect(committed?.title).toBe('Draft by Agent')
    expect(committed?._revision).toBe(1)
    expect(listAudit()[0]?.decision).toBe('approved')

    // Stage an update and reject it
    const stagedUpdate = stageWrite({
      collection: 'post',
      docId: 'agent-post',
      type: 'update',
      doc: { title: 'Bad Update', tags: [], published: false },
      actor: 'webmcp',
    })
    reject(stagedUpdate.id)
    expect(readDocument('post', 'agent-post')?.title).toBe('Draft by Agent')
    expect(listAudit()[0]?.decision).toBe('rejected')
  })

  it('supports scheduled publishing and auto-publishes when publishAt is reached', () => {
    const dir = makeTempDir()
    setupTestCms(dir, {
      post: {
        launch: { title: 'Launch Post', tags: ['release'], published: false },
      },
    })

    // Schedule in the future
    scheduleDocument('post', 'launch', '2099-01-01T00:00:00.000Z')
    const summaryBefore = listDocuments('post').find((d) => d.id === 'launch')
    expect(summaryBefore?.published).toBe(false)
    expect(summaryBefore?.scheduled).toBe(true)
    expect(summaryBefore?.publishAt).toBe('2099-01-01T00:00:00.000Z')

    // Simulate clock reaching 2099-01-02
    const autoPublished = runScheduledPublishing('2099-01-02T00:00:00.000Z')
    expect(autoPublished).toHaveLength(1)
    expect(autoPublished[0]?.id).toBe('launch')

    const afterDoc = readDocument('post', 'launch')
    expect(afterDoc?.published).toBe(true)
  })

  it('tracks multi-locale document variants and exposes new ops via runOp', () => {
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

    const esDocs = listDocuments('post', { locale: 'es' })
    expect(esDocs).toHaveLength(1)
    expect(esDocs[0]?.id).toBe('welcome-es')

    const translations = listTranslations('post', 'welcome')
    expect(translations).toHaveLength(2)
    expect(translations.map((t) => t.locale).sort()).toEqual(['en', 'es'])

    // Test runOp for new agent/MCP operations
    const revsViaOp = runOp(
      'list_revisions',
      { collection: 'post', id: 'welcome' },
      'mcp',
    ) as Array<any>
    expect(revsViaOp).toHaveLength(1)

    const translationsViaOp = runOp(
      'list_translations',
      { collection: 'post', id: 'welcome-es' },
      'mcp',
    ) as Array<any>
    expect(translationsViaOp).toHaveLength(2)

    const scheduleViaOp = runOp(
      'schedule_document',
      {
        collection: 'post',
        id: 'welcome',
        publishAt: '2099-05-01T12:00:00.000Z',
      },
      'content-agent',
    ) as { staged: boolean }
    expect(scheduleViaOp.staged).toBe(true)

    const restoreViaOp = runOp(
      'restore_revision',
      { collection: 'post', id: 'welcome', revision: '1' },
      'content-agent',
    ) as { staged: boolean }
    expect(restoreViaOp.staged).toBe(true)
  })

  it('coalesces pending writes and supports readDocumentWithPending across agent tool calls', () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    // Agent creates a new document (staged in pending)
    const created = runOp(
      'create_document',
      {
        collection: 'post',
        id: 'staged-draft',
        doc: { title: 'Initial Draft', tags: ['ai'], published: false },
        instruction: 'Create draft',
      },
      'content-agent',
    ) as { staged: boolean; pendingId: string }
    expect(created.staged).toBe(true)
    expect(listPending()).toHaveLength(1)

    // Agent reads the document it just staged
    const withPending = readDocumentWithPending('post', 'staged-draft')
    expect(withPending.isPending).toBe(true)
    expect(withPending.pendingId).toBe(created.pendingId)
    expect(withPending.doc?.title).toBe('Initial Draft')

    const viaReadOp = runOp(
      'read_document',
      { collection: 'post', id: 'staged-draft' },
      'content-agent',
    ) as any
    expect(viaReadOp.title).toBe('Initial Draft')

    // Agent updates the staged document before human approval -> coalesces into single pending row
    const updated = runOp(
      'update_document',
      {
        collection: 'post',
        id: 'staged-draft',
        doc: { title: 'Refined Draft', tags: ['ai', 'news'], published: true },
        instruction: 'Refine draft',
      },
      'content-agent',
    ) as { staged: boolean; pendingId: string; resultingDocument: any }
    expect(updated.staged).toBe(true)
    expect(updated.pendingId).toBe(created.pendingId)
    expect(listPending()).toHaveLength(1)
    expect(listPending()[0]?.after.title).toBe('Refined Draft')
  })

  it('supports deleteDocument (staged & direct) and unpublishDocument', () => {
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
    const unpublished = unpublishDocument('post', 'first') as any
    expect(unpublished.published).toBe(false)
    expect(unpublished.publishAt).toBeUndefined()
    expect(readDocument('post', 'first')?.published).toBe(false)

    // Stage unpublish via runOp
    const stagedUnpub = runOp(
      'unpublish_document',
      { collection: 'post', id: 'second', instruction: 'Take offline' },
      'mcp',
    ) as { staged: boolean; pendingId: string }
    expect(stagedUnpub.staged).toBe(true)
    approve(stagedUnpub.pendingId)
    expect(readDocument('post', 'second')?.published).toBe(false)

    // Stage deletion via runOp and approve it
    const stagedDel = runOp(
      'delete_document',
      { collection: 'post', id: 'first', instruction: 'Remove obsolete post' },
      'mcp',
    ) as { staged: boolean; pendingId: string }
    expect(stagedDel.staged).toBe(true)
    expect(readDocument('post', 'first')).not.toBeNull()
    approve(stagedDel.pendingId)
    expect(readDocument('post', 'first')).toBeNull()
    expect(listAudit()[0]?.type).toBe('delete')
    expect(listAudit()[0]?.decision).toBe('approved')

    // Direct deletion by human
    const deletedDirect = deleteDocument('post', 'second')
    expect(deletedDirect).toBe(true)
    expect(readDocument('post', 'second')).toBeNull()
  })

  it('supports queryDocuments, readDocumentBySlug, and listPublicDocuments', () => {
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

    // readDocumentBySlug (with and without leading slash, and publishedOnly filter)
    expect(readDocumentBySlug('post', 'blog/alpha')?.id).toBe('alpha')
    expect(readDocumentBySlug('post', '/blog/alpha')?.id).toBe('alpha')
    expect(readDocumentBySlug('post', 'blog/beta')?.id).toBe('beta')
    expect(
      readDocumentBySlug('post', 'blog/beta', { publishedOnly: true }),
    ).toBeNull()

    // listPublicDocuments excludes unpublished drafts
    const pub = listPublicDocuments('post')
    expect(Object.keys(pub.post ?? {}).sort()).toEqual(['alpha', 'gamma'])

    // queryDocuments with search query, publishedOnly, where, sort, limit/offset
    const searchAi = queryDocuments({
      collection: 'post',
      query: 'deep dive',
    })
    expect(searchAi.total).toBe(1)
    expect(searchAi.items[0]?.id).toBe('gamma')

    const pubOnly = queryDocuments({
      collection: 'post',
      publishedOnly: true,
      sort: { field: 'title', dir: 'desc' },
    })
    expect(pubOnly.total).toBe(2)
    expect(pubOnly.items.map((i) => i.id)).toEqual(['gamma', 'alpha'])

    const byTag = queryDocuments({
      collection: 'post',
      where: { tags: 'release' },
      sort: { field: 'id', dir: 'asc' },
      limit: 1,
      offset: 1,
    })
    expect(byTag.total).toBe(2)
    expect(byTag.items).toHaveLength(1)
    expect(byTag.items[0]?.id).toBe('beta')
  })

  it('invokes collection lifecycle hooks (beforeChange, afterChange, afterRead, beforeDelete)', () => {
    const dir = makeTempDir()
    const events: Array<string> = []
    setupTestCms(
      dir,
      {},
      {
        hooks: {
          beforeChange: ({ doc, operation }: any) => {
            events.push(`beforeChange:${operation}`)
            return { ...doc, slug: `/auto/${String(doc.title).toLowerCase()}` }
          },
          afterChange: ({ id, operation }: any) => {
            events.push(`afterChange:${operation}:${id}`)
          },
          afterRead: ({ doc }: any) => ({
            ...doc,
            readHookTag: 'enriched',
          }),
          beforeDelete: ({ id, actor }: any) => {
            events.push(`beforeDelete:${id}:${actor}`)
          },
        },
      },
    )

    const committed = commitDocument('post', 'hooked', {
      title: 'Hooked',
      tags: ['news'],
      published: true,
    })
    expect(committed.slug).toBe('/auto/hooked')

    const loaded = readDocument('post', 'hooked') as any
    expect(loaded.readHookTag).toBe('enriched')

    deleteDocument('post', 'hooked', { actor: 'editor' })
    expect(events).toEqual([
      'beforeChange:create',
      'afterChange:create:hooked',
      'beforeDelete:hooked:editor',
    ])
  })

  it('lists and deletes uploaded media items and verifies MCP access guards', async () => {
    const dir = makeTempDir()
    setupTestCms(dir)

    // Minimal PNG header bytes
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
    const url = saveImage(pngBytes)
    expect(readImage(url)?.mime).toBe('image/png')

    const items = listMedia()
    expect(items).toHaveLength(1)
    expect(items[0]?.url).toBe(url)
    expect(items[0]?.ext).toBe('png')
    expect(items[0]?.sizeBytes).toBe(pngBytes.length)

    // Path traversal attempt is rejected
    expect(deleteMedia('../../etc/passwd')).toBe(false)

    // Valid delete removes the file
    expect(deleteMedia(url)).toBe(true)
    expect(listMedia()).toHaveLength(0)

    // Default unconfigured MCP access is allowed
    const openReq = new Request('http://localhost/api/mcp')
    expect((await verifyMcpAccess(openReq)).allowed).toBe(true)
  })
})
